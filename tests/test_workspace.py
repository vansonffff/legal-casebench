from __future__ import annotations

import importlib.util
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
CASE_SCRIPTS = REPO / "skills" / "legal-case-bench" / "common" / "scripts"
sys.path.insert(0, str(CASE_SCRIPTS))

from register_case import register
from matter_io import load_matter
from state_update import commit, snapshot
from workspace_io import sanitize


class WorkspaceTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name) / "My Legal-agents"
        register(self.root, "测试案件", "/tmp/materials", "", "open", "workbuddy")
        self.case = self.root / "测试案件"

    def tearDown(self):
        self.temp.cleanup()

    def test_register_preserves_case_note_and_initializes_v4(self):
        state = json.loads((self.case / "_case_state.json").read_text(encoding="utf-8"))
        self.assertEqual(state["schema_version"], 4)
        self.assertEqual(state["matter_id"], load_matter(self.case)["matter"]["id"])
        self.assertIsNone(state["case_tier"])
        self.assertIn("research_artifacts", state)
        self.assertTrue((self.case / "00-案件笔记.md").exists())
        registry = json.loads((self.root / "_registry.json").read_text(encoding="utf-8"))
        self.assertEqual(registry["schema_version"], 2)
        self.assertEqual(registry["matters"][0]["matter_id"], state["matter_id"])
        self.assertIn("Matter ID", (self.root / "_INDEX.md").read_text(encoding="utf-8"))

    def test_register_cli_remains_compatibility_wrapper(self):
        result = self.run_script(
            "register_case.py",
            "--root",
            str(self.root),
            "--name",
            "旧入口新案",
            "--actor",
            "workbuddy",
            check=False,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("Deprecated", result.stderr)
        self.assertEqual(json.loads(result.stdout)["status"], "registered")
        state = json.loads(
            (self.root / "旧入口新案" / "_case_state.json").read_text(encoding="utf-8")
        )
        self.assertEqual(state["schema_version"], 4)

    def test_stale_state_commit_is_rejected(self):
        path = self.case / "_case_state.json"
        first = snapshot(path)
        second = snapshot(path)
        data = dict(first["data"])
        data["pending_items"] = [{"text": "待核"}]
        commit(path, first["sha256"], data, "workbuddy", "one")
        with self.assertRaises(RuntimeError):
            commit(path, second["sha256"], second["data"], "myagents", "two")

    def test_sensitive_data_is_redacted(self):
        cleaned = sanitize({
            "Authorization": "Bearer abc",
            "nested": {"api_key": "secret", "text": "Cookie=private"},
        })
        self.assertEqual(cleaned["Authorization"], "[REDACTED]")
        self.assertEqual(cleaned["nested"]["api_key"], "[REDACTED]")
        self.assertNotIn("private", cleaned["nested"]["text"])

    def run_script(self, script: str, *args: str, check: bool = True) -> subprocess.CompletedProcess:
        return subprocess.run(
            [sys.executable, str(CASE_SCRIPTS / script), *args],
            text=True,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            check=check,
        )

    def test_research_artifact_registers_pointer_and_note(self):
        created = self.run_script(
            "research_artifact.py", "init", "--root", str(self.root), "--case", "测试案件",
            "--type", "mixed", "--question", "解除权是否成立", "--applicable-date", "2021-01-01",
            "--harness", "workbuddy",
        )
        task = Path(json.loads(created.stdout)["task_dir"])
        manifest_path = task / "research-manifest.json"
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        manifest["sources_used"][0]["status"] = "not_available"
        manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        raw = Path(self.temp.name) / "raw-input.json"
        raw.write_text(json.dumps({"Authorization": "Bearer abc", "items": [1]}), encoding="utf-8")
        saved = self.run_script(
            "research_artifact.py", "save-raw", "--task", str(task), "--source", "yuandian", "--input", str(raw)
        )
        self.assertNotIn("abc", Path(saved.stdout.strip()).read_text(encoding="utf-8"))
        self.run_script(
            "research_artifact.py", "finalize", "--task", str(task),
            "--verification-status", "partially_verified", "--actor", "workbuddy",
        )
        state = json.loads((self.case / "_case_state.json").read_text(encoding="utf-8"))
        self.assertEqual(len(state["research_artifacts"]), 1)
        note = (self.case / "00-案件笔记.md").read_text(encoding="utf-8")
        self.assertIn("解除权是否成立", note)

    def test_analysis_artifact_does_not_change_facts(self):
        before = json.loads((self.case / "_case_state.json").read_text(encoding="utf-8"))["facts"]
        created = self.run_script(
            "analysis_artifact.py", "init", "--root", str(self.root), "--case", "测试案件",
            "--title", "管辖疑难分析", "--harness", "codex",
        )
        task = Path(json.loads(created.stdout)["task_dir"])
        self.run_script("analysis_artifact.py", "finalize", "--task", str(task), "--actor", "codex")
        state = json.loads((self.case / "_case_state.json").read_text(encoding="utf-8"))
        self.assertEqual(state["facts"], before)
        self.assertEqual(len(state["analysis_artifacts"]), 1)

    def test_changed_research_hash_marks_analysis_stale(self):
        created = self.run_script(
            "research_artifact.py", "init", "--root", str(self.root), "--case", "测试案件",
            "--type", "law", "--question", "旧法是否适用", "--harness", "myagents",
        )
        research_task = Path(json.loads(created.stdout)["task_dir"])
        self.run_script(
            "research_artifact.py", "finalize", "--task", str(research_task),
            "--verification-status", "verified", "--actor", "myagents",
        )
        state = json.loads((self.case / "_case_state.json").read_text(encoding="utf-8"))
        research_id = state["research_artifacts"][0]["artifact_id"]
        analysis = self.run_script(
            "analysis_artifact.py", "init", "--root", str(self.root), "--case", "测试案件",
            "--title", "旧法适用专项分析", "--input-artifacts", research_id, "--harness", "codex",
        )
        analysis_task = Path(json.loads(analysis.stdout)["task_dir"])
        self.run_script(
            "analysis_artifact.py", "finalize", "--task", str(analysis_task),
            "--status", "completed", "--actor", "codex",
        )
        report = research_task / "20-过程稿" / "检索报告.md"
        report.write_text(report.read_text(encoding="utf-8") + "\n补充核验。\n", encoding="utf-8")
        self.run_script(
            "research_artifact.py", "finalize", "--task", str(research_task),
            "--verification-status", "verified", "--actor", "myagents",
        )
        checked = self.run_script("analysis_artifact.py", "check-stale", "--case-dir", str(self.case))
        result = json.loads(checked.stdout)
        self.assertTrue(result[0]["stale"])
        self.assertEqual(result[0]["reasons"][0]["reason"], "input_hash_changed")

    def test_finalize_rejects_unredacted_manual_raw_file(self):
        created = self.run_script(
            "research_artifact.py", "init", "--root", str(self.root), "--case", "测试案件",
            "--type", "case", "--question", "是否存在反向案例", "--harness", "workbuddy",
        )
        task = Path(json.loads(created.stdout)["task_dir"])
        (task / "10-中间转换" / "raw" / "official-web" / "bad.md").write_text(
            "Authorization: Bearer exposed-value", encoding="utf-8"
        )
        failed = self.run_script(
            "research_artifact.py", "finalize", "--task", str(task),
            "--verification-status", "unverified", "--actor", "workbuddy", check=False,
        )
        self.assertNotEqual(failed.returncode, 0)
        self.assertIn("未脱敏", failed.stderr)

    def test_case_note_appends_compact_entry_and_deduplicates(self):
        args = (
            "case_note.py", "append", "--case-dir", str(self.case), "--category", "qa",
            "--question", "二审中如何表述该笔款项", "--conclusion", "继续采用已确认的股权对价口径。",
            "--premise", "依据现有案件笔记，原件仍需回源。", "--risk", "差额性质尚未核验。",
            "--next-step", "核对付款凭证。", "--harness", "dsh",
        )
        first = self.run_script(*args)
        second = self.run_script(*args)
        self.assertEqual(json.loads(first.stdout)["case"]["status"], "appended")
        self.assertEqual(json.loads(second.stdout)["case"]["status"], "duplicate")
        note = (self.case / "00-案件笔记.md").read_text(encoding="utf-8")
        self.assertEqual(note.count("二审中如何表述该笔款项"), 1)
        self.assertIn("风险/待核：差额性质尚未核验。", note)

    def test_case_note_series_route_writes_full_child_and_short_root(self):
        series = Path(self.temp.name) / "系列总夹"
        child = series / "子案一"
        child.mkdir(parents=True)
        (series / "00-案件笔记.md").write_text("# 系列案件笔记\n", encoding="utf-8")
        (child / "00-案件笔记.md").write_text("# 子案案件笔记\n", encoding="utf-8")
        result = self.run_script(
            "case_note.py", "append", "--case-dir", str(child), "--category", "strategy",
            "--question", "是否调整举证重点", "--conclusion", "优先补强付款主体证据。",
            "--risk", "银行回单尚未取得。", "--harness", "myagents",
            "--series-root", str(series), "--series-summary", "子案一调整举证重点，可能影响系列资金口径。",
        )
        response = json.loads(result.stdout)
        self.assertEqual(response["case"]["status"], "appended")
        self.assertEqual(response["series"]["status"], "appended")
        self.assertIn("银行回单尚未取得", (child / "00-案件笔记.md").read_text(encoding="utf-8"))
        root_note = (series / "00-案件笔记.md").read_text(encoding="utf-8")
        self.assertIn("子案一调整举证重点", root_note)
        self.assertIn("子案一/00-案件笔记.md", root_note)

    def test_case_note_rejects_artifact_outside_case(self):
        outside = Path(self.temp.name) / "outside.md"
        outside.write_text("x", encoding="utf-8")
        failed = self.run_script(
            "case_note.py", "append", "--case-dir", str(self.case), "--category", "document",
            "--conclusion", "形成新稿。", "--artifact", str(outside), "--harness", "workbuddy",
            check=False,
        )
        self.assertNotEqual(failed.returncode, 0)
        self.assertIn("必须位于案件目录内", failed.stderr)


if __name__ == "__main__":
    unittest.main()
