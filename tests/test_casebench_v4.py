"""CaseBench 4.0 增量合同：旧案兼容、身份边界、并发和经验确认。"""

from __future__ import annotations

import json
import subprocess
import sys
import tempfile
import unittest
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / "skills/legal-case-bench/common/scripts"
sys.path.insert(0, str(SCRIPTS))

from matter_io import MatterIdConflict, validate_matter  # noqa: E402
from state_update import commit, mutate, snapshot  # noqa: E402


def run(script: str, *arguments: str) -> subprocess.CompletedProcess:
    return subprocess.run([sys.executable, str(SCRIPTS / script), *arguments], text=True,
                          capture_output=True, check=False)


class CaseBenchV4Tests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name) / "workspace"
        created = run("matter.py", "init", "--root", str(self.root), "--name", "测试事务", "--actor", "dsh")
        self.assertEqual(created.returncode, 0, created.stderr)
        self.case = self.root / "测试事务"
        self.state_path = self.case / "_case_state.json"

    def tearDown(self) -> None:
        self.temp.cleanup()

    def state(self) -> dict:
        return json.loads(self.state_path.read_text(encoding="utf-8"))

    def test_legacy_v4_needs_no_migration_and_view_is_read_only(self) -> None:
        before = self.state_path.read_bytes()
        self.assertFalse(any(x in self.state() for x in ("proceedings", "authority_refs", "final_artifacts")))
        self.assertEqual(validate_matter(self.case), [])
        viewed = run("casebench_view.py", "matter", "--case-dir", str(self.case))
        self.assertEqual(viewed.returncode, 0, viewed.stderr)
        self.assertEqual(json.loads(viewed.stdout)["proceedings"], [])
        self.assertEqual(self.state_path.read_bytes(), before)

    def test_proceeding_event_identity_stale_and_unknown_field(self) -> None:
        mutate(self.state_path, "dsh", "seed", lambda data: data.update({"future_extension": {"keep": True}}))
        created = run("proceeding.py", "add", "--case-dir", str(self.case), "--name", "一审",
                      "--party", "甲公司:plaintiff", "--actor", "dsh")
        self.assertEqual(created.returncode, 0, created.stderr)
        identifier = json.loads(created.stdout)["proceeding_id"]
        event = run("proceeding.py", "add-event", "--case-dir", str(self.case),
                    "--proceeding-id", identifier, "--type", "hearing", "--at", "2027-01-02T09:30:00+08:00",
                    "--actor", "dsh")
        self.assertEqual(event.returncode, 0, event.stderr)
        self.assertEqual(json.loads(event.stdout)["event_id"], "EVT-0001")
        self.assertEqual(self.state()["future_extension"], {"keep": True})
        snap = snapshot(self.state_path)
        run("proceeding.py", "update", "--case-dir", str(self.case), "--proceeding-id", identifier,
            "--status", "closed", "--actor", "dsh")
        with self.assertRaises(RuntimeError):
            commit(self.state_path, snap["sha256"], snap["data"], "dsh")
        self.assertEqual(validate_matter(self.case), [])

    def test_authority_final_and_legacy_final_fallback(self) -> None:
        final = self.case / "02-定稿" / "意见.txt"
        final.write_text("定稿", encoding="utf-8")
        fallback = run("casebench_view.py", "matter", "--case-dir", str(self.case))
        self.assertEqual(json.loads(fallback.stdout)["final_artifacts"][0]["kind"], "legacy_file")
        registered = run("final_artifact.py", "register", "--case-dir", str(self.case),
                         "--path", "02-定稿/意见.txt", "--actor", "dsh")
        self.assertEqual(registered.returncode, 0, registered.stderr)
        self.assertEqual(json.loads(registered.stdout)["artifact_id"], "FINAL-0001")
        duplicate = run("final_artifact.py", "register", "--case-dir", str(self.case),
                        "--path", "02-定稿/意见.txt", "--actor", "dsh")
        self.assertEqual(duplicate.returncode, 2)
        legal = run("authority.py", "add", "--case-dir", str(self.case), "--type", "statute",
                    "--title", "示例法", "--locator", "第一条", "--actor", "dsh")
        self.assertEqual(legal.returncode, 0, legal.stderr)
        ref_id = json.loads(legal.stdout)["authority_ref_id"]
        verified = run("authority.py", "verify", "--case-dir", str(self.case), "--authority-ref-id", ref_id,
                       "--status", "partially_verified", "--source", "示例来源", "--actor", "dsh")
        self.assertEqual(verified.returncode, 0, verified.stderr)
        self.assertEqual(validate_matter(self.case), [])
        self.assertEqual(len(json.loads(run("casebench_view.py", "matter", "--case-dir", str(self.case)).stdout)["final_artifacts"]), 1)

    def test_practice_requires_confirmation_and_identity_conflict_blocks_write(self) -> None:
        body = self.root / "note.md"
        body.write_text("适用时须重新核验。", encoding="utf-8")
        arguments = ("promote", "--root", str(self.root), "--case-dir", str(self.case),
                     "--title", "测试经验", "--body-file", str(body))
        refused = run("practice.py", *arguments)
        self.assertEqual(refused.returncode, 2)
        self.assertFalse((self.root / "_practice").exists())
        done = run("practice.py", *arguments, "--confirmed-by-user")
        self.assertEqual(done.returncode, 0, done.stderr)
        note_id = json.loads(done.stdout)["note_id"]
        shown = run("casebench_view.py", "practice-show", "--root", str(self.root), "--id", note_id)
        self.assertIn("重新联网核验", json.loads(shown.stdout)["reuse_notice"])
        tampered = self.state()
        tampered["matter_id"] = str(uuid.uuid4())
        self.state_path.write_text(json.dumps(tampered, ensure_ascii=False), encoding="utf-8")
        before = self.state_path.read_bytes()
        blocked = run("proceeding.py", "add", "--case-dir", str(self.case), "--name", "二审", "--actor", "dsh")
        self.assertEqual(blocked.returncode, 2)
        self.assertEqual(self.state_path.read_bytes(), before)
        self.assertEqual(len(json.loads(run("practice.py", "list", "--root", str(self.root)).stdout)["notes"]), 1)

    def test_series_read_model_and_corrupt_state_are_distinct(self) -> None:
        for index in range(8):
            created = run("proceeding.py", "add", "--case-dir", str(self.case),
                          "--name", f"程序 {index + 1}", "--actor", "dsh")
            self.assertEqual(created.returncode, 0, created.stderr)
        workspace = json.loads(run("casebench_view.py", "workspace", "--root", str(self.root)).stdout)
        self.assertEqual(workspace["matters"][0]["proceeding_count"], 8)
        before = self.state_path.read_bytes()
        self.assertEqual(len(json.loads(run("casebench_view.py", "matter", "--case-dir", str(self.case)).stdout)["proceedings"]), 8)
        self.assertEqual(self.state_path.read_bytes(), before)
        self.state_path.write_text("{broken", encoding="utf-8")
        damaged = json.loads(run("casebench_view.py", "workspace", "--root", str(self.root)).stdout)
        self.assertEqual(damaged["matters"][0]["status"], "error")
        self.assertEqual(self.state_path.read_text(encoding="utf-8"), "{broken")

    def test_practice_exact_authority_reuse_and_body_search(self) -> None:
        body = self.root / "body.md"
        body.write_text("证据链应逐一回源核对。", encoding="utf-8")
        authorities = self.root / "authorities.json"
        authorities.write_text(json.dumps([{"type": "case", "case_number": "（2025）沪01民终123号",
                                           "court": "示例法院", "source": {"url": "https://example.org/case"}}], ensure_ascii=False), encoding="utf-8")
        args = ("promote", "--root", str(self.root), "--case-dir", str(self.case),
                "--title", "证据经验", "--body-file", str(body), "--authorities-json", str(authorities),
                "--confirmed-by-user")
        first = run("practice.py", *args)
        self.assertEqual(first.returncode, 0, first.stderr)
        authorities.write_text(json.dumps([{"type": "case", "case_number": "(2025)沪01民终123号"}], ensure_ascii=False), encoding="utf-8")
        second = run("practice.py", *args)
        self.assertEqual(second.returncode, 0, second.stderr)
        self.assertEqual(json.loads(first.stdout)["authorities"], json.loads(second.stdout)["authorities"])
        listing = json.loads(run("casebench_view.py", "practice-list", "--root", str(self.root)).stdout)
        self.assertEqual(len(listing["notes"]), 2)
        self.assertIn("证据链", listing["notes"][0]["search_text"])

    def test_practice_source_ref_recall_and_reuse_never_inherit_verification(self) -> None:
        created = run("authority.py", "add", "--case-dir", str(self.case), "--type", "statute",
                      "--title", "验收规范", "--locator", "第一条", "--actor", "dsh")
        self.assertEqual(created.returncode, 0, created.stderr)
        identifier = json.loads(created.stdout)["authority_ref_id"]
        checked = run("authority.py", "verify", "--case-dir", str(self.case), "--authority-ref-id", identifier,
                      "--status", "verified", "--source", "隔离测试来源，不是真实法律核验", "--actor", "dsh")
        self.assertEqual(checked.returncode, 0, checked.stderr)
        body = self.root / "body.md"
        body.write_text("证据核验可复用，但法律依据须重新核验。", encoding="utf-8")
        promoted = run("practice.py", "promote", "--root", str(self.root), "--case-dir", str(self.case),
                       "--title", "验收经验", "--body-file", str(body), "--authority-ref", identifier, "--confirmed-by-user")
        self.assertEqual(promoted.returncode, 0, promoted.stderr)
        saved = json.loads(promoted.stdout)
        shown = json.loads(run("practice.py", "show", "--root", str(self.root), "--id", saved["note_id"]).stdout)
        self.assertEqual(shown["metadata"]["origin"]["authority_refs"], [identifier])
        self.assertEqual(shown["authorities"][0]["source"]["status"], "verified")
        target = run("matter.py", "init", "--root", str(self.root), "--name", "新案验收", "--actor", "dsh")
        self.assertEqual(target.returncode, 0, target.stderr)
        before = {path: path.read_bytes() for path in self.root.rglob("*") if path.is_file()}
        for query in ["证据核验", "验收规范", "测试事务"]:
            result = run("practice.py", "list", "--root", str(self.root), "--query", query)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(len(json.loads(result.stdout)["notes"]), 1)
        empty = run("practice.py", "list", "--root", str(self.root), "--query", "没有这个主题")
        self.assertEqual(json.loads(empty.stdout)["notes"], [])
        reused = run("practice.py", "prepare-reuse", "--root", str(self.root), "--id", saved["note_id"],
                     "--authority-id", saved["authorities"][0], "--case-dir", str(self.root / "新案验收"))
        self.assertEqual(reused.returncode, 0, reused.stderr)
        proposal = json.loads(reused.stdout)
        self.assertFalse(proposal["can_cite_as_verified"])
        self.assertEqual(proposal["authority_candidate"]["verification"],
                         {"status": "unverified", "verified_at": None, "source": None})
        self.assertEqual(proposal["historical_source"]["status"], "verified")
        self.assertEqual(before, {path: path.read_bytes() for path in self.root.rglob("*") if path.is_file()})

    def test_practice_bad_refs_and_tampered_authority_stop_without_repair(self) -> None:
        body = self.root / "body.md"
        body.write_text("隔离测试经验", encoding="utf-8")
        base = ("promote", "--root", str(self.root), "--case-dir", str(self.case), "--title", "测试经验",
                "--body-file", str(body), "--confirmed-by-user")
        bad = run("practice.py", *base, "--authority-ref", "AREF-9999")
        self.assertEqual(bad.returncode, 2)
        self.assertFalse((self.root / "_practice").exists())
        supplied = self.root / "authorities.json"
        supplied.write_text(json.dumps([{"type": "statute", "title": "验收规范", "locator": "第一条"}]), encoding="utf-8")
        done = run("practice.py", *base, "--authorities-json", str(supplied))
        self.assertEqual(done.returncode, 0, done.stderr)
        saved = json.loads(done.stdout)
        authority = self.root / "_practice" / "authorities" / f"{saved['authorities'][0]}.yaml"
        authority.write_text("id: AUTH-999999\ntype: statute\ntitle: 验收规范\nlocator: 第一条\n", encoding="utf-8")
        before = authority.read_bytes()
        failed = run("practice.py", "show", "--root", str(self.root), "--id", saved["note_id"])
        self.assertEqual(failed.returncode, 2)
        self.assertEqual(authority.read_bytes(), before)


if __name__ == "__main__":
    unittest.main()
