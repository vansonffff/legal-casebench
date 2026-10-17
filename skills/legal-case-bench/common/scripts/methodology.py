#!/usr/bin/env python3
"""纯方法论库 v1：候选、逐项审核、正式检索和只读旧库预览。"""
from __future__ import annotations

import argparse
import copy
import hashlib
import json
import re
from pathlib import Path

from matter_io import MatterError
from memory_contract import EMPTY_HASH, digest, safe_path
from workspace_io import (atomic_write, dump_json_bytes, file_digest, has_unredacted_sensitive_text,
                          load_json, workspace_lock, writer_record)

METHOD_ID = re.compile(r'METHOD-[0-9]{4,}')
OP_ID = re.compile(r'[A-Za-z0-9][A-Za-z0-9_-]{0,79}')
FIELDS = {'schema_version', 'title', 'purpose', 'scope', 'steps', 'checklist', 'boundaries', 'tags'}
REVIEW_CHECKS = ('no_case_facts', 'no_identifiers', 'no_case_positions_or_results',
                 'no_document_excerpts', 'abstract_method_only', 'scope_and_limits_checked')
# 只报告风险代码，不回显疑似个人信息；未命中绝不等于通过语义脱敏。
PATTERNS = {
    'case_identifier': r'(?:[（(][12][0-9]{3}[）)]\S{0,18}(?:民|刑|行|破|强清)\S{0,20}号)|(?:\b(?:ISS|FACT|PN|AA|RA)-[0-9]+\b)',
    'identity_or_contact': r'(?:\b[0-9]{17}[0-9Xx]\b)|(?:\b1[3-9][0-9]{9}\b)|(?:[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})',
    'specific_entity': r'(?:有限责任公司|有限公司|股份公司|甲方|乙方)|(?:[\u4e00-\u9fff]{1,4}(?:先生|女士|某某))',
    'case_number_or_date': r'(?:[12][0-9]{3}[-/年][0-9]{1,2}[-/月][0-9]{1,2})|(?:[0-9][0-9,.]*\s*(?:万元|亿元|元人民币|元))',
    'case_outcome_or_pleading': r'(?:判决如下|诉讼请求[：:]|事实与理由[：:]|本案|法院(?:判决|认定)|支持(?:原告|被告)|驳回(?:原告|被告|诉讼请求))',
    'concrete_legal_answer': r'(?:一律|必然|当然)(?:有效|无效|成立|无责)|(?:应当认定.{0,12}(?:无效|有效|成立))',
    'private_path_or_link': r'(?:https?://|file://|[A-Za-z]:\\|/(?:Users|home)/|\.\./|matter_id|session_ref)',
    'embedded_markup': r'(?:<!--[\s\S]*?-->|<script\b|!\[|\]\([^)]*\))',
}


def inspect_content(payload):
    text = json.dumps(payload, ensure_ascii=False)
    flags = [code for code, pattern in PATTERNS.items() if re.search(pattern, text, re.I)]
    if has_unredacted_sensitive_text(text):
        flags.append('credential_like_text')
    return {'blocked': bool(flags), 'flags': flags,
            'semantic_review_required': True, 'required_checks': list(REVIEW_CHECKS)}


def validate_payload(payload):
    if not isinstance(payload, dict) or set(payload) != FIELDS or type(payload['schema_version']) is not int or payload['schema_version'] != 1:
        raise ValueError('MethodSchemaInvalid：只接受纯方法字段；不保存来源案件、法条结论或任意扩展字段')
    for key in ('title', 'purpose'):
        if not isinstance(payload[key], str) or not payload[key].strip() or len(payload[key]) > (160 if key == 'title' else 1200):
            raise ValueError(f'MethodSchemaInvalid：{key} 长度或类型无效')
    for key in ('scope', 'steps', 'checklist', 'boundaries', 'tags'):
        values = payload[key]
        if not isinstance(values, list) or (not values and key != 'tags') or len(values) > 30:
            raise ValueError(f'MethodSchemaInvalid：{key} 必须是有限非空数组（tags 可空）')
        if any(not isinstance(x, str) or not x.strip() or len(x) > 1200 for x in values):
            raise ValueError(f'MethodSchemaInvalid：{key} 条目无效')
        if len(set(values)) != len(values):
            raise ValueError(f'MethodSchemaInvalid：{key} 存在重复条目')
    report = inspect_content(payload)
    if report['blocked']:
        raise ValueError('MethodContentBlocked：' + ','.join(report['flags']))
    return report


def root_path(root):
    root = Path(root).expanduser().absolute()
    if root.is_symlink() or not root.is_dir():
        raise ValueError('方法库工作区必须是已存在的普通目录')
    for relative in ('_methods', '_methods/_index.json', '.case-bench.lock'):
        safe_path(root, relative)
    return root


def _empty():
    return {'schema_version': 1, 'sequence': 0, 'methods': [], 'operations': {}}


def _index_path(root):
    return safe_path(root, '_methods/_index.json')


def _id(identifier):
    if not isinstance(identifier, str) or not METHOD_ID.fullmatch(identifier):
        raise ValueError('MethodIdInvalid')
    return identifier


def _find(index, identifier):
    _id(identifier)
    matches = [x for x in index['methods'] if x['id'] == identifier]
    if len(matches) != 1:
        raise ValueError('MethodNotFound')
    return matches[0]


def load_index(root):
    path = _index_path(root)
    if not path.exists():
        return _empty()
    index = load_json(path)
    if (not isinstance(index, dict) or type(index.get('schema_version')) is not int or index.get('schema_version') != 1 or
        type(index.get('sequence')) is not int or index['sequence'] < 0 or
        not isinstance(index.get('methods'), list) or not isinstance(index.get('operations'), dict)):
        raise ValueError('MethodIndexInvalid：未知版本或损坏；不自动重建')
    identifiers = set()
    for entry in index['methods']:
        if not isinstance(entry, dict) or not METHOD_ID.fullmatch(str(entry.get('id', ''))) or entry['id'] in identifiers:
            raise ValueError('MethodIndexInvalid：编号缺失或重复')
        identifiers.add(entry['id'])
        if not isinstance(entry.get('versions'), list) or not entry['versions']:
            raise ValueError('MethodIndexInvalid：版本记录缺失')
        versions = set()
        for version in entry['versions']:
            number = version.get('version') if isinstance(version, dict) else None
            if type(number) is not int or number < 1 or number in versions:
                raise ValueError('MethodIndexInvalid：版本异常')
            versions.add(number)
            if version.get('status') not in ('candidate', 'approved'):
                raise ValueError('MethodIndexInvalid：状态异常')
        active = entry.get('active_version')
        if active is not None and (type(active) is not int or active not in versions or
                next(v for v in entry['versions'] if v['version'] == active)['status'] != 'approved'):
            raise ValueError('MethodIndexInvalid：正式版本指针异常')
        if int(entry['id'].split('-')[1]) > index['sequence']:
            raise ValueError('MethodIndexInvalid：编号高水位异常')
    return index


def _version(entry, version):
    if type(version) is not int or version < 1:
        raise ValueError('MethodVersionInvalid')
    found = next((v for v in entry['versions'] if v['version'] == version), None)
    if found is None:
        raise ValueError('MethodVersionNotFound')
    return found


def _candidate_relative(identifier, version):
    return f'_methods/candidates/{_id(identifier)}.v{version}.json'


def _approved_relative(identifier, version):
    suffix = '' if version == 1 else f'.v{version}'
    return f'_methods/{_id(identifier)}{suffix}.md'


def _read_candidate(root, entry, version):
    relative = _candidate_relative(entry['id'], version['version'])
    path = safe_path(root, relative)
    if version.get('candidate_path') != relative or not path.is_file() or file_digest(path) != version.get('candidate_sha256'):
        raise ValueError('MethodCandidateConflict：候选被修改或索引不符')
    record = load_json(path)
    if (not isinstance(record, dict) or type(record.get('schema_version')) is not int or record.get('schema_version') != 1 or record.get('id') != entry['id'] or record.get('version') != version['version'] or
            record.get('payload_hash') != version.get('payload_hash') or digest(record.get('method')) != version.get('payload_hash')):
        raise ValueError('MethodCandidateConflict：候选身份或正文哈希不符')
    validate_payload(record['method'])
    return record


def _immutable(path, content):
    """不可变对象先写，索引最后 CAS 发布；相同对象可恢复重试，异文不覆盖。"""
    if path.exists():
        if path.read_bytes() != content:
            raise RuntimeError('MethodFileConflict：既有文件不同，保留人工改动或中断现场')
        return
    atomic_write(path, content, EMPTY_HASH)


def propose(root, payload, operation_id, actor, identifier=None):
    root = root_path(root)
    validate_payload(payload)
    if not isinstance(operation_id, str) or not OP_ID.fullmatch(operation_id):
        raise ValueError('MethodOperationIdInvalid')
    writer_record(actor, operation_id)
    if identifier is not None:
        _id(identifier)
    request_hash = digest({'method': payload, 'id': identifier})
    with workspace_lock(root):
        index = load_index(root)
        baseline = file_digest(_index_path(root))
        if operation_id in index['operations']:
            old = index['operations'][operation_id]
            if old['request_hash'] != request_hash:
                raise RuntimeError('MethodOperationConflict：同一幂等键的内容不同')
            entry = _find(index, old['id'])
            _read_candidate(root, entry, _version(entry, old['version']))
            return {'status': 'duplicate', 'id': old['id'], 'version': old['version']}
        data = copy.deepcopy(index)
        if identifier is None:
            data['sequence'] += 1
            identifier = f'METHOD-{data["sequence"]:04d}'
            entry = {'id': identifier, 'versions': [], 'active_version': None}
            data['methods'].append(entry)
        else:
            entry = _find(data, identifier)
        number = max((v['version'] for v in entry['versions']), default=0) + 1
        # 相同内容无须再次申请审核，但同标题的新方法并不自动合并。
        for item in entry['versions']:
            if item['payload_hash'] == digest(payload):
                return {'status': 'unchanged', 'id': identifier, 'version': item['version']}
        relative = _candidate_relative(identifier, number)
        path = safe_path(root, relative)
        record = {'schema_version': 1, 'id': identifier, 'version': number, 'method': payload,
                  'payload_hash': digest(payload), 'operation_id': operation_id,
                  'request_hash': request_hash, 'writer': writer_record(actor, operation_id)}
        if path.exists():
            # 先写候选后索引失败时，只允许同一请求恢复；不重新分配或覆盖旧对象。
            orphan = load_json(path)
            if (not isinstance(orphan, dict) or orphan.get('request_hash') != request_hash or
                    orphan.get('operation_id') != operation_id or orphan.get('id') != identifier or
                    orphan.get('version') != number or orphan.get('method') != payload or
                    orphan.get('payload_hash') != digest(payload)):
                raise RuntimeError('MethodFileConflict：未登记候选与本请求不同，停止并保留现场')
            record = orphan
        content = dump_json_bytes(record)
        _immutable(path, content)
        version = {'version': number, 'status': 'candidate', 'candidate_path': relative,
                   'candidate_sha256': hashlib.sha256(content).hexdigest(), 'payload_hash': record['payload_hash']}
        entry['versions'].append(version)
        data['operations'][operation_id] = {'request_hash': request_hash, 'id': identifier, 'version': number}
        atomic_write(_index_path(root), dump_json_bytes(data), baseline)
        return {'status': 'proposed', 'id': identifier, 'version': number, 'candidate_sha256': version['candidate_sha256'],
                'callable': False, 'review_required': list(REVIEW_CHECKS)}


def review(root, identifier, version):
    root = root_path(root)
    index = load_index(root)
    entry = _find(index, identifier)
    item = _version(entry, version)
    record = _read_candidate(root, entry, item)
    return {'id': identifier, 'version': version, 'status': item['status'], 'candidate_sha256': item['candidate_sha256'],
            'method': record['method'], 'screening': inspect_content(record['method']),
            'notice': '仅供当前候选审核，未批准版本不得作为跨案方法调用；无机器风险命中仍须逐项人工审核。'}


def _validate_decision(decision, expected):
    fields = {'schema_version', 'candidate_sha256', 'reviewer', 'reviewed_at', 'instruction_ref', 'checks'}
    if not isinstance(decision, dict) or set(decision) != fields or type(decision['schema_version']) is not int or decision['schema_version'] != 1:
        raise ValueError('MethodReviewInvalid：确认记录字段无效')
    if decision['candidate_sha256'] != expected:
        raise RuntimeError('MethodReviewStale：审核未绑定当前候选哈希')
    for key in ('reviewer', 'reviewed_at', 'instruction_ref'):
        if not isinstance(decision[key], str) or not decision[key].strip() or len(decision[key]) > 200:
            raise ValueError('MethodReviewInvalid：缺少审核人、时点或真实指示引用')
    from datetime import datetime
    try:
        timestamp = datetime.fromisoformat(decision['reviewed_at'].replace('Z', '+00:00'))
    except ValueError as exc:
        raise ValueError('MethodReviewInvalid：审核时点须为带时区的 ISO 时间') from exc
    if timestamp.tzinfo is None:
        raise ValueError('MethodReviewInvalid：审核时点缺少时区')
    if not isinstance(decision['checks'], dict) or set(decision['checks']) != set(REVIEW_CHECKS) or any(v is not True for v in decision['checks'].values()):
        raise ValueError('MethodReviewIncomplete：所有语义隔离项必须由律师逐项确认')
    if has_unredacted_sensitive_text(json.dumps(decision, ensure_ascii=False)):
        raise ValueError('MethodReviewInvalid：疑似凭据')
    # 来源只留无个案信息的短标识；真实指示正文及原案溯源保留在原案件内。
    if any(re.search(PATTERNS[k], json.dumps(decision, ensure_ascii=False), re.I)
           for k in ('case_identifier', 'identity_or_contact', 'specific_entity', 'private_path_or_link')):
        raise ValueError('MethodReviewInvalid：审核记录不能携带可识别个案信息或私有链接')


def _markdown(record, decision):
    payload = record['method']
    title = payload['title'].replace('\n', ' ')
    lines = [f'# {record["id"]}｜{title}',
             f'> 纯方法论｜版本 {record["version"]}｜审核：{decision["reviewer"]}｜{decision["reviewed_at"]}',
             '> 仅为研究步骤和检查框架；不是任何案件的事实、立场或法律效力结论。',
             '## 方法目的', payload['purpose']]
    for key, heading in [('scope', '适用范围'), ('steps', '分析步骤'), ('checklist', '审查清单'), ('boundaries', '适用边界')]:
        items = [f'{i}. {value}' if key == 'steps' else f'- {value}' for i, value in enumerate(payload[key], 1)]
        lines.extend([f'## {heading}', '\n'.join(items)])
    labels = ('无个案事实', '无可识别当事人或个人信息', '无个案立场或结果', '无原法律文书段落', '仅含抽象方法', '适用条件与限制已核对')
    lines.extend(['## 标签', '、'.join(payload['tags']) or '无', '## 审核记录',
                  f'候选哈希：{decision["candidate_sha256"]}\n\n审核指示引用：{decision["instruction_ref"]}\n\n逐项确认：' + '、'.join(labels)])
    return ('\n\n'.join(lines) + '\n').encode('utf-8')


def approve(root, identifier, version, decision, actor):
    root = root_path(root)
    writer_record(actor, 'method-approve')
    with workspace_lock(root):
        index = load_index(root)
        baseline = file_digest(_index_path(root))
        entry = _find(index, identifier)
        item = _version(entry, version)
        record = _read_candidate(root, entry, item)
        _validate_decision(decision, item['candidate_sha256'])
        if item['status'] == 'approved':
            if item.get('decision') != decision:
                raise RuntimeError('MethodApprovalConflict：不能改写既有审核记录')
            _read_approved(root, entry, item)
            return {'status': 'already_approved', 'id': identifier, 'version': version}
        if entry.get('active_version') and entry['active_version'] > version:
            raise RuntimeError('MethodApprovalStale：不能批准旧候选而倒退正式版本')
        content = _markdown(record, decision)
        relative = _approved_relative(identifier, version)
        target = safe_path(root, relative)
        # 不可变 Markdown 先落盘，index 最后发布；失败期间无新可调用版本。
        _immutable(target, content)
        data = copy.deepcopy(index)
        updated_entry = _find(data, identifier)
        updated = _version(updated_entry, version)
        updated.update({'status': 'approved', 'path': relative, 'sha256': hashlib.sha256(content).hexdigest(),
                        'decision': decision, 'approved_writer': writer_record(actor, 'method-approve')})
        updated_entry['active_version'] = version
        atomic_write(_index_path(root), dump_json_bytes(data), baseline)
        return {'status': 'approved', 'id': identifier, 'version': version, 'path': relative, 'callable': True}


def _read_approved(root, entry, item):
    if item.get('status') != 'approved' or not isinstance(item.get('decision'), dict):
        raise ValueError('MethodNotApproved')
    record = _read_candidate(root, entry, item)
    _validate_decision(item['decision'], item['candidate_sha256'])
    expected = _markdown(record, item['decision'])
    relative = _approved_relative(entry['id'], item['version'])
    path = safe_path(root, relative)
    if item.get('path') != relative or not path.is_file() or file_digest(path) != item.get('sha256') or path.read_bytes() != expected:
        raise RuntimeError('MethodFileConflict：正式方法被修改、缺失或与审核内容不一致；停止调用')
    return record, expected.decode('utf-8')


def show(root, identifier):
    root = root_path(root)
    entry = _find(load_index(root), identifier)
    if entry.get('active_version') is None:
        raise ValueError('MethodNotApproved：候选不可调用；使用 review 仅作审核')
    item = _version(entry, entry['active_version'])
    record, body = _read_approved(root, entry, item)
    return {'id': identifier, 'version': item['version'], 'method': record['method'], 'body': body,
            'path': item['path'], 'sha256': item['sha256'], 'review': item['decision'],
            'use_notice': '仅复用方法；本案事实、适用性、法律及案例效力须另行核验。'}


def search(root, query='', limit=10):
    root = root_path(root)
    if not isinstance(query, str) or len(query) > 300 or type(limit) is not int or not 1 <= limit <= 50:
        raise ValueError('MethodQueryInvalid：limit 为 1–50，query 最多 300 字')
    matches = []
    terms = query.casefold().split()
    for entry in load_index(root)['methods']:
        if entry.get('active_version') is None:
            continue
        item = _version(entry, entry['active_version'])
        record, _ = _read_approved(root, entry, item)
        method = record['method']
        text = json.dumps(method, ensure_ascii=False).casefold()
        if all(term in text for term in terms):
            matches.append({'id': entry['id'], 'version': item['version'], 'title': method['title'],
                            'purpose': method['purpose'], 'scope': method['scope'], 'tags': method['tags'],
                            'path': item['path'], 'sha256': item['sha256']})
    return {'methods': matches[:limit], 'total': len(matches), 'truncated': len(matches) > limit,
            'approved_only': True, 'notice': '无结果时正常继续本案研究，不自动加载旧经验或其他案件。'}


def legacy_preview(root):
    """只读审查旧库，不返回原案名称、正文或外部依据，不创建新方法。"""
    root = root_path(root)
    index_path = safe_path(root, '_practice/_index.json')
    if not index_path.exists():
        return {'dry_run': True, 'write_performed': False, 'notes': [], 'notice': '旧库不存在；没有迁移'}
    from practice import load_index as load_legacy_index, show_note
    index = load_legacy_index(root)
    results = []
    for entry in index['notes']:
        identifier = entry.get('id') if isinstance(entry, dict) else None
        if not isinstance(identifier, str) or not re.fullmatch(r'PN-[0-9]{6,}', identifier):
            raise ValueError('LegacyIndexInvalid：旧经验编号无效')
        path = safe_path(root, f'_practice/notes/{identifier}.md')
        # 先验证每条关联依据路径；show_note 只在围栏内读取。
        if not path.is_file():
            results.append({'legacy_id': identifier, 'status': 'unreadable', 'reason_code': 'missing_note'})
            continue
        from matter_io import _yaml_module
        text = path.read_text(encoding='utf-8')
        if not text.startswith('---\n') or '\n---\n' not in text[4:]:
            raise ValueError('LegacyNoteInvalid')
        metadata = _yaml_module().safe_load(text[4:].split('\n---\n', 1)[0])
        if not isinstance(metadata, dict) or not isinstance(metadata.get('authorities', []), list):
            raise ValueError('LegacyNoteInvalid')
        for authority_id in metadata.get('authorities', []):
            if not isinstance(authority_id, str) or not re.fullmatch(r'AUTH-[0-9]{6,}', authority_id):
                raise ValueError('LegacyAuthorityInvalid')
            safe_path(root, f'_practice/authorities/{authority_id}.yaml')
        shown = show_note(root, identifier)
        flags = inspect_content({'text': shown['body']})['flags']
        results.append({'legacy_id': identifier, 'sha256': file_digest(path), 'status': 'manual_abstraction_required',
                        'origin_metadata_present': bool(shown['metadata'].get('origin')), 'authority_count': len(shown['authorities']),
                        'body_screening_flags': flags, 'automatic_migration_allowed': False})
    return {'dry_run': True, 'write_performed': False, 'notes': results,
            'notice': '仅为原工作区审核预览，不作为其他案件上下文。另写纯方法候选后按 propose → review → approve 审核；不自动复制旧库。'}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    actions = parser.add_subparsers(dest='action', required=True)
    for name in ('list', 'search', 'show', 'propose', 'review', 'approve', 'legacy-preview'):
        part = actions.add_parser(name)
        part.add_argument('--root', required=True)
        if name in ('list', 'search'):
            part.add_argument('--query', default='')
            part.add_argument('--limit', type=int, default=10)
        if name in ('show', 'review', 'approve'):
            part.add_argument('--id', required=True)
        if name in ('review', 'approve'):
            part.add_argument('--version', type=int, required=True)
        if name == 'propose':
            part.add_argument('--input', required=True)
            part.add_argument('--operation-id', required=True)
            part.add_argument('--id', help='为既有方法提出下一版本；省略则创建稳定 METHOD ID')
        if name in ('propose', 'approve'):
            part.add_argument('--actor', required=True, choices=['codex', 'dsh', 'myagents', 'workbuddy'])
        if name == 'approve':
            part.add_argument('--review', required=True, help='绑定候选 hash 的逐项律师审核 JSON')
    args = parser.parse_args(argv)
    try:
        root = Path(args.root).expanduser()
        if args.action in ('list', 'search'):
            result = search(root, args.query, args.limit)
        elif args.action == 'show':
            result = show(root, args.id)
        elif args.action == 'propose':
            result = propose(root, json.loads(Path(args.input).read_text(encoding='utf-8')), args.operation_id, args.actor, args.id)
        elif args.action == 'review':
            result = review(root, args.id, args.version)
        elif args.action == 'approve':
            result = approve(root, args.id, args.version, json.loads(Path(args.review).read_text(encoding='utf-8')), args.actor)
        else:
            result = legacy_preview(root)
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return 0
    except (MatterError, OSError, ValueError, TypeError, RuntimeError, KeyError, AttributeError) as exc:
        print(json.dumps({'error': str(exc)}, ensure_ascii=False))
        return 2


if __name__ == '__main__':
    raise SystemExit(main())
