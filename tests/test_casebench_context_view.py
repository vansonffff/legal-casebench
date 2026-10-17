"""只读案件上下文视图：字段词汇退化、哈希语义子集、只读性与引用快照。

背景（2026-09-29 实测）：真实 5 个 Matter 在同一 schema v4 下存在三种互不兼容的
字段词汇；系列案件A系列把争点关联事实写在 sources 里且用事实自身编号（F-002）。视图
必须两种都读、缺失即空、不推断、不改写案件。这些用例把退化规则锁住。
"""

from __future__ import annotations

import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / "skills/legal-case-bench/common/scripts"
sys.path.insert(0, str(SCRIPTS))

from state_update import mutate  # noqa: E402


def run(script: str, *arguments: str) -> subprocess.CompletedProcess:
    return subprocess.run([sys.executable, str(SCRIPTS / script), *arguments], text=True,
                          capture_output=True, check=False)


class CaseBenchContextViewTests(unittest.TestCase):
    def test_verification_and_confidence_change_hash(self) -> None:
        fact = {"fact_id": "FACT-0001", "text": "事实", "kind": "material_record", "verification": {"status": "unverified"}}
        issue = {"issue_id": "ISS-0001", "title": "争点", "current_position": {"summary": "立场", "confidence": "low"}}
        self.seed(facts=[fact], issues=[issue])
        first = self.context()["state_hash"]
        fact["verification"]["status"] = "verified"
        self.seed(facts=[fact])
        second = self.context()["state_hash"]
        self.assertNotEqual(first, second)
        issue["current_position"]["confidence"] = "high"
        self.seed(issues=[issue])
        self.assertNotEqual(second, self.context()["state_hash"])

    def test_resolution_stops_at_declared_boundary_and_never_writes(self) -> None:
        before = self.state_path.read_bytes()
        child = self.case / "材料"
        child.mkdir()
        result = run("casebench_view.py", "resolve-context", "--start", str(child), "--boundary", str(self.root))
        self.assertEqual(result.returncode, 0, result.stdout)
        self.assertEqual(json.loads(result.stdout)["context"]["matter"]["path"], str(self.case.resolve()))
        limited = run("casebench_view.py", "resolve-context", "--start", str(child), "--boundary", str(child))
        self.assertEqual(json.loads(limited.stdout), {"status": "missing"})
        self.assertEqual(before, self.state_path.read_bytes())

    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name) / "workspace"
        created = run("matter.py", "init", "--root", str(self.root), "--name", "上下文测试案", "--actor", "dsh")
        self.assertEqual(created.returncode, 0, created.stderr)
        self.case = self.root / "上下文测试案"
        self.state_path = self.case / "_case_state.json"

    def tearDown(self) -> None:
        self.temp.cleanup()

    def seed(self, **fields) -> None:
        mutate(self.state_path, "dsh", "seed", lambda data: data.update(fields))

    def context(self) -> dict:
        result = run("casebench_view.py", "context", "--case-dir", str(self.case))
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)

    def snapshot(self, *arguments: str) -> subprocess.CompletedProcess:
        return run("casebench_view.py", "quote-issue", "--case-dir", str(self.case), *arguments)

    # --- 规范词汇 ---

    def test_canonical_vocabulary_is_read_as_is(self) -> None:
        self.seed(
            facts=[{"fact_id": "FACT-0001", "text": "规范事实", "kind": "material_record", "material_grade": "A",
                    "sources": [{"source_id": "s1", "file": "材料/一.txt", "locator": "p1"}],
                    "verification": {"status": "verified", "method": "原件核对", "checked_at": "2026-09-01"}}],
            issues=[{"id": "I-001", "issue_id": "ISS-0001", "title": "规范争点", "status": "active",
                     "category": "priority-conflict", "fact_refs": ["FACT-0001"],
                     "research_refs": [], "analysis_refs": [],
                     "current_position": {"summary": "立场", "confidence": "high"},
                     "counterarguments": ["反对意见"], "evidence_gaps": ["缺口"], "next_actions": ["下一步"]}],
            pending_items=[{"item_id": "TASK-0001", "title": "规范待办", "issue_ref": "ISS-0001", "status": "open"}],
        )
        view = self.context()
        self.assertEqual(view["counts"], {"facts": 1, "issues": 1, "pending_items": 1, "pending_open": 1})
        fact = view["facts"][0]
        self.assertEqual(fact["text"], "规范事实")
        self.assertEqual(fact["verification"], {"form": "record", "status": "verified",
                                                "method": "原件核对", "checked_at": "2026-09-01"})
        self.assertFalse(fact["degraded"], "规范条目不应被标为退化")
        issue = view["issues"][0]
        self.assertEqual((issue["issue_id"], issue["display_id"]), ("ISS-0001", "I-001"))
        self.assertEqual(issue["counterarguments"], ["反对意见"])
        self.assertEqual(view["degraded"]["facts"], [])

    # --- 存量词汇：三种差异同时出现（对应旧式A / 旧式B / 系列案件A）---

    def test_legacy_vocabulary_degrades_without_fabricating(self) -> None:
        self.seed(
            facts=[
                # 旧式A形态：statement + source 对象 + verification 字符串
                {"fact_id": "F-001", "kind": "material_record", "statement": "旧式A形态事实",
                 "source": {"file": "材料/裁定书.docx", "locator": "首段"},
                 "verification": "verified", "recorded_at": "2026-09-18"},
                # 旧式B形态：text + sources，kind 为 legacy_unclassified，无 material_grade
                {"fact_id": "F-002", "kind": "legacy_unclassified", "text": "旧式B形态事实",
                 "sources": [{"source_id": "legacy", "file": None, "locator": "受理案件通知书p1"}],
                 "verification": {"status": "pending", "method": None, "checked_by": None,
                                  "checked_at": None, "basis": None}},
            ],
            issues=[{"issue_id": "ISS-0001", "title": None, "question": "只有 question 的争点",
                     "status": "异议待处理", "id": None, "sources": ["F-001", "F-002"]}],
            pending_items=[{"item_id": "TASK-0001", "title": "只有 title 的待办", "due": "2026-09-30",
                            "status": "进行中", "note": "备注"}],
        )
        view = self.context()
        self.assertEqual(view["counts"]["facts"], 2)

        legacy_a = view["facts"][0]
        self.assertEqual(legacy_a["text"], "旧式A形态事实")
        self.assertEqual(legacy_a["verification"], {"form": "legacy_string", "status": "verified"})
        self.assertEqual(legacy_a["sources"][0]["locator"], "首段")
        self.assertIsNone(legacy_a["material_grade"], "缺失材料性质不得用默认值填充")

        chunuo = view["facts"][1]
        self.assertEqual(chunuo["verification"]["form"], "record")
        self.assertEqual(chunuo["verification"]["status"], "pending")
        self.assertTrue(chunuo["degraded"], "legacy_unclassified 应标为退化")

        issue = view["issues"][0]
        self.assertEqual(issue["title"], "只有 question 的争点", "title 缺失时应退到 question")
        self.assertIsNone(issue["display_id"], "id 为 null 时不补造展示编号")
        self.assertEqual(issue["status"], "异议待处理", "中文自由状态值必须原样保留")
        self.assertEqual(issue["fact_refs"], ["F-001", "F-002"], "sources 形态的关联事实也应读出")

        pending = view["pending_items"][0]
        self.assertEqual((pending["item_id"], pending["title"]), ("TASK-0001", "只有 title 的待办"))
        self.assertEqual(pending["status"], "进行中")
        self.assertIsNone(pending["priority"], "缺失优先级不得补造")

    def test_empty_case_reports_zero_counts(self) -> None:
        view = self.context()
        self.assertEqual(view["counts"], {"facts": 0, "issues": 0, "pending_items": 0, "pending_open": 0})
        self.assertEqual(view["facts"], [])
        self.assertEqual(view["issues"], [])

    def test_pending_open_count_excludes_finished_items(self) -> None:
        self.seed(pending_items=[
            {"item_id": "TASK-0001", "title": "未完成", "status": "open"},
            {"item_id": "TASK-0002", "title": "已办结", "status": "completed"},
            {"item_id": "TASK-0003", "title": "中文已办结", "status": "已完成"},
            {"item_id": "TASK-0004", "title": "状态缺失"},
        ])
        view = self.context()
        self.assertEqual(view["counts"]["pending_items"], 4)
        self.assertEqual(view["counts"]["pending_open"], 2, "已完成条目不计入未完成数，状态缺失条目应按未完成保留")

    # --- 哈希语义子集 ---

    def test_hash_is_stable_across_reads_and_insensitive_to_bookkeeping(self) -> None:
        self.seed(facts=[{"fact_id": "FACT-0001", "text": "事实", "kind": "material_record"}])
        first = self.context()["state_hash"]
        self.assertEqual(first, self.context()["state_hash"], "同一状态必须得到同一哈希")

        state = json.loads(self.state_path.read_text(encoding="utf-8"))
        before = state.get("updated_at")
        # 只动记账字段（高水位、时间戳、格式）：不得改变语义哈希。
        state["sequences"] = {"issue": 41, "pending_item": 42, "proceeding": 7}
        state["updated_at"] = "2099-01-01T00:00:00+08:00"
        state["last_writer"] = "someone"
        state["future_extension"] = {"keep": True}
        self.state_path.write_text(json.dumps(state, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        self.assertNotEqual(state.get("updated_at"), before)
        self.assertEqual(first, self.context()["state_hash"], "记账字段变化不得触发引用失效")

    def test_hash_changes_when_semantic_content_changes(self) -> None:
        self.seed(facts=[{"fact_id": "FACT-0001", "text": "事实", "kind": "material_record"}])
        first = self.context()["state_hash"]

        state = json.loads(self.state_path.read_text(encoding="utf-8"))
        state["facts"][0]["text"] = "改过的事实"
        self.state_path.write_text(json.dumps(state, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        self.assertNotEqual(first, self.context()["state_hash"], "语义内容变化必须改变哈希")

    # --- 办案备注（note）---

    def test_issue_note_is_carried_but_never_folded_into_current_position(self) -> None:
        """`note` 不在 State v4 契约里，但真实案件的办案记录写在这里。

        实测（2026-09-29）5 个案件共 17 条争点的 `current_position.summary` 全为空、
        `note` 全有内容。视图必须原样带出备注，且**不得**把它并进 current_position——
        那会把办案记录伪装成"律师已确认的立场"。
        """

        self.seed(issues=[{
            "issue_id": "ISS-0001", "title": "争点", "status": "open",
            "current_position": {"summary": "", "confidence": "unknown"},
            "note": "一审采纳还款说，但付款对象与资金来源仍需二审审查。",
        }])
        view = self.context()
        issue = view["issues"][0]
        self.assertEqual(issue["note"], "一审采纳还款说，但付款对象与资金来源仍需二审审查。")
        self.assertEqual(issue["current_position"]["summary"], "", "备注不得被写进 current_position")
        self.assertEqual(issue["current_position"]["confidence"], "unknown")

        # 引用快照走的是同一条视图，也必须带上备注。
        snapshot = json.loads(self.snapshot("--issue-id", "ISS-0001").stdout)
        self.assertIn("二审审查", snapshot["issue"]["note"])

    def test_blank_or_missing_note_is_none(self) -> None:
        self.seed(issues=[{"issue_id": "ISS-0001", "title": "争点", "status": "open", "note": "   "}])
        self.assertIsNone(self.context()["issues"][0]["note"])
        self.seed(issues=[{"issue_id": "ISS-0002", "title": "无备注的争点", "status": "open"}])
        self.assertIsNone(self.context()["issues"][0]["note"])

    def test_note_change_invalidates_the_state_hash(self) -> None:
        """备注或立场是争点的实质内容：改了它，引用就该提示"状态已变化"。"""

        self.seed(issues=[{"issue_id": "ISS-0001", "title": "争点", "status": "open", "note": "旧备注"}])
        first = self.context()["state_hash"]

        state = json.loads(self.state_path.read_text(encoding="utf-8"))
        state["issues"][0]["note"] = "新备注"
        self.state_path.write_text(json.dumps(state, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        self.assertNotEqual(first, self.context()["state_hash"])

        position_first = self.context()["state_hash"]
        state = json.loads(self.state_path.read_text(encoding="utf-8"))
        state["issues"][0]["current_position"] = {"summary": "已形成立场", "confidence": "medium"}
        self.state_path.write_text(json.dumps(state, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        self.assertNotEqual(position_first, self.context()["state_hash"], "立场变化也必须改变哈希")

    # --- 只读性 ---

    def test_all_context_commands_leave_state_untouched(self) -> None:
        self.seed(facts=[{"fact_id": "FACT-0001", "text": "事实", "kind": "material_record"}],
                  issues=[{"issue_id": "ISS-0001", "title": "争点", "status": "active",
                           "fact_refs": ["FACT-0001"]}])
        before = self.state_path.read_bytes()
        for arguments in (("context", "--case-dir", str(self.case)),
                          ("quote-issue", "--case-dir", str(self.case), "--issue-id", "ISS-0001"),
                          ("reference", "--case-dir", str(self.case), "--issue-id", "ISS-0001"),
                          ("matter", "--case-dir", str(self.case))):
            result = run("casebench_view.py", *arguments)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(self.state_path.read_bytes(), before, f"{arguments[0]} 改动了案件状态")

    # --- 引用快照 ---

    def test_snapshot_resolves_relations_and_marks_missing(self) -> None:
        self.seed(
            facts=[{"fact_id": "F-002", "text": "关联事实", "kind": "material_record", "material_grade": "A",
                    "sources": [{"source_id": "民187一审判决", "file": "材料/判决.txt", "locator": "第7页"}]}],
            issues=[{"issue_id": "ISS-0001", "id": "I-001", "title": "争点", "status": "open",
                     "sources": ["F-002", "F-999"]}],
        )
        result = self.snapshot("--issue-id", "ISS-0001")
        self.assertEqual(result.returncode, 0, result.stderr)
        snapshot = json.loads(result.stdout)
        self.assertEqual(snapshot["issue"]["issue_id"], "ISS-0001")
        self.assertEqual(snapshot["related_facts"][0]["text"], "关联事实")
        self.assertEqual(snapshot["related_facts"][0]["sources"][0]["locator"], "第7页")
        dangling = snapshot["related_facts"][1]
        self.assertEqual(dangling["fact_id"], "F-999")
        self.assertTrue(dangling["missing"], "悬空引用必须标注，不得补造内容")
        self.assertIsNone(dangling["text"])
        self.assertEqual(len(snapshot["state_hash"]), 64)

    def test_snapshot_carries_only_pointers_not_report_bodies(self) -> None:
        self.seed(
            issues=[{"issue_id": "ISS-0001", "title": "争点", "status": "active",
                     "analysis_refs": ["AA-0001"], "research_refs": ["RA-0001"]}],
            analysis_artifacts=[{"artifact_id": "AA-0001", "title": "分析成果", "path": "03-分析/a.md",
                                 "sha256": "x", "status": "final", "created_at": "2026-09-01",
                                 "report": "不应出现的报告正文"}],
            research_artifacts=[{"artifact_id": "RA-0001", "question": "检索问题", "path": "04-检索/r.md"}],
        )
        snapshot = json.loads(self.snapshot("--issue-id", "ISS-0001").stdout)
        pointers = snapshot["artifact_pointers"]
        self.assertEqual(pointers["analysis"][0]["title"], "分析成果")
        self.assertEqual(pointers["research"][0]["title"], "检索问题")
        self.assertNotIn("report", json.dumps(snapshot, ensure_ascii=False),
                         "引用快照只带成果指针，不复制报告正文")

    def test_unknown_issue_reports_known_ids_and_fails(self) -> None:
        self.seed(issues=[{"issue_id": "ISS-0001", "title": "争点", "status": "active"}])
        result = self.snapshot("--issue-id", "ISS-9999")
        self.assertEqual(result.returncode, 2)
        payload = json.loads(result.stdout)
        self.assertIn("未找到争点 ISS-9999", payload["error"])
        self.assertIn("ISS-0001", payload["error"])

    def test_unknown_case_directory_fails_without_traceback(self) -> None:
        missing = self.root / "不存在的案件"
        result = run("casebench_view.py", "context", "--case-dir", str(missing))
        self.assertEqual(result.returncode, 2)
        self.assertIn("error", json.loads(result.stdout))
        self.assertNotIn("Traceback", result.stderr)

    # --- 面板视图 ---

    def test_matter_view_exposes_counts_and_hash(self) -> None:
        self.seed(facts=[{"fact_id": "FACT-0001", "text": "事实", "kind": "material_record"}],
                  issues=[{"issue_id": "ISS-0001", "title": "争点", "status": "active"}],
                  pending_items=[{"item_id": "TASK-0001", "title": "待办", "status": "open"}])
        result = run("casebench_view.py", "matter", "--case-dir", str(self.case))
        self.assertEqual(result.returncode, 0, result.stderr)
        view = json.loads(result.stdout)
        self.assertEqual(view["counts"], {"facts": 1, "issues": 1, "pending_items": 1, "pending_open": 1})
        self.assertEqual(len(view["state_hash"]), 64)
        self.assertEqual(view["view_version"], 2)


if __name__ == "__main__":
    unittest.main()
