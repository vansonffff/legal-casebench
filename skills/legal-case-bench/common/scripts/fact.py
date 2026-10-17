#!/usr/bin/env python3
"""State v4 事实核验状态写回：面板事实勾选框的唯一写入入口。

写入统一经 `state_update.mutate` → `commit`，因此同样受工作区锁、基线哈希
预检与 Matter ID preflight 保护。

**本脚本只改 `verification`，不改事实正文、类别、来源或任何其它字段。**
事实是案件的证据基础：面板勾选表达的是"律师本人确认/推翻这条核验状态"，
不构成对事实内容的改写。修正事实内容仍须由 Agent 侧按 state-contract 另行登记
（新增事实 + `supersedes`），本脚本不提供该能力。

`verification` 有两种存储形态（真实案件并存）：

- `record`（规范形态，dict）：保留 `method` / `checked_by` / `checked_at` / `basis` 等
  可追溯字段，只替换 `status`；其余键原样保留 —— 复核方法与依据不能因一次勾选丢失。
- `legacy_string`（存量形态，裸字符串）：升级为 `record`，原字符串完整存入
  `basis`（不丢原始记载），并标注由面板人工确认。

状态只接受规范值 `verified` / `unverified`；带限定语的组合编码（如
`verified_as_party_statement`、`verified_with_limited_proposition`）作为**原值**
写入该事实的 `history`，可追溯、不静默丢弃。
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from matter_io import MatterError, load_matter_state, now_timestamp
from state_update import mutate

ACTORS = ["workbuddy", "myagents", "codex", "dsh"]
# 面板勾选只表达两态：已核验 / 未核验。限定语义（属当事人陈述、证明范围有限……）
# 是 Agent 侧核验的结论，不由勾选框产生；它们作为原值进 history。
STATUSES = ["verified", "unverified"]
# 与 casebench_view 的 `_fact_ref` 同序：规范编号优先，其次旧式 `id`。
ID_KEYS = ("fact_id", "id")
HISTORY_LIMIT = 50


def _load(case_dir: Path) -> tuple[Path, dict, Path]:
    """解析 Matter Root 并完成身份预检；旧案与未迁移状态在此 hard stop。"""

    root, _document, state = load_matter_state(case_dir)
    return root, state, root / "_case_state.json"


def _facts_of(state: dict) -> list:
    items = state.get("facts")
    if items is None:
        return []
    if not isinstance(items, list):
        raise MatterError("案件状态的 facts 必须是数组")
    return items


def _identifier(record: dict) -> str | None:
    for key in ID_KEYS:
        value = record.get(key)
        if isinstance(value, str) and value.strip():
            return value.strip()
    return None


def _find(items: list, fact_id: str) -> dict:
    matches = [item for item in items if isinstance(item, dict) and _identifier(item) == fact_id]
    if len(matches) > 1:
        raise MatterError(f"事实编号不唯一：{fact_id}；请先人工整理案件状态")
    if matches:
        return matches[0]
    known = [_identifier(item) for item in items if isinstance(item, dict) and _identifier(item)]
    raise MatterError(f"未找到事实：{fact_id}；本案已知事实：{'、'.join(known) if known else '无'}")


def _previous_status(record: dict) -> str | None:
    """读侧口径与 casebench_view._fact_view 一致：dict 取 status，裸串取整串。"""

    verification = record.get("verification")
    if isinstance(verification, dict):
        value = verification.get("status")
        return value.strip() if isinstance(value, str) and value.strip() else None
    if isinstance(verification, str) and verification.strip():
        return verification.strip()
    return None


def _apply_verification(record: dict, status: str, method: str, actor: str, stamp: str) -> None:
    """只替换核验状态；可追溯字段（method/checked_by/checked_at/basis）按形态处理。"""

    verification = record.get("verification")
    if isinstance(verification, dict):
        # 规范形态：保留复核方法、依据与既有时间，只改状态与本次确认人/时间。
        updated = dict(verification)
        updated["status"] = status
        if method:
            updated["method"] = method
        updated["checked_by"] = actor
        updated["checked_at"] = stamp
        record["verification"] = updated
        return
    # 存量裸字符串形态：原值完整保留进 basis，不丢原始记载。
    legacy = verification.strip() if isinstance(verification, str) and verification.strip() else None
    record["verification"] = {
        "status": status,
        "method": method or None,
        "checked_by": actor,
        "checked_at": stamp,
        "basis": f"面板勾选前的原值：{legacy}" if legacy else None,
    }


def _append_history(record: dict, actor: str, change: str, stamp: str) -> None:
    """追加留痕，与真实案件的 history 元素结构一致（at / by / change）。

    history 不是契约必填字段，但限定语与旧值必须可追溯，故一律保留；
    只在超长时截断最旧记录，不静默丢弃最近变更。
    """

    history = record.get("history")
    if not isinstance(history, list):
        history = []
    history.append({"at": stamp, "by": actor, "change": change})
    record["history"] = history[-HISTORY_LIMIT:]


def update_verification(args: argparse.Namespace) -> None:
    case_dir = Path(args.case_dir).expanduser()
    root, state, state_path = _load(case_dir)
    target = _find(_facts_of(state), args.fact_id)
    previous = _previous_status(target)
    if previous == args.status:
        print(json.dumps({"status": "unchanged", "fact_id": args.fact_id,
                          "verification_status": args.status, "matter_root": str(root)},
                         ensure_ascii=False))
        return

    stamp = now_timestamp()
    method = (args.method or "").strip()
    actor = args.actor
    # 原值（含带限定语的组合编码）一律写进 history：限定语义不得静默丢失。
    change = (f"核验状态由「{previous}」改为「{args.status}」（面板人工确认）" if previous
              else f"核验状态登记为「{args.status}」（面板人工确认）")

    def apply(data: dict) -> None:
        record = _find(_facts_of(data), args.fact_id)
        _apply_verification(record, args.status, method, actor, stamp)
        _append_history(record, actor, change, stamp)

    mutate(state_path, args.actor, f"fact-{args.fact_id}-{args.status}", apply)

    fresh = _find(_facts_of(json.loads(state_path.read_text(encoding="utf-8"))), args.fact_id)
    print(json.dumps({"status": "updated", "fact_id": args.fact_id,
                      "previous_status": previous, "verification_status": args.status,
                      "form": "record" if isinstance(fresh.get("verification"), dict) else "unknown",
                      "matter_root": str(root)},
                     ensure_ascii=False))


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)

    update = commands.add_parser("update-verification", help="把事实核验状态登记为 verified/unverified")
    update.add_argument("--case-dir", required=True)
    update.add_argument("--fact-id", required=True, help="规范编号（FACT-0001）或旧式编号（F-001）")
    update.add_argument("--status", required=True, choices=STATUSES)
    update.add_argument("--method", default="", help="本次核验方式的说明；缺省不改写既有 method")
    update.add_argument("--actor", required=True, choices=ACTORS)
    update.set_defaults(handler=update_verification)
    return parser


def main(argv: list[str] | None = None) -> int:
    args = _parser().parse_args(argv)
    try:
        args.handler(args)
        return 0
    except MatterError as exc:
        print(f"错误：{exc.code}: {exc}", file=sys.stderr)
        return 2
    except (OSError, ValueError, TypeError, RuntimeError, KeyError) as exc:
        print(f"错误：MatterInvalid: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
