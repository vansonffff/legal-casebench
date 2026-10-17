"""CaseBench 3.0 Phase 3：State Schema v4、Matter ID preflight 与 Issue 关系中心。"""

from __future__ import annotations

import json
import subprocess
import sys
import tempfile
import threading
import unittest
import uuid
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
CASE_SCRIPTS = REPO / "skills" / "legal-case-bench" / "common" / "scripts"
sys.path.insert(0, str(CASE_SCRIPTS))

from matter_io import (  # noqa: E402
    LegacyMatterNeedsMigration,
    MatterIdConflict,
    MatterInvalid,
    MatterSchemaUnsupported,
    load_matter,
    new_issue,
    new_pending_item,
    next_issue_id,
    next_pending_item_id,
    ref_target_field,
    validate_issues,
    validate_matter,
)
from state_update import commit, mutate, snapshot  # noqa: E402


def run(script: str, *args: str) -> subprocess.CompletedProcess:
    return subprocess.run(
        [sys.executable, str(CASE_SCRIPTS / script), *args],
        text=True,
        capture_output=True,
        check=False,
    )


class MatterFixture(unittest.TestCase):
    """每个测试都从 `matter.py init` 建出的真实 Matter 开始。"""

    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name) / "workspace"
        created = run("matter.py", "init", "--root", str(self.root), "--name", "状态案件", "--actor", "dsh")
        self.assertEqual(created.returncode, 0, created.stderr)
        self.matter_id = json.loads(created.stdout)["matter_id"]
        self.case = self.root / "状态案件"
        self.state_path = self.case / "_case_state.json"

    def tearDown(self) -> None:
        self.temp.cleanup()

    def state(self) -> dict:
        return json.loads(self.state_path.read_text(encoding="utf-8"))

    def add_issue(self, title: str) -> subprocess.CompletedProcess:
        return run("issue.py", "add", "--case-dir", str(self.case), "--title", title, "--actor", "dsh")


class StateV4ContractTests(MatterFixture):
    def test_01_new_matter_state_is_v4_bound_to_matter(self) -> None:
        state = self.state()
        document = load_matter(self.case)
        self.assertEqual(state["schema_version"], 4)
        self.assertEqual(state["matter_id"], self.matter_id)
        self.assertEqual(state["matter_id"], document["matter"]["id"])
        self.assertEqual(state["facts"], [])
        self.assertEqual(state["issues"], [])
        self.assertEqual(state["pending_items"], [])

    def test_02_matching_matter_id_allows_state_update(self) -> None:
        def apply(data: dict) -> None:
            data["pending_items"] = [new_pending_item("TASK-0001", "补查材料")]

        mutate(self.state_path, "dsh", "phase3-match", apply)
        state = self.state()
        self.assertEqual(state["matter_id"], self.matter_id)
        self.assertEqual(state["schema_version"], 4)
        self.assertEqual(state["pending_items"][0]["item_id"], "TASK-0001")

    def test_03_matter_id_conflict_is_hard_stop_and_writes_nothing(self) -> None:
        tampered = self.state()
        tampered["matter_id"] = str(uuid.uuid4())
        self.state_path.write_text(json.dumps(tampered, ensure_ascii=False, indent=2), encoding="utf-8")
        state_before = self.state_path.read_bytes()
        contract_before = (self.case / "matter.yaml").read_bytes()

        with self.assertRaises(MatterIdConflict) as caught:
            mutate(self.state_path, "dsh", "phase3-conflict", lambda data: data.update({"pending_items": [{"x": 1}]}))

        message = str(caught.exception)
        self.assertIn("Matter identity conflict", message)
        self.assertIn("Matter Root:", message)
        self.assertIn("matter.yaml id:", message)
        self.assertIn("state matter_id:", message)
        self.assertEqual(self.state_path.read_bytes(), state_before)
        self.assertEqual((self.case / "matter.yaml").read_bytes(), contract_before)

    def test_04_legacy_state_without_matter_id_is_not_silently_upgraded(self) -> None:
        legacy = self.state()
        legacy.pop("matter_id")
        legacy["schema_version"] = 3
        self.state_path.write_text(json.dumps(legacy, ensure_ascii=False, indent=2), encoding="utf-8")
        before = self.state_path.read_bytes()

        with self.assertRaises(LegacyMatterNeedsMigration):
            mutate(self.state_path, "dsh", "legacy-write", lambda data: data.update({"case_tier": "routine"}))

        self.assertEqual(self.state_path.read_bytes(), before)
        # 读取侧只报告兼容性提示，不硬失败，也不自动升级。
        warnings = validate_matter(self.case)
        self.assertTrue(any("matter_id" in item for item in warnings))
        self.assertEqual(self.state()["schema_version"], 3)

    def test_05_unsupported_state_schema_is_rejected(self) -> None:
        broken = self.state()
        broken["schema_version"] = 2
        self.state_path.write_text(json.dumps(broken, ensure_ascii=False, indent=2), encoding="utf-8")
        with self.assertRaises(MatterSchemaUnsupported):
            mutate(self.state_path, "dsh", "bad-schema", lambda data: data.update({"case_tier": "routine"}))

    def test_06_unknown_state_and_issue_fields_survive_mutation(self) -> None:
        def seed(data: dict) -> None:
            data["future_field"] = {"x": 1}
            issue = new_issue("ISS-0001", "原始争点", actor="dsh")
            issue["future_issue_field"] = {"y": 2}
            data["issues"] = [issue]

        mutate(self.state_path, "dsh", "seed", seed)
        renamed = run(
            "issue.py",
            "rename",
            "--case-dir",
            str(self.case),
            "--issue-id",
            "ISS-0001",
            "--title",
            "更新后的争点",
            "--actor",
            "dsh",
        )
        self.assertEqual(renamed.returncode, 0, renamed.stderr)
        state = self.state()
        self.assertEqual(state["future_field"], {"x": 1})
        self.assertEqual(state["issues"][0]["future_issue_field"], {"y": 2})
        self.assertEqual(state["issues"][0]["title"], "更新后的争点")


class IssueRelationshipTests(MatterFixture):
    def test_07_issue_ids_are_sequential_and_stable_across_rename(self) -> None:
        for title in ("争点甲", "争点乙", "争点丙"):
            created = self.add_issue(title)
            self.assertEqual(created.returncode, 0, created.stderr)
        self.assertEqual(
            [item["issue_id"] for item in self.state()["issues"]],
            ["ISS-0001", "ISS-0002", "ISS-0003"],
        )
        created_at = self.state()["issues"][0]["created_at"]

        renamed = run(
            "issue.py",
            "rename",
            "--case-dir",
            str(self.case),
            "--issue-id",
            "ISS-0001",
            "--title",
            "改名后的争点",
            "--actor",
            "dsh",
        )
        self.assertEqual(renamed.returncode, 0, renamed.stderr)
        issue = self.state()["issues"][0]
        self.assertEqual(issue["issue_id"], "ISS-0001")
        self.assertEqual(issue["title"], "改名后的争点")
        self.assertEqual(issue["created_at"], created_at)

    def test_08_duplicate_issue_id_fails_validation(self) -> None:
        self.add_issue("争点甲")
        self.add_issue("争点乙")

        def duplicate(data: dict) -> None:
            data["issues"][1]["issue_id"] = "ISS-0001"

        mutate(self.state_path, "dsh", "duplicate", duplicate)
        with self.assertRaises(MatterInvalid):
            validate_matter(self.case)
        checked = run("matter.py", "validate", "--path", str(self.case))
        self.assertEqual(checked.returncode, 2)
        self.assertIn("重复 issue_id", checked.stderr)

    def test_09_issue_refs_route_by_kind_and_never_pollute_facts(self) -> None:
        self.add_issue("购房人权利与工程价款优先权冲突")

        def seed_fact(data: dict) -> None:
            data["facts"].append(
                {
                    "fact_id": "FACT-0001",
                    "text": "示例事实",
                    "kind": "material_record",
                    "source_party": None,
                    "sources": [],
                    "verification": {"status": "pending"},
                    "conflicts_with": [],
                    "supersedes": [],
                    "history": [],
                }
            )

        mutate(self.state_path, "dsh", "seed-fact", seed_fact)
        linked = run(
            "issue.py",
            "link",
            "--case-dir",
            str(self.case),
            "--issue-id",
            "ISS-0001",
            "--ref",
            "FACT-0001",
            "--actor",
            "dsh",
        )
        self.assertEqual(linked.returncode, 0, linked.stderr)
        issue = self.state()["issues"][0]
        self.assertEqual(issue["fact_refs"], ["FACT-0001"])
        self.assertEqual(issue["research_refs"], [])

        linked = run(
            "issue.py",
            "link",
            "--case-dir",
            str(self.case),
            "--issue-id",
            "ISS-0001",
            "--ref",
            "RA-0007",
            "--actor",
            "dsh",
        )
        self.assertEqual(linked.returncode, 0, linked.stderr)
        issue = self.state()["issues"][0]
        self.assertEqual(issue["research_refs"], ["RA-0007"])
        self.assertEqual(issue["fact_refs"], ["FACT-0001"])
        # 检索成果只进 research_refs，既不写进 facts，也不进 fact_refs。
        self.assertEqual([item["fact_id"] for item in self.state()["facts"]], ["FACT-0001"])

        rejected = run(
            "issue.py",
            "link",
            "--case-dir",
            str(self.case),
            "--issue-id",
            "ISS-0001",
            "--ref",
            "ISS-0009",
            "--actor",
            "dsh",
        )
        self.assertEqual(rejected.returncode, 2)

    def test_10_allocators_never_reuse_or_collide_with_malformed_ids(self) -> None:
        self.assertEqual(next_issue_id([]), "ISS-0001")
        self.assertEqual(next_issue_id([{"issue_id": "ISS-0001"}]), "ISS-0002")
        self.assertEqual(next_issue_id([{"issue_id": "ISS-0003"}, {"issue_id": "malformed"}]), "ISS-0004")
        # malformed ID 与规范 ID 是不同字符串，分配结果不得等于任何既存值。
        self.assertEqual(next_issue_id([{"issue_id": "ISS-01"}]), "ISS-0001")
        self.assertEqual(next_pending_item_id([]), "TASK-0001")
        self.assertEqual(next_pending_item_id([{"item_id": "TASK-0002"}]), "TASK-0003")
        with self.assertRaises(MatterInvalid):
            new_pending_item("ISS-0001", "前缀错误")

    def test_11_deleted_issue_id_is_not_recycled(self) -> None:
        for title in ("争点甲", "争点乙", "争点丙"):
            self.add_issue(title)

        def drop_last(data: dict) -> None:
            data["issues"] = data["issues"][:2]

        mutate(self.state_path, "dsh", "drop", drop_last)
        self.add_issue("新争点")
        self.assertEqual(
            [item["issue_id"] for item in self.state()["issues"]],
            ["ISS-0001", "ISS-0002", "ISS-0004"],
        )

    def test_12_validate_reports_dangling_and_duplicate_refs_as_warnings(self) -> None:
        state = {
            "issues": [
                {
                    "issue_id": "ISS-0001",
                    "title": "争点",
                    "fact_refs": ["FACT-0001", "FACT-0001"],
                    "research_refs": ["RA-0007"],
                }
            ],
            "facts": [],
        }
        errors, warnings = validate_issues(state)
        self.assertEqual(errors, [])
        self.assertTrue(any("重复引用" in item for item in warnings))
        self.assertTrue(any("dangling" in item for item in warnings))

    def test_13_ref_prefix_routing_table(self) -> None:
        self.assertEqual(ref_target_field("FACT-0001"), "fact_refs")
        self.assertEqual(ref_target_field("F-001"), "fact_refs")
        self.assertEqual(ref_target_field("RA-0007"), "research_refs")
        self.assertEqual(ref_target_field("RES-LAW-20260908-001"), "research_refs")
        self.assertEqual(ref_target_field("AA-0003"), "analysis_refs")
        self.assertEqual(ref_target_field("ANA-20260918-001"), "analysis_refs")
        for bad in ("ISS-0001", "RA0007", ""):
            with self.assertRaises(MatterInvalid):
                ref_target_field(bad)


class Phase3RegressionTests(MatterFixture):
    def test_14_lock_hash_preflight_and_stale_protection_still_hold(self) -> None:
        snap = snapshot(self.state_path)
        outcomes: list[str] = []

        def worker() -> None:
            payload = dict(snap["data"])
            payload["pending_items"] = [{"title": threading.current_thread().name}]
            try:
                commit(self.state_path, snap["sha256"], payload, "dsh", "race")
                outcomes.append("ok")
            except RuntimeError:
                outcomes.append("stale")

        threads = [threading.Thread(target=worker) for _ in range(2)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        # hash 预检保证并发下不会发生静默覆盖：恰好一个成功，另一个被拒绝。
        self.assertEqual(sorted(outcomes), ["ok", "stale"])
        self.assertTrue((self.case / ".case-bench.lock").exists())
        self.assertEqual(self.state()["matter_id"], self.matter_id)

        with self.assertRaises(RuntimeError):
            commit(self.state_path, "0" * 64, self.state(), "dsh", "stale-digest")

    def test_15_artifact_finalize_keeps_matter_identity(self) -> None:
        created = run(
            "analysis_artifact.py",
            "init",
            "--root",
            str(self.root),
            "--case",
            "状态案件",
            "--title",
            "Phase 3 专项分析",
            "--harness",
            "dsh",
        )
        self.assertEqual(created.returncode, 0, created.stderr)
        task_dir = json.loads(created.stdout)["task_dir"]
        finalized = run("analysis_artifact.py", "finalize", "--task", task_dir, "--actor", "dsh")
        self.assertEqual(finalized.returncode, 0, finalized.stderr)

        state = self.state()
        self.assertEqual(state["schema_version"], 4)
        self.assertEqual(state["matter_id"], self.matter_id)
        self.assertEqual(len(state["analysis_artifacts"]), 1)
        report = self.case / state["analysis_artifacts"][0]["path"]
        self.assertTrue(report.exists())
        stale = run("analysis_artifact.py", "check-stale", "--case-dir", str(self.case))
        self.assertEqual(stale.returncode, 0, stale.stderr)

    def test_16_register_case_wrapper_binds_contract_and_state(self) -> None:
        created = run("register_case.py", "--root", str(self.root), "--name", "包装建案", "--actor", "dsh")
        self.assertEqual(created.returncode, 0, created.stderr)
        case = self.root / "包装建案"
        document = load_matter(case)
        state = json.loads((case / "_case_state.json").read_text(encoding="utf-8"))
        self.assertEqual(state["schema_version"], 4)
        self.assertEqual(state["matter_id"], document["matter"]["id"])
        # 幂等：重复登记不得产生第二个 Matter。
        again = run("register_case.py", "--root", str(self.root), "--name", "包装建案", "--actor", "dsh")
        self.assertEqual(again.returncode, 0, again.stderr)
        registry = json.loads((self.root / "_registry.json").read_text(encoding="utf-8"))
        self.assertEqual([item["name"] for item in registry["matters"]].count("包装建案"), 1)

    def test_17_legacy_directory_without_contract_still_writable(self) -> None:
        legacy_dir = self.root / "旧案目录"
        legacy_dir.mkdir()
        legacy_state = legacy_dir / "_case_state.json"
        legacy_state.write_text(
            json.dumps({"schema_version": 3, "case_name": "旧案目录", "pending_items": []}, ensure_ascii=False),
            encoding="utf-8",
        )
        # Phase 3 不迁移旧案：没有 matter.yaml 的目录保持原有写入行为。
        mutate(legacy_state, "dsh", "legacy", lambda data: data.update({"pending_items": [{"item": "旧案照常更新"}]}))
        self.assertEqual(
            json.loads(legacy_state.read_text(encoding="utf-8"))["pending_items"][0]["item"],
            "旧案照常更新",
        )


if __name__ == "__main__":
    unittest.main()
