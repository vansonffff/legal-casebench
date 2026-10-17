"""同一 Matter 锁内的多文件提交；日志先落盘，崩溃后显式前滚恢复。"""
from __future__ import annotations

import hashlib
import json
import re
import uuid
from pathlib import Path

from memory_contract import assert_ready, pending_transactions, safe_path
from state_update import matter_identity_precheck
from workspace_io import atomic_write, dump_json_bytes, file_digest, load_json, workspace_lock


def _target(root, relative):
    workpaper_cache = bool(re.fullmatch(r'_memory/workpapers/[a-f0-9]{16}/(?:sync\.json|body\.md|candidates/[a-f0-9]{32}\.json)', relative))
    parts = Path(relative).parts
    child_workpaper = len(parts) == 2 and parts[-1] == '00-律师工作底稿.md' and not parts[0].startswith(('_', '.', '01-', '02-', '03-')) and safe_path(root, relative).is_file()
    if relative not in ('_case_state.json', '00-律师工作底稿.md') and not re.fullmatch(r'03-法律问题/ISS-[0-9]{4,}\.md', relative) and not workpaper_cache and not child_workpaper:
        raise ValueError('事务目标不在记忆写入白名单')
    return safe_path(root, relative)


def submit(root: Path, outputs: dict[str, bytes], expected: dict[str, str], audit: dict, *, fail_after=None):
    """调用者已持锁；故障注入参数只供测试。提交前完整校验全部目标。"""
    assert_ready(root)
    if set(outputs) != set(expected):
        raise ValueError('事务基线不完整')
    targets = {rel: _target(root, rel) for rel in outputs}
    for rel, path in targets.items():
        if file_digest(path) != expected[rel]:
            raise RuntimeError('MemoryConflict：文件已变，禁止覆盖')
    matter_identity_precheck(root / '_case_state.json', load_json(root / '_case_state.json'))
    if '_case_state.json' not in outputs:
        raise ValueError('事务必须包含 State')
    matter_identity_precheck(root / '_case_state.json', json.loads(outputs['_case_state.json']))
    matter_baseline = file_digest(root / 'matter.yaml')
    txid = uuid.uuid4().hex
    journal_path = safe_path(root, f'_memory/transactions/{txid}.json')
    entries = []
    for i, (rel, content) in enumerate(outputs.items()):
        staged = f'_memory/transactions/{txid}/new-{i}'
        backup = f'_memory/revisions/{txid}/old-{i}'
        path = targets[rel]
        atomic_write(safe_path(root, staged), content)
        if path.exists():
            atomic_write(safe_path(root, backup), path.read_bytes())
        entries.append({'path': rel, 'expected': expected[rel], 'new_hash': hashlib.sha256(content).hexdigest(),
                        'staged': staged, 'backup': backup if path.exists() else None})
    journal = {'schema_version': 1, 'transaction_id': txid, 'status': 'prepared',
               'matter_hash': matter_baseline, 'audit': audit, 'entries': entries}
    if file_digest(root / 'matter.yaml') != matter_baseline:
        raise RuntimeError('Matter 在暂存期间变化，停止提交')
    for rel, path in targets.items():
        if file_digest(path) != expected[rel]:
            raise RuntimeError('MemoryConflict：暂存期间文件变化，停止提交')
    atomic_write(journal_path, dump_json_bytes(journal))
    # journal 落盘之后才触碰业务文件，任何中断均留下可检测状态。
    for i, entry in enumerate(entries):
        if fail_after == i:
            raise RuntimeError('测试注入：模拟进程中断')
        atomic_write(targets[entry['path']], safe_path(root, entry['staged']).read_bytes(), entry['expected'])
    if fail_after == len(entries):
        raise RuntimeError('测试注入：文件已写入但完成标记尚未落盘')
    journal['status'] = 'complete'
    atomic_write(journal_path, dump_json_bytes(journal), file_digest(journal_path))
    return txid


def recover(root: Path):
    """只有每个目标仍是旧版或事务新版才前滚；人工编辑或身份改变则零写入停止。"""
    safe_path(root, '.case-bench.lock')
    with workspace_lock(root):
        journals = pending_transactions(root)
        if len(journals) > 1:
            raise RuntimeError('存在多笔未完成事务，需人工核查；未执行恢复')
        if not journals:
            return {'status': 'no_pending_transaction'}
        path = journals[0]
        journal = load_json(path)
        if journal.get('schema_version') != 1 or journal.get('status') != 'prepared':
            raise ValueError('事务日志无法恢复')
        if file_digest(root / 'matter.yaml') != journal['matter_hash']:
            raise RuntimeError('Matter 已变化，停止恢复')
        entries = journal['entries']
        targets = {}
        for entry in entries:
            target = _target(root, entry['path'])
            content = safe_path(root, entry['staged']).read_bytes()
            if hashlib.sha256(content).hexdigest() != entry['new_hash']:
                raise RuntimeError('事务暂存文件已损坏')
            if file_digest(target) not in (entry['expected'], entry['new_hash']):
                raise RuntimeError('MemoryConflict：恢复目标含人工或外部修改，停止恢复')
            targets[entry['path']] = (target, content)
        state_entry = next((e for e in entries if e['path'] == '_case_state.json'), None)
        if state_entry is None:
            raise ValueError('事务缺少 State')
        staged_state = load_json(safe_path(root, state_entry['staged']))
        matter_identity_precheck(root / '_case_state.json', staged_state)
        matter_identity_precheck(root / '_case_state.json', load_json(root / '_case_state.json'))
        for entry in entries:
            target, content = targets[entry['path']]
            if file_digest(target) != entry['new_hash']:
                atomic_write(target, content, entry['expected'])
        journal['status'] = 'complete'
        atomic_write(path, dump_json_bytes(journal), file_digest(path))
        return {'status': 'recovered', 'transaction_id': journal['transaction_id']}
