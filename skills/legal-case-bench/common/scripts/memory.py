#!/usr/bin/env python3
"""案件记忆：enable/context/capture/reconcile/confirm/commit/recover/refresh。默认读取零写入。"""
from __future__ import annotations

import argparse
import copy
import difflib
import json
from pathlib import Path

from matter_io import MatterError, now_timestamp
from memory_contract import (ID, SECTIONS, digest, find_issue, load_case, require_enabled,
                             safe_path, validate_capture)
from memory_render import (OVERVIEW, CARD_LIMIT, excerpt, extract, issue_document, issue_path,
                           overview_document, render_change, replace, section_text, sha)
from memory_transaction import recover, submit
from state_update import mutate
from workspace_io import atomic_write, dump_json_bytes, file_digest, load_json, workspace_lock, writer_record


def enable(case_dir, actor, enabled=True):
    root, _, state = load_case(case_dir)
    if state.get('memory', {}).get('enabled', False) == enabled:
        return {'status': 'unchanged', 'enabled': enabled}
    def apply(data):
        extension = data.setdefault('memory', {'schema_version': 1, 'committed': {}, 'renderer_version': '5.1'})
        extension['enabled'] = enabled
    mutate(root / '_case_state.json', actor, 'memory-enable' if enabled else 'memory-disable', apply)
    return {'status': 'enabled' if enabled else 'disabled'}


def context(case_dir, issue_id=None):
    root, matter, state = load_case(case_dir)
    result = {'memory_version': 1, 'matter_id': matter['matter']['id'],
              'enabled': bool(state.get('memory', {}).get('enabled')), 'issues': [], 'files_read': ['matter.yaml', '_case_state.json']}
    if not result['enabled']:
        return result
    overview = safe_path(root, OVERVIEW)
    if overview.exists():
        document = overview.read_text(encoding='utf-8')
        expected = state.get('memory', {}).get('overview_block_hash')
        if not expected or sha(extract(document, 'overview')) != expected:
            raise RuntimeError('MemoryConflict：总底稿人工修改，需人工合并')
        result['overview'] = document
        result['files_read'].append(OVERVIEW)
    for issue in state.get('issues', []):
        result['issues'].append({'issue_id': issue.get('issue_id'), 'title': issue.get('title'),
                                 'research_status': issue.get('memory', {}).get('research_status', 'open'),
                                 'summary': issue.get('memory', {}).get('summary'),
                                 'draft': issue.get('memory', {}).get('path')})
    if issue_id:
        issue = find_issue(state, issue_id)
        result['issue'] = {'issue_id': issue_id, 'body': issue_document(root, issue),
                           'document_sha256': file_digest(safe_path(root, issue_path(issue_id))),
                           'metadata': {k: v for k, v in issue.get('memory', {}).items()
                                        if k in ('path', 'sha256', 'research_status', 'summary', 'updated_at', 'confirmations', 'timeline_events')},
                           'facts': [f for f in state.get('facts', []) if (f.get('fact_id') or f.get('id')) in issue.get('fact_refs', [])]}
        if safe_path(root, issue_path(issue_id)).exists():
            result['files_read'].append(issue_path(issue_id))
        result['source_warnings'] = []
        for section, sources in issue.get('memory', {}).get('source_refs', {}).items():
            for source in sources:
                source_path = safe_path(root, source['relative_path'])
                if not source_path.is_file() or file_digest(source_path) != source['sha256']:
                    result['source_warnings'].append({'section': section, 'path': source['relative_path'], 'status': 'source_changed_or_missing'})
                if source_path.is_file() and source['relative_path'] not in result['files_read']:
                    result['files_read'].append(source['relative_path'])
    from memory_contract import assert_ready
    assert_ready(root)
    result['read_file_count'] = len(result['files_read'])
    return result


def _candidate_path(root, capture_id):
    if not isinstance(capture_id, str) or not ID.fullmatch(capture_id):
        raise ValueError('capture_id 格式错误')
    return safe_path(root, f'_memory/inbox/{capture_id}.json')


def capture(case_dir, payload, actor):
    root, matter, state = load_case(case_dir)
    require_enabled(state)
    validate_capture(root, matter, state, payload)
    path = _candidate_path(root, payload['capture_id'])
    with workspace_lock(root):
        root, matter, state = load_case(root)
        require_enabled(state)
        validate_capture(root, matter, state, payload)
        old = load_json(path)
        if old:
            if old.get('payload_hash') != digest(payload):
                raise RuntimeError('CaptureIdConflict：同一 capture_id 对应不同内容')
            return {'status': 'duplicate', 'capture_id': payload['capture_id']}
        issue = find_issue(state, payload['issue_id'])
        document = issue_document(root, issue)
        record = {'schema_version': 1, 'payload': payload, 'payload_hash': digest(payload),
                  'base_issue_hash': digest(issue), 'base_document_hash': file_digest(safe_path(root, issue_path(payload['issue_id']))),
                  'writer': writer_record(actor, payload['capture_id']), 'base_document': document}
        atomic_write(path, dump_json_bytes(record), file_digest(path))
    return {'status': 'captured', 'capture_id': payload['capture_id']}


def _proposal(root, matter, state, capture_id):
    record = load_json(_candidate_path(root, capture_id))
    if not isinstance(record, dict):
        raise ValueError('候选不存在')
    payload = record['payload']
    if record['payload_hash'] != digest(payload) or payload['capture_id'] != capture_id:
        raise ValueError('候选内容已被修改')
    committed = state.get('memory', {}).get('committed', {}).get(capture_id)
    if committed:
        if committed['payload_hash'] != record['payload_hash']:
            raise RuntimeError('CaptureIdConflict')
        return record, {'status': 'already_committed', 'capture_id': capture_id}
    validate_capture(root, matter, state, payload)
    issue = find_issue(state, payload['issue_id'])
    relative = issue_path(payload['issue_id'])
    current = safe_path(root, relative)
    actual = current.read_text(encoding='utf-8') if current.exists() else ''
    before = record['base_document'] if current.exists() else ''
    differences = list(difflib.unified_diff(before.splitlines(), actual.splitlines(), fromfile='capture-base', tofile='current', lineterm=''))
    if digest(issue) != record['base_issue_hash'] or file_digest(current) != record['base_document_hash']:
        return record, {'status': 'conflict', 'issue_id': payload['issue_id'], 'diff': differences,
                        'reason': 'Issue 或正文已变化；保留当前文件，重新读取后另建候选'}
    document = issue_document(root, issue)
    decision = record.get('decision')
    if decision and decision.get('payload_hash') != record['payload_hash']:
        raise ValueError('确认与候选哈希不符')
    blocked = []
    changes = []
    for change in payload['changes']:
        key = change['section']
        previous = issue.get('memory', {}).get('confirmations', {}).get(key, {}).get('level')
        legacy_position = issue.get('current_position') or {}
        legacy_confirmed = key == 'position' and (legacy_position.get('confirmed_by') or legacy_position.get('approval') == 'lawyer_confirmed')
        if (previous == 'lawyer_confirmed' or legacy_confirmed) and not decision:
            blocked.append(key)
        new_text = render_change(change, 'lawyer_confirmed' if decision else 'candidate', capture_id, decision)
        old_text = extract(document, key)
        changes.append({'section': key, 'old': old_text, 'new': new_text,
                        'diff': list(difflib.unified_diff(old_text.splitlines(), new_text.splitlines(), lineterm=''))})
    return record, {'status': 'needs_confirmation' if blocked else 'ready', 'capture_id': capture_id,
                    'issue_id': payload['issue_id'], 'blocked_sections': blocked, 'changes': changes}


def reconcile(case_dir, capture_id):
    root, matter, state = load_case(case_dir)
    require_enabled(state)
    return _proposal(root, matter, state, capture_id)[1]


def confirm(case_dir, capture_id, by, instruction_ref, instruction_text):
    # 这是受信调用方的律师指示登记，不是身份认证服务；不能从模型自称或候选中调用。
    root, _, _ = load_case(case_dir)
    if not all(isinstance(s, str) and s.strip() for s in (by, instruction_ref, instruction_text)):
        raise ValueError('须记录律师、真实指示来源与原指示；禁止模拟确认')
    if len(instruction_text) > 2000:
        raise ValueError('仅记录当前事项相关指示，不保存完整聊天')
    with workspace_lock(root):
        root, matter, state = load_case(root)
        require_enabled(state)
        record, proposed = _proposal(root, matter, state, capture_id)
        if proposed['status'] in ('already_committed', 'conflict'):
            return proposed
        if record.get('decision'):
            return {'status': 'already_confirmed'}
        record['decision'] = {'by': by, 'at': now_timestamp(), 'instruction_ref': instruction_ref,
                              'instruction_text': instruction_text, 'payload_hash': record['payload_hash']}
        path = _candidate_path(root, capture_id)
        atomic_write(path, dump_json_bytes(record), file_digest(path))
    return {'status': 'confirmed_for_commit', 'capture_id': capture_id}


def sync_pending(data, issue, payload):
    """调查行动落入统一pending；已完成/手改条目不重建，来源键保证重试幂等。"""
    from memory_render import points
    pending = next((c for c in payload['changes'] if c['section']=='pending'), None)
    if not pending: return
    items = data.setdefault('pending_items', [])
    import re
    from matter_io import next_pending_item_id, record_sequence, recorded_sequence
    paragraphs = re.split(r'\n\s*\n|\n(?=\s*[-*] )', pending['text'])
    texts = [point.lstrip('-* ').strip() for paragraph in paragraphs for point in points(paragraph)]
    for text in texts:
        if re.fullmatch(r'(?:无|无需)新增事实调查[。；]?', text): continue
        key = digest({'issue': issue['issue_id'], 'text': text})
        if any(t.get('memory_action_key')==key or (t.get('issue_ref')==issue['issue_id'] and (t.get('title') or t.get('item'))==text) for t in items): continue
        tid = next_pending_item_id(items, recorded_sequence(data, 'pending_item'))
        record_sequence(data, 'pending_item', tid)
        items.append({'item_id':tid, 'title':text, 'issue_ref':issue['issue_id'],
                      'priority':'medium', 'status':'open', 'current_stage':True,
                      'memory_action_key':key, 'origin':payload['capture_id']})


def commit_capture(case_dir, capture_id, actor, *, fail_after=None):
    root, _, _ = load_case(case_dir)
    with workspace_lock(root):
        state_baseline = file_digest(root / '_case_state.json')
        overview_baseline = file_digest(safe_path(root, OVERVIEW))
        root, matter, state = load_case(root)
        require_enabled(state)
        record, proposed = _proposal(root, matter, state, capture_id)
        if proposed['status'] != 'ready':
            return proposed
        payload = record['payload']
        data = copy.deepcopy(state)
        issue = find_issue(data, payload['issue_id'])
        document = issue_document(root, issue)
        decision = record.get('decision')
        if all(issue.get('memory', {}).get('content_hashes', {}).get(x['section']) == digest(x)
               for x in payload['changes']) and not decision:
            return {'status': 'unchanged', 'capture_id': capture_id}
        old_meta = issue.get('memory', {})
        meta = copy.deepcopy(old_meta) or {'schema_version': 1, 'confirmations': {}, 'cards': {}}
        for change in proposed['changes']:
            key = change['section']
            document = replace(document, key, change['new'])
            meta['confirmations'][key] = {'level': 'lawyer_confirmed' if decision else 'candidate',
                                          'capture_id': capture_id, 'decision': decision}
        for change in payload['changes']:
            meta.setdefault('content_hashes', {})[change['section']] = digest(change)
            meta.setdefault('source_refs', {})[change['section']] = change['sources']
            meta['cards'][change['section']] = excerpt(change['text'])
            if 'events' in change:
                meta['timeline_events'] = copy.deepcopy(change['events'])
        meta.update({'path': issue_path(payload['issue_id']), 'sha256': sha(document),
                     'section_hashes': {k: sha(extract(document, k)) for k in SECTIONS},
                     'updated_at': now_timestamp(), 'summary': payload['summary'],
                     'research_status': 'position_confirmed' if meta['confirmations'].get('position', {}).get('level') == 'lawyer_confirmed' else 'awaiting_verification'})
        if payload['kind'] in ('counterargument', 'correction', 'new_fact_lead'):
            meta['research_status'] = 'awaiting_verification'
        issue['memory'] = meta
        issue['updated_at'] = meta['updated_at']
        # 只同步明确提出的立场摘要，保留 current_position 的扩展字段与历史基线快照。
        position = next((x for x in payload['changes'] if x['section'] == 'position'), None)
        if position:
            current = issue.setdefault('current_position', {})
            current['summary'] = position['text'][:800]
            current['approval'] = 'lawyer_confirmed' if decision else 'candidate'
        if data.get('memory', {}).get('renderer_version') == '5.1':
            sync_pending(data, issue, payload)
        data['memory'].setdefault('committed', {})[capture_id] = {'payload_hash': record['payload_hash'], 'issue_id': payload['issue_id'], 'at': meta['updated_at']}
        overview, overview_hash = overview_document(root, data, matter, {issue_path(payload['issue_id']): document})
        data['memory']['overview_block_hash'] = overview_hash
        data['last_writer'] = writer_record(actor, capture_id)
        outputs = {issue_path(payload['issue_id']): document.encode('utf-8'), OVERVIEW: overview.encode('utf-8'),
                   '_case_state.json': dump_json_bytes(data)}
        expected = {issue_path(payload['issue_id']): record['base_document_hash'],
                    OVERVIEW: overview_baseline, '_case_state.json': state_baseline}
        txid = submit(root, outputs, expected,
                      {'matter_id': matter['matter']['id'], 'issue_id': payload['issue_id'], 'capture_id': capture_id,
                       'writer': data['last_writer'], 'summary': payload['summary'], 'decision': decision,
                       'payload_hash': record['payload_hash']}, fail_after=fail_after)
        return {'status': 'committed', 'capture_id': capture_id, 'transaction_id': txid,
                'draft': OVERVIEW, 'issue_draft': issue_path(payload['issue_id'])}


def refresh(case_dir, actor):
    """只重排底稿版式：入口摘要按句收口，正文与任何判断不变。

    用于渲染规则升级后刷新既有底稿，不重写 ISS 章节、不改变确认等级、不补录事件。
    受管块与律师手工补充的保护与 commit 完全一致；正文哈希变化会停止并报告。
    """

    root, _, _ = load_case(case_dir)
    with workspace_lock(root):
        state_baseline = file_digest(root / '_case_state.json')
        overview_baseline = file_digest(safe_path(root, OVERVIEW))
        root, matter, state = load_case(root)
        require_enabled(state)
        data = copy.deepcopy(state)
        updated = []
        for issue in data.get('issues', []):
            meta = issue.get('memory') if isinstance(issue, dict) else None
            if not meta:
                continue
            if file_digest(safe_path(root, issue_path(issue['issue_id']))) != meta.get('sha256'):
                raise RuntimeError(f"MemoryConflict：{issue['issue_id']} 正文已变化；请人工合并后再刷新")
            document = safe_path(root, issue_path(issue['issue_id'])).read_text(encoding='utf-8')
            old_cards = meta.setdefault('cards', {})
            for key in list(old_cards):
                new_value = excerpt(section_text(document, key))
                if new_value != old_cards[key]:
                    old_cards[key] = new_value
                    updated.append(issue['issue_id'])
        overview, overview_hash = overview_document(root, data, matter)
        if not updated and overview_hash == state.get('memory', {}).get('overview_block_hash'):
            return {'status': 'unchanged'}
        data['memory']['overview_block_hash'] = overview_hash
        data['last_writer'] = writer_record(actor, 'memory-refresh')
        outputs = {OVERVIEW: overview.encode('utf-8'), '_case_state.json': dump_json_bytes(data)}
        expected = {OVERVIEW: overview_baseline, '_case_state.json': state_baseline}
        txid = submit(root, outputs, expected,
                      {'matter_id': matter['matter']['id'], 'issue_id': None, 'capture_id': 'memory-refresh',
                       'writer': data['last_writer'], 'summary': '仅重排底稿版式', 'decision': None,
                       'payload_hash': None})
    return {'status': 'refreshed', 'transaction_id': txid, 'draft': OVERVIEW,
            'cards_excerpted': sorted(set(updated))}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='command', required=True)
    for name in ('enable', 'disable', 'context', 'capture', 'reconcile', 'confirm', 'commit', 'recover', 'refresh'):
        part = commands.add_parser(name)
        part.add_argument('--case-dir', required=True)
        if name in ('enable', 'disable', 'capture', 'commit', 'refresh'):
            part.add_argument('--actor', required=True, choices=['codex', 'dsh', 'myagents', 'workbuddy'])
        if name == 'context':
            part.add_argument('--issue-id')
        if name == 'capture':
            part.add_argument('--input', required=True)
        if name in ('reconcile', 'confirm', 'commit'):
            part.add_argument('--capture-id', required=True)
        if name == 'confirm':
            part.add_argument('--by', required=True)
            part.add_argument('--instruction-ref', required=True)
            part.add_argument('--instruction-text', required=True)
    args = parser.parse_args(argv)
    try:
        case = Path(args.case_dir).expanduser()
        if args.command in ('enable', 'disable'):
            result = enable(case, args.actor, args.command == 'enable')
        elif args.command == 'context':
            result = context(case, args.issue_id)
        elif args.command == 'capture':
            result = capture(case, json.loads(Path(args.input).read_text(encoding='utf-8')), args.actor)
        elif args.command == 'reconcile':
            result = reconcile(case, args.capture_id)
        elif args.command == 'confirm':
            result = confirm(case, args.capture_id, args.by, args.instruction_ref, args.instruction_text)
        elif args.command == 'commit':
            result = commit_capture(case, args.capture_id, args.actor)
        elif args.command == 'refresh':
            result = refresh(case, args.actor)
        else:
            root, _, _ = load_case(case, ready=False)
            result = recover(root)
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return 2 if result.get('status') in ('conflict', 'needs_confirmation') else 0
    except (MatterError, OSError, ValueError, RuntimeError, TypeError, KeyError) as exc:
        print(json.dumps({'error': str(exc)}, ensure_ascii=False))
        return 2


if __name__ == '__main__':
    raise SystemExit(main())
