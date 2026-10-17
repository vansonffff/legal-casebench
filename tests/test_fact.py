"""fact.py update-verification：面板事实核验状态写回的唯一 Core 入口。

覆盖三种真实形态：规范 dict、存量裸字符串、以及**限定语组合编码**
（如 verified_as_party_statement —— 它的法律性质与普通 verified 不同，
被面板覆盖时必须进 history 留痕）。同时锁定"只改核验状态、不碰事实正文"。
"""

from __future__ import annotations

import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
CASE_SCRIPTS = REPO / "skills" / "legal-case-bench" / "common" / "scripts"
sys.path.insert(0, str(CASE_SCRIPTS))

from state_update import snapshot  # noqa: E402


def run(script: str, *args: str) -> subprocess.CompletedProcess:
    return subprocess.run(
        [sys.executable, str(CASE_SCRIPTS / script), *args],
        text=True,
        capture_output=True,
        check=False,
    )


class FactFixture(unittest.TestCase):
    """从 `matter.py init` 建出的真实 Matter 开始，预置四条事实覆盖各形态。"""

    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name) / "workspace"
        created = run("matter.py", "init", "--root", str(self.root), "--name", "事实案件", "--actor", "dsh")
        self.assertEqual(created.returncode, 0, created.stderr)
        self.case = self.root / "事实案件"
        self.state_path = self.case / "_case_state.json"
        state = json.loads(self.state_path.read_text(encoding="utf-8"))
        state["facts"] = [
            # 规范 dict 形态：带可追溯的复核方法，勾选不得把它清掉。
            {"fact_id": "FACT-0001", "kind": "material_record", "text": "规范形态事实",
             "verification": {"status": "pending", "method": "判决全文逐页核对",
                              "checked_by": "dsh", "checked_at": "2026-01-01T00:00:00+08:00",
                              "basis": "原件第 3 页"}},
            # 存量裸字符串形态：升级为 dict，原值必须完整保留。
            {"fact_id": "FACT-0002", "kind": "material_record", "text": "存量形态事实",
             "verification": "verified"},
            # 限定语组合编码：法律性质与普通 verified 不同。
            {"fact_id": "FACT-0003", "kind": "party_statement", "text": "限定语事实",
             "verification": {"status": "verified_as_party_statement", "method": None,
                              "checked_by": None, "checked_at": None, "basis": None}},
            # 缺 verification 字段：登记状态而不是报错。
            {"fact_id": "FACT-0004", "kind": "material_record", "text": "无核验字段事实"},
            # 旧式编号（存量案常见 F-###）。
            {"id": "F-005", "kind": "material_record", "text": "旧式编号事实",
             "verification": {"status": "unverified"}},
        ]
        self.state_path.write_text(json.dumps(state, ensure_ascii=False, indent=2), encoding="utf-8")

    def tearDown(self) -> None:
        self.temp.cleanup()

    def state(self) -> dict:
        return json.loads(self.state_path.read_text(encoding="utf-8"))

    def fact(self, fact_id: str) -> dict:
        for item in self.state()["facts"]:
            if (item.get("fact_id") or item.get("id")) == fact_id:
                return item
        raise AssertionError(f"测试夹具缺事实：{fact_id}")

    def update(self, fact_id: str, status: str, *extra: str) -> subprocess.CompletedProcess:
        return run("fact.py", "update-verification", "--case-dir", str(self.case),
                   "--fact-id", fact_id, "--status", status, "--actor", "dsh", *extra)


class FactUpdateVerificationTests(FactFixture):
    def test_verify_canonical_dict_keeps_traceable_fields(self) -> None:
        """勾选→verified；method/basis 等可追溯字段不得因一次勾选丢失。"""

        result = self.update("FACT-0001", "verified")
        self.assertEqual(result.returncode, 0, result.stderr)
        payload = json.loads(result.stdout)
        self.assertEqual(payload["status"], "updated")
        self.assertEqual(payload["previous_status"], "pending")
        self.assertEqual(payload["verification_status"], "verified")
        verification = self.fact("FACT-0001")["verification"]
        self.assertEqual(verification["status"], "verified")
        self.assertEqual(verification["method"], "判决全文逐页核对", "复核方法必须保留")
        self.assertEqual(verification["basis"], "原件第 3 页", "核验依据必须保留")
        self.assertEqual(verification["checked_by"], "dsh")
        self.assertTrue(verification["checked_at"], "写回应记录本次确认时间")

    def test_unverify_legacy_string_preserves_original_value(self) -> None:
        """存量裸字符串升级为 dict，原值完整进 basis —— 不静默丢弃原始记载。"""

        result = self.update("FACT-0002", "unverified")
        self.assertEqual(result.returncode, 0, result.stderr)
        verification = self.fact("FACT-0002")["verification"]
        self.assertIsInstance(verification, dict)
        self.assertEqual(verification["status"], "unverified")
        self.assertEqual(verification["basis"], "面板勾选前的原值：verified")

    def test_qualified_status_goes_to_history(self) -> None:
        """限定语编码被覆盖时原值进 history：'属当事人陈述' 不得静默消失。"""

        result = self.update("FACT-0003", "unverified")
        self.assertEqual(result.returncode, 0, result.stderr)
        facts = self.fact("FACT-0003")
        self.assertEqual(facts["verification"]["status"], "unverified")
        history = facts["history"]
        self.assertTrue(history, "覆盖限定语必须留痕")
        self.assertIn("verified_as_party_statement", json.dumps(history, ensure_ascii=False))
        self.assertEqual(history[-1]["by"], "dsh")
        self.assertTrue(history[-1]["at"])

    def test_missing_verification_is_registered(self) -> None:
        result = self.update("FACT-0004", "verified")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIsNone(json.loads(result.stdout)["previous_status"])
        self.assertEqual(self.fact("FACT-0004")["verification"]["status"], "verified")

    def test_legacy_fact_id_is_addressable(self) -> None:
        """旧式编号（F-###）与规范编号一样可定位。"""

        result = self.update("F-005", "verified")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.fact("F-005")["verification"]["status"], "verified")

    def test_does_not_touch_fact_content(self) -> None:
        """本通道只改核验状态：正文、类别、来源一律不动。"""

        before = {key: value for key, value in self.fact("FACT-0001").items() if key != "verification"}
        self.assertEqual(self.update("FACT-0001", "verified").returncode, 0)
        after = {key: value for key, value in self.fact("FACT-0001").items()
                 if key not in ("verification", "history")}
        self.assertEqual(before, after)
        self.assertEqual(after["text"], "规范形态事实")

    def test_same_status_is_idempotent_noop(self) -> None:
        """已是目标状态时不写盘、不留痕。"""

        before = snapshot(self.state_path)["sha256"]
        result = self.update("FACT-0002", "verified")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout)["status"], "unchanged")
        self.assertEqual(snapshot(self.state_path)["sha256"], before, "空操作不得改盘")

    def test_unknown_fact_lists_known_ids(self) -> None:
        result = self.update("FACT-9999", "verified")
        self.assertEqual(result.returncode, 2)
        self.assertIn("未找到事实", result.stderr)
        self.assertIn("FACT-0001", result.stderr)

    def test_rejects_non_canonical_status(self) -> None:
        """限定语编码是读侧兼容与 Agent 侧结论，不是面板写侧词汇。"""

        result = self.update("FACT-0001", "verified_as_party_statement")
        self.assertEqual(result.returncode, 2)
        self.assertEqual(self.fact("FACT-0001")["verification"]["status"], "pending")

    def test_write_goes_through_hash_preflight(self) -> None:
        snap = snapshot(self.state_path)
        self.assertEqual(self.update("FACT-0001", "verified").returncode, 0)
        state = self.state()
        self.assertEqual(state["last_writer"]["harness"], "dsh")
        self.assertNotEqual(snap["sha256"], snapshot(self.state_path)["sha256"])


if __name__ == "__main__":
    unittest.main()
