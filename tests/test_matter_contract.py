from __future__ import annotations

import json
import shutil
import subprocess
import sys
import tempfile
import unittest
import uuid
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
CASE_SCRIPTS = REPO / "skills" / "legal-case-bench" / "common" / "scripts"
sys.path.insert(0, str(CASE_SCRIPTS))

import matter_io  # noqa: E402

from matter_io import (  # noqa: E402
    MatterCredentialLeak,
    MatterError,
    MatterIdConflict,
    MatterInvalid,
    MatterNotFound,
    MatterSchemaUnsupported,
    MatterStateMissing,
    generate_matter_id,
    load_matter,
    resolve_matter_root,
    validate_matter,
    write_matter,
)
from state_update import commit, snapshot  # noqa: E402


class MatterContractTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name) / "workspace"
        self.case = self.root / "案件甲"
        self.case.mkdir(parents=True)
        self.matter_id = generate_matter_id()

    def tearDown(self) -> None:
        self.temp.cleanup()

    def document(self) -> dict:
        return {
            "schema_version": 1,
            "matter": {
                "id": self.matter_id,
                "name": "案件甲",
                "type": "unclassified",
                "aliases": [],
            },
            "engagement": {"role": "unknown"},
            "procedure": {"kind": "unknown", "stage": "unknown"},
            "governance": {"case_tier": None},
            "modules": [],
            "bindings": {},
            "metadata": {"created_by": "test", "future_field": {"keep": True}},
        }

    def write_state(self, matter_id: str | None = None, **extra) -> Path:
        """写一份与 Contract 匹配的 State v4；Phase 3 起 Matter 必须有状态文件。"""

        session = self.case / "_case_state.json"
        state = {
            "schema_version": 4,
            "matter_id": self.matter_id if matter_id is None else matter_id,
            "case_name": "案件甲",
            "case_tier": None,
            "facts": [],
            "issues": [],
            "pending_items": [],
            "reviews": [],
            "research_artifacts": [],
            "analysis_artifacts": [],
            "last_writer": {},
            "handoff_history": [],
        }
        state.update(extra)
        session.write_text(json.dumps(state, ensure_ascii=False, indent=2), encoding="utf-8")
        return session

    def write_contract(self, document: dict | None = None) -> Path:
        return write_matter(self.case, document or self.document())

    def run_init(self, *args: str, check: bool = False) -> subprocess.CompletedProcess:
        return subprocess.run(
            [
                sys.executable,
                str(CASE_SCRIPTS / "matter.py"),
                "init",
                "--root",
                str(self.root),
                *args,
            ],
            text=True,
            capture_output=True,
            check=check,
        )

    def test_valid_contract_and_unknown_fields_round_trip(self):
        path = self.write_contract()
        self.write_state()
        loaded = load_matter(path)
        self.assertEqual(loaded["matter"]["id"], self.matter_id)
        self.assertEqual(loaded["metadata"]["future_field"]["keep"], True)
        self.assertEqual(validate_matter(self.case), [])

    def test_missing_state_is_hard_error_not_warning(self):
        """有 matter.yaml 但没有 _case_state.json = Matter 结构不完整，属 Error。"""

        self.write_contract()
        with self.assertRaises(MatterStateMissing) as caught:
            validate_matter(self.case)
        self.assertIn("Matter structure incomplete", str(caught.exception))
        # 仍可被捕获 MatterInvalid 的调用方接住，便于向后兼容。
        self.assertIsInstance(caught.exception, MatterInvalid)

        script = CASE_SCRIPTS / "matter.py"
        for command in ("validate", "show"):
            failed = subprocess.run(
                [sys.executable, str(script), command, "--path", str(self.case)],
                text=True,
                capture_output=True,
                check=False,
            )
            self.assertEqual(failed.returncode, 2, f"{command} 应为非零退出：{failed.stdout}")
            self.assertIn("MatterStateMissing", failed.stderr)
        # 只报告不完整，不自动创建 state。
        self.assertFalse((self.case / "_case_state.json").exists())

    def test_schema_version_and_type_are_checked(self):
        invalid = self.document()
        invalid["schema_version"] = 2
        with self.assertRaises(MatterSchemaUnsupported):
            write_matter(self.case, invalid)
        invalid = self.document()
        invalid["matter"]["type"] = "real-estate-bankruptcy"
        with self.assertRaises(MatterInvalid):
            write_matter(self.case, invalid)

    def test_credential_like_fields_are_rejected(self):
        invalid = self.document()
        invalid["bindings"] = {"documents": {"provider": "kdocs", "access_token": "secret"}}
        with self.assertRaises(MatterCredentialLeak):
            write_matter(self.case, invalid)

    def test_state_identity_mismatch_is_hard_stop_but_legacy_state_is_warning(self):
        self.write_contract()
        state = self.case / "_case_state.json"
        state.write_text(json.dumps({"schema_version": 3, "case_name": "案件甲"}), encoding="utf-8")
        warnings = validate_matter(self.case)
        self.assertTrue(any("matter_id" in item for item in warnings))
        state.write_text(json.dumps({"schema_version": 4, "matter_id": str(uuid.uuid4())}), encoding="utf-8")
        with self.assertRaises(MatterIdConflict):
            validate_matter(self.case)

    def test_resolution_uses_nearest_root_and_respects_boundary(self):
        self.write_contract()
        nested = self.case / "01-过程稿" / "任务"
        nested.mkdir(parents=True)
        self.assertEqual(resolve_matter_root(nested, self.root), self.case.resolve())
        with self.assertRaises(MatterNotFound):
            resolve_matter_root(self.root, self.root)
        outside = Path(self.temp.name) / "outside"
        outside.mkdir()
        with self.assertRaises(MatterInvalid):
            resolve_matter_root(outside, self.root)

    def test_show_and_validate_commands(self):
        self.write_contract()
        self.write_state()
        script = CASE_SCRIPTS / "matter.py"
        shown = subprocess.run(
            [sys.executable, str(script), "show", "--path", str(self.case)],
            text=True,
            capture_output=True,
            check=False,
        )
        self.assertEqual(shown.returncode, 0, shown.stderr)
        self.assertEqual(json.loads(shown.stdout)["matter"]["id"], self.matter_id)
        checked = subprocess.run(
            [sys.executable, str(script), "validate", "--path", str(self.case)],
            text=True,
            capture_output=True,
            check=False,
        )
        self.assertEqual(checked.returncode, 0, checked.stderr)
        self.assertEqual(json.loads(checked.stdout)["status"], "valid")

        (self.case / "_case_state.json").write_text(
            json.dumps({"schema_version": 4, "matter_id": str(uuid.uuid4())}),
            encoding="utf-8",
        )
        conflicted = subprocess.run(
            [sys.executable, str(script), "show", "--path", str(self.case)],
            text=True,
            capture_output=True,
            check=False,
        )
        self.assertEqual(conflicted.returncode, 2)
        self.assertIn("MatterIdConflict", conflicted.stderr)

    def test_init_creates_matter_state_registry_index_and_directories(self):
        created = self.run_init(
            "--name",
            "新破产案件",
            "--type",
            "bankruptcy",
            "--role",
            "administrator",
            "--actor",
            "codex",
            "--case-dir",
            "/tmp/materials",
            "--drive",
            "drive-001",
        )
        self.assertEqual(created.returncode, 0, created.stderr)
        result = json.loads(created.stdout)
        case = self.root / "新破产案件"
        document = load_matter(case)
        matter_id = document["matter"]["id"]
        self.assertEqual(result["matter_id"], matter_id)
        self.assertEqual(document["matter"]["type"], "bankruptcy")
        self.assertEqual(document["engagement"]["role"], "administrator")
        self.assertEqual(document["bindings"]["materials"]["ref"], "/tmp/materials")
        self.assertEqual(document["bindings"]["documents"]["ref"], "drive-001")

        state = json.loads((case / "_case_state.json").read_text(encoding="utf-8"))
        self.assertEqual(state["schema_version"], 4)
        self.assertEqual(state["matter_id"], matter_id)
        self.assertTrue((case / "00-案件笔记.md").exists())
        self.assertTrue((case / "01-过程稿").is_dir())
        self.assertTrue((case / "02-定稿").is_dir())

        registry = json.loads((self.root / "_registry.json").read_text(encoding="utf-8"))
        self.assertEqual(registry["schema_version"], 2)
        self.assertEqual(registry["matters"][0]["matter_id"], matter_id)
        self.assertEqual(registry["matters"][0]["type"], "bankruptcy")
        index = (self.root / "_INDEX.md").read_text(encoding="utf-8")
        self.assertIn("| Matter ID |", index)
        self.assertIn("新破产案件", index)

    def test_minimal_init_does_not_guess_type_or_role(self):
        created = self.run_init("--name", "最小案件", "--actor", "codex")
        self.assertEqual(created.returncode, 0, created.stderr)
        document = load_matter(self.root / "最小案件")
        self.assertEqual(document["matter"]["type"], "unclassified")
        self.assertEqual(document["engagement"]["role"], "unknown")
        self.assertEqual(document["procedure"]["kind"], "unknown")
        self.assertEqual(document["procedure"]["stage"], "unknown")

    def test_init_refuses_existing_legacy_directory(self):
        failed = self.run_init("--name", "案件甲", "--actor", "codex")
        self.assertEqual(failed.returncode, 2)
        self.assertIn("LegacyMatterNeedsMigration", failed.stderr)
        self.assertFalse((self.case / "matter.yaml").exists())

    def test_init_preserves_legacy_registry_and_index_while_adding_v2(self):
        legacy_registry = {
            "product_root": str(self.root),
            "cases": [
                {
                    "name": "旧案",
                    "product_dir": str(self.root / "旧案"),
                    "status": "open",
                }
            ],
        }
        (self.root / "_registry.json").write_text(
            json.dumps(legacy_registry, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
        legacy_index = "# 旧总索引\n\n| 案件名 | 状态 |\n|---|---|\n| 旧案 | open |\n"
        (self.root / "_INDEX.md").write_text(legacy_index, encoding="utf-8")

        created = self.run_init("--name", "兼容新案", "--actor", "codex")
        self.assertEqual(created.returncode, 0, created.stderr)
        registry = json.loads((self.root / "_registry.json").read_text(encoding="utf-8"))
        self.assertEqual(registry["schema_version"], 2)
        self.assertEqual(registry["cases"][0], legacy_registry["cases"][0])
        self.assertEqual(registry["matters"][0]["name"], "兼容新案")
        self.assertEqual(registry["cases"][1]["name"], "兼容新案")
        self.assertEqual(registry["cases"][1]["matter_id"], registry["matters"][0]["matter_id"])
        index = (self.root / "_INDEX.md").read_text(encoding="utf-8")
        self.assertIn("# 旧总索引", index)
        self.assertIn("## Matter Registry v2", index)


class MatterWriteGuardTests(unittest.TestCase):
    """写入侧 Matter 身份预检：state_update.commit 不得落盘被篡改的 matter_id。"""

    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name) / "workspace"
        created = subprocess.run(
            [
                sys.executable,
                str(CASE_SCRIPTS / "matter.py"),
                "init",
                "--root",
                str(self.root),
                "--name",
                "预检案件",
                "--actor",
                "dsh",
            ],
            text=True,
            capture_output=True,
            check=True,
        )
        self.matter_id = json.loads(created.stdout)["matter_id"]
        self.case = self.root / "预检案件"
        self.state_path = self.case / "_case_state.json"

    def tearDown(self) -> None:
        self.temp.cleanup()

    def test_commit_rejects_conflicting_matter_id(self) -> None:
        snap = snapshot(self.state_path)
        data = dict(snap["data"])
        data["matter_id"] = str(uuid.uuid4())
        data["pending_items"] = [{"text": "x"}]
        with self.assertRaises(MatterIdConflict):
            commit(self.state_path, snap["sha256"], data, "dsh", "test")
        # 磁盘状态未被改动。
        self.assertEqual(
            json.loads(self.state_path.read_text(encoding="utf-8"))["matter_id"],
            self.matter_id,
        )

    def test_commit_rejects_when_contract_invalid(self) -> None:
        contract = self.case / "matter.yaml"
        original = contract.read_text(encoding="utf-8")
        contract.write_text(original.replace("unclassified", "not-a-type"), encoding="utf-8")
        snap = snapshot(self.state_path)
        with self.assertRaises(MatterError):
            commit(self.state_path, snap["sha256"], dict(snap["data"]), "dsh", "test")

    def test_commit_allows_matching_matter_id(self) -> None:
        snap = snapshot(self.state_path)
        data = dict(snap["data"])
        data["pending_items"] = [{"text": "补查"}]
        commit(self.state_path, snap["sha256"], data, "dsh", "test")
        self.assertEqual(
            json.loads(self.state_path.read_text(encoding="utf-8"))["matter_id"],
            self.matter_id,
        )

    def test_commit_skips_precheck_without_contract(self) -> None:
        legacy_dir = Path(self.temp.name) / "legacy"
        legacy_dir.mkdir()
        legacy_state = legacy_dir / "_case_state.json"
        legacy_state.write_text(
            json.dumps({"schema_version": 3, "case_name": "旧案"}, ensure_ascii=False),
            encoding="utf-8",
        )
        snap = snapshot(legacy_state)
        data = dict(snap["data"])
        data["pending_items"] = [{"text": "旧案照常更新"}]
        commit(legacy_state, snap["sha256"], data, "migration", "test")
        self.assertEqual(
            json.loads(legacy_state.read_text(encoding="utf-8"))["pending_items"][0]["text"],
            "旧案照常更新",
        )


if __name__ == "__main__":
    unittest.main()


class MatterVocabularyTest(unittest.TestCase):
    """engagement.role 的规范词汇（2026-09-19 冻结）。

    下游 DSH 的 Perspective Match 直接按 token 匹配，自由文本会让匹配静默失效，
    所以 role 与 type 的约束必须在写入侧就拦住，而不是留给下游猜。
    """

    def setUp(self) -> None:
        self.root = Path(tempfile.mkdtemp(prefix="cb-vocab-"))
        self.addCleanup(shutil.rmtree, self.root, True)

    def make(self, matter_type: str, role: str) -> Path:
        case = self.root / f"case-{matter_type}-{role}".replace("/", "_")
        case.mkdir(parents=True)
        (case / "matter.yaml").write_text(
            "schema_version: 1\n"
            "matter:\n"
            "  id: 11111111-2222-3333-4444-555555555555\n"
            f"  name: 词汇探针\n"
            f"  type: {matter_type}\n"
            "  status: active\n"
            "engagement:\n"
            f"  role: {role}\n",
            encoding="utf-8",
        )
        return case

    def test_canonical_pairings_pass(self) -> None:
        for matter_type, role in (
            ("litigation", "plaintiff"),
            ("litigation", "respondent-to-application"),
            ("bankruptcy", "administrator"),
            ("bankruptcy", "restructuring-advisor"),
            ("unclassified", "unknown"),
            ("non-litigation", "other"),
        ):
            with self.subTest(type=matter_type, role=role):
                matter_io.load_matter(self.make(matter_type, role))

    def test_escape_hatches_allowed_for_every_type(self) -> None:
        for matter_type in ("litigation", "bankruptcy", "non-litigation", "other", "unclassified"):
            for role in ("unknown", "other"):
                with self.subTest(type=matter_type, role=role):
                    matter_io.load_matter(self.make(matter_type, role))

    def test_cross_type_role_is_rejected(self) -> None:
        """`litigation + administrator` 这类错配必须被拦下（审计指出的结构问题）。"""

        for matter_type, role in (
            ("litigation", "administrator"),
            ("bankruptcy", "plaintiff"),
            ("unclassified", "administrator"),
            ("non-litigation", "plaintiff"),
        ):
            with self.subTest(type=matter_type, role=role):
                with self.assertRaises(matter_io.MatterInvalid) as ctx:
                    matter_io.load_matter(self.make(matter_type, role))
                self.assertIn("规范角色", str(ctx.exception))

    def test_non_litigation_party_roles_are_allowed_but_not_administrator(self) -> None:
        """非诉沿用破产的**经济地位**角色，但不含 `administrator`。

        依据真实案件：非诉债务重组（示例企业）中我方是债务人，
        「只允许 unknown / other」的旧设定无法表达，故补上这一组。
        `administrator` 是法院指定职务，只在正式破产程序中有意义。
        """

        for role in ("debtor", "creditor", "investor", "restructuring-advisor"):
            with self.subTest(role=role):
                matter_io.load_matter(self.make("non-litigation", role))
        with self.assertRaises(matter_io.MatterInvalid):
            matter_io.load_matter(self.make("non-litigation", "administrator"))

    def test_free_form_aliases_are_rejected(self) -> None:
        """同义写法（admin / manager / 管理人）不得进入 Contract 层。"""

        for role in ("admin", "manager", "管理人", "破产管理人", "Administrator"):
            with self.subTest(role=role):
                with self.assertRaises(matter_io.MatterInvalid):
                    matter_io.load_matter(self.make("bankruptcy", role))

    def test_schema_enum_matches_code_constants(self) -> None:
        """schema 是公开契约文档，必须与代码常量逐字一致，不得各自漂移。"""

        schema = json.loads(
            (CASE_SCRIPTS.parent / "schemas" / "matter.schema.json").read_text(encoding="utf-8")
        )
        declared = set(schema["properties"]["engagement"]["properties"]["role"]["enum"])
        self.assertEqual(declared, set(matter_io.SUPPORTED_ROLES))
        self.assertEqual(
            set(schema["properties"]["matter"]["properties"]["type"]["enum"]),
            set(matter_io.SUPPORTED_TYPES),
        )

    def test_init_and_migration_defaults_are_canonical(self) -> None:
        """新建与迁移产生的默认值必须在词汇表内，否则会立刻自相矛盾。"""

        self.assertIn("unknown", matter_io.SUPPORTED_ROLES)
        case = Path(self.root) / "默认案"
        subprocess.run(
            [sys.executable, str(CASE_SCRIPTS / "matter.py"), "init",
             "--root", str(self.root), "--name", "默认案", "--actor", "dsh"],
            check=True, capture_output=True, text=True,
        )
        document = matter_io.load_matter(case)
        self.assertIn(document["matter"]["type"], matter_io.SUPPORTED_TYPES)
        self.assertIn(document["engagement"]["role"], matter_io.SUPPORTED_ROLES)
