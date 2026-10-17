"""案件记忆 v1：候选协议、路径围栏和共享读取预检。"""
from __future__ import annotations

import hashlib
import re
from pathlib import Path

from matter_io import MatterInvalid, load_matter_state
from memory_timeline import validate_events
from workspace_io import dump_json_bytes, file_digest, has_unredacted_sensitive_text, load_json

SECTIONS = {
    'definition': '问题定义', 'facts': '涉及事实及来源', 'law': '法律分析与核验状态',
    'supporting': '支持性论证', 'counter': '不利观点与反驳', 'position': '当前倾向及置信范围',
    'selection': '论点取舍及原因', 'strategy': '策略安排', 'pending': '待核材料与下一步',
    'external': '受影响的外部成品', 'corrections': '最近的重要修正',
}
KINDS = ['new_fact_lead', 'analysis', 'hypothesis', 'counterargument', 'strategy_proposal', 'correction']
RESEARCH_STATUSES = ['open', 'researching', 'awaiting_verification', 'position_confirmed', 'superseded']
ID = re.compile(r'[A-Za-z0-9][A-Za-z0-9_-]{0,79}')
ISSUE = re.compile(r'ISS-[0-9]{4,}')
EMPTY_HASH = hashlib.sha256(b'').hexdigest()


def digest(value):
    return hashlib.sha256(dump_json_bytes(value)).hexdigest()


def safe_path(root: Path, relative: str) -> Path:
    """只允许当前 Matter 内普通路径；拒绝符号链接，包括尚未创建文件的父目录。"""
    if not isinstance(relative, str) or not relative or '\\' in relative or re.match(r'^[A-Za-z]:', relative):
        raise MatterInvalid('路径必须为案件内相对路径')
    rel = Path(relative)
    if rel.is_absolute() or any(x in ('.', '..') for x in relative.split('/')):
        raise MatterInvalid('路径越界或不规范')
    target = root / rel
    for part in [target, *target.parents]:
        if part == root:
            break
        if part.is_symlink():
            raise MatterInvalid('案件记忆不接受符号链接')
    if not target.resolve().is_relative_to(root.resolve()):
        raise MatterInvalid('路径越过 Matter')
    return target


def pending_transactions(root: Path) -> list[Path]:
    directory = safe_path(root, '_memory/transactions')
    if not directory.exists():
        return []
    result = []
    for journal in sorted(directory.glob('*.json')):
        safe_path(root, str(journal.relative_to(root)))
        record = load_json(journal)
        if not isinstance(record, dict) or record.get('status') != 'complete':
            result.append(journal)
    return result


def assert_ready(root: Path):
    if pending_transactions(root):
        raise RuntimeError('MemoryRecoveryRequired：存在未完成事务，先运行 memory.py recover；禁止继续展示或写入')


def load_case(case_dir: Path, *, ready=True):
    root, matter, state = load_matter_state(case_dir)
    for name in ('_case_state.json', '.case-bench.lock', '_memory'):
        safe_path(root, name)
    if ready:
        assert_ready(root)
    extension = state.get('memory')
    if extension is not None and (not isinstance(extension, dict) or extension.get('schema_version') != 1):
        raise MatterInvalid('MemorySchemaUnsupported')
    return root, matter, state


def find_issue(state, identifier):
    if not isinstance(identifier, str) or not ISSUE.fullmatch(identifier):
        raise MatterInvalid('Issue ID 格式错误')
    found = [x for x in state.get('issues', []) if isinstance(x, dict) and x.get('issue_id') == identifier]
    if len(found) != 1:
        raise MatterInvalid('Issue 必须已登记且唯一；不能按标题自动合并')
    return found[0]


def require_enabled(state):
    if not state.get('memory', {}).get('enabled'):
        raise MatterInvalid('案件记忆未启用；需明确执行 memory.py enable')


def validate_capture(root, matter, state, payload):
    if not isinstance(payload, dict):
        raise MatterInvalid('候选必须是 JSON 对象')
    allowed = {'schema_version', 'capture_id', 'matter_id', 'issue_id', 'session_ref', 'kind', 'summary', 'changes'}
    if set(payload) - allowed or (allowed - {'session_ref'}) - set(payload):
        raise MatterInvalid('候选字段缺失或存在未知字段；确认状态不能由候选输入')
    if payload.get('schema_version') != 1 or payload.get('matter_id') != matter['matter']['id']:
        raise MatterInvalid('候选版本或 Matter 身份不符')
    if not isinstance(payload.get('capture_id'), str) or not ID.fullmatch(payload['capture_id']):
        raise MatterInvalid('capture_id 格式错误')
    find_issue(state, payload.get('issue_id'))
    if payload.get('kind') not in KINDS:
        raise MatterInvalid('候选 kind 非法；律师确认须走独立 confirm 命令')
    if not isinstance(payload.get('summary'), str) or not 1 <= len(payload['summary'].strip()) <= 800:
        raise MatterInvalid('summary 须为 1–800 字')
    if 'session_ref' in payload and (not isinstance(payload['session_ref'], str) or len(payload['session_ref']) > 200):
        raise MatterInvalid('session_ref 只能是短来源标识')
    changes = payload.get('changes')
    if not isinstance(changes, list) or not 1 <= len(changes) <= len(SECTIONS):
        raise MatterInvalid('changes 必须是非空章节数组')
    seen = set()
    for change in changes:
        if not isinstance(change, dict) or not {'section', 'text', 'sources', 'reason'} <= set(change) or set(change) - {'section', 'text', 'sources', 'reason', 'events'}:
            raise MatterInvalid('change 需要 section/text/sources/reason')
        section = change['section']
        if section not in SECTIONS or section in seen:
            raise MatterInvalid('章节未知或重复')
        seen.add(section)
        if 'events' in change and section != 'facts':
            raise MatterInvalid('events 仅允许用于 facts 章节')
        if section == 'facts' and 'timeline_events' in find_issue(state, payload['issue_id']).get('memory', {}) and 'events' not in change:
            raise MatterInvalid('已有时间线的事实更新须提交完整 events，避免旧事件与新正文脱节')
        if any(not isinstance(change[k], str) or not change[k].strip() for k in ('text', 'reason')):
            raise MatterInvalid('正文和变更理由不能为空')
        if len(change['text']) > 30000 or '<!-- cb:' in change['text']:
            raise MatterInvalid('正文过长或包含受管锚点')
        sources = change['sources']
        if not isinstance(sources, list) or not sources:
            raise MatterInvalid('每项变更须有来源；假设可引用明确标为未核的研究输入')
        for source in sources:
            fields = {'kind', 'relative_path', 'locator', 'verification', 'sha256'}
            if not isinstance(source, dict) or set(source) != fields:
                raise MatterInvalid('来源需要 kind/relative_path/locator/verification/sha256')
            if source['kind'] not in ('material', 'research', 'instruction'):
                raise MatterInvalid('来源类型非法')
            # MVP 不接受由候选宣布“已核验”；原件核验仍由现有事实/依据登记协议承担。
            if source['verification'] != 'unverified':
                raise MatterInvalid('候选来源默认未核；不能借捕获升级事实或法条核验')
            if not isinstance(source['locator'], str) or not source['locator'].strip():
                raise MatterInvalid('来源定位不能为空')
            path = safe_path(root, source['relative_path'])
            if not path.is_file() or file_digest(path) != source['sha256']:
                raise MatterInvalid('来源文件缺失或哈希已变')
        if 'events' in change:
            validate_events(change['events'], sources, state)
    if has_unredacted_sensitive_text(str(payload)):
        raise MatterInvalid('候选包含疑似凭据；先去除')
