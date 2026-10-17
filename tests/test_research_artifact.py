"""案件检索成果登记脚本的付费数据库来源支持测试。"""

import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


SCRIPT = (
    Path(__file__).resolve().parents[1]
    / "skills"
    / "legal-case-bench"
    / "common"
    / "scripts"
    / "research_artifact.py"
)


class ResearchArtifactTests(unittest.TestCase):
    def run_cli(self, *args):
        return subprocess.run(
            [sys.executable, str(SCRIPT), *map(str, args)],
            capture_output=True,
            text=True,
            check=True,
        )

    def test_paid_db_source_is_initialized_sanitized_and_finalized(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp).resolve()
            case_dir = root / "测试案件"
            case_dir.mkdir()
            (case_dir / "_case_state.json").write_text("{}\n", encoding="utf-8")

            initialized = self.run_cli(
                "init",
                "--root",
                root,
                "--case",
                case_dir.name,
                "--type",
                "law",
                "--question",
                "核验付费数据库补充材料",
                "--harness",
                "codex",
            )
            task = Path(json.loads(initialized.stdout)["task_dir"])
            manifest = json.loads((task / "research-manifest.json").read_text(encoding="utf-8"))
            self.assertIn({"source": "paid-db", "status": "not_used"}, manifest["sources_used"])
            self.assertTrue((task / "10-中间转换/raw/paid-db").is_dir())

            raw_input = root / "paid-db-response.json"
            raw_input.write_text(
                json.dumps(
                    {
                        "database_name": "示例付费库",
                        "title": "示例裁判摘要",
                        "url": "https://example.invalid/case/1",
                        "query": "解除权",
                        "summary": "仅作线索的短摘要",
                        "fulltext": "不得保存的整页裁判全文",
                        "Authorization": "Bearer should-not-be-saved",
                    },
                    ensure_ascii=False,
                ),
                encoding="utf-8",
            )
            self.run_cli("save-raw", "--task", task, "--source", "paid-db", "--input", raw_input)

            saved = next((task / "10-中间转换/raw/paid-db").glob("*.json"))
            saved_text = saved.read_text(encoding="utf-8")
            self.assertNotIn("should-not-be-saved", saved_text)
            self.assertNotIn("fulltext", saved_text)
            self.assertIn("page_title", saved_text)
            manifest = json.loads((task / "research-manifest.json").read_text(encoding="utf-8"))
            paid_db = next(item for item in manifest["sources_used"] if item["source"] == "paid-db")
            self.assertEqual(paid_db["status"], "used")
            self.assertEqual(paid_db["database_name"], "示例付费库")
            self.assertEqual(paid_db["page_title"], "示例裁判摘要")
            self.assertEqual(paid_db["query"], "解除权")
            self.assertIn("retrieved_at", paid_db)

            self.run_cli(
                "finalize",
                "--task",
                task,
                "--verification-status",
                "partially_verified",
                "--actor",
                "codex",
            )
            state = json.loads((case_dir / "_case_state.json").read_text(encoding="utf-8"))
            self.assertEqual(state["research_artifacts"][-1]["verification_status"], "partially_verified")

    def test_paid_db_unavailable_is_recorded_without_raw_page(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp).resolve()
            case_dir = root / "不可用案件"
            case_dir.mkdir()
            (case_dir / "_case_state.json").write_text("{}\n", encoding="utf-8")
            initialized = self.run_cli(
                "init",
                "--root",
                root,
                "--case",
                case_dir.name,
                "--type",
                "law",
                "--question",
                "记录付费库不可用",
                "--harness",
                "codex",
            )
            task = Path(json.loads(initialized.stdout)["task_dir"])
            self.run_cli(
                "record-source",
                "--task",
                task,
                "--source",
                "paid-db",
                "--status",
                "not_available",
                "--provider",
                "WebBridge",
            )
            manifest = json.loads((task / "research-manifest.json").read_text(encoding="utf-8"))
            paid_db = next(item for item in manifest["sources_used"] if item["source"] == "paid-db")
            self.assertEqual(paid_db["status"], "not_available")
            self.assertEqual(paid_db["provider"], "WebBridge")
            self.assertEqual(list((task / "10-中间转换/raw/paid-db").iterdir()), [])


if __name__ == "__main__":
    unittest.main()
