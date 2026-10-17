#!/usr/bin/env python3
"""Fact 5.1：逐来源核对、保守读取、受控入账。影像观察由受信调用者提供。"""
from __future__ import annotations
import argparse
import copy
import hashlib
import json
import re
import subprocess
from pathlib import Path
from urllib.parse import quote as urlquote

from matter_io import now_timestamp, record_sequence, recorded_sequence
from memory_contract import digest, find_issue, load_case, safe_path
from memory_transaction import submit
from workspace_io import atomic_write, dump_json_bytes, file_digest, workspace_lock, writer_record

KINDS = ('material_record', 'party_statement', 'user_statement')
DISPUTES = ('not_assessed', 'uncontested_in_current_record', 'disputed', 'conflicting_sources')
DOCUMENTS = ('native_pdf', 'scanned_pdf', 'mixed_pdf', 'image', 'text', 'derived_excerpt', 'user_statement')
METHODS = ('native_text', 'ocr', 'manual', 'user_input')
ACTORS = ('codex', 'dsh', 'workbuddy', 'myagents')


def identifier(fact):
    return fact.get('fact_id') or fact.get('id')


def find_fact(state, ref):
    items = [x for x in state.get('facts', []) if isinstance(x, dict) and identifier(x) == ref]
    if len(items) != 1:
        raise ValueError('Fact 必须存在且唯一')
    return items[0]


def effective_source(source, root=None):
    """零写入，不把旧 verification 推定为来源核对；失效时保留历史检查。"""
    if not isinstance(source, dict):
        return {'status': 'pending', 'limitations': ['旧来源未结构化，本次未回查原件']}
    raw_check = source.get('source_check')
    check = copy.deepcopy(raw_check) if isinstance(raw_check, dict) else {'status': 'pending', 'limitations': ['legacy_unknown：本次尚未核对原件']}
    if check.get('status') not in ('checked', 'pending', 'blocked'):
        check = {'status': 'pending', 'limitations': ['legacy_unknown：旧状态未解释']}
    if check.get('status') == 'checked' and (source.get('origin_role') != 'original'
            or source.get('document_type') in ('user_statement', 'derived_excerpt')
            or ((source.get('document_type') in ('scanned_pdf','image') or source.get('extraction_method')=='ocr') and check.get('checked_against')!='page_image')
            or not source.get('sha256') or not check.get('checked_at') or not check.get('checker')
            or check.get('checked_against') not in ('text_layer', 'original_text', 'page_image')):
        check = {'status': 'pending', 'limitations': ['核对记录不完整或来源类型不支持，须回查原件']}
    if root is not None and source.get('relative_path'):
        try:
            path = safe_path(root, source['relative_path'])
            changed = not path.is_file() or (source.get('sha256') and file_digest(path) != source['sha256'])
        except (ValueError, OSError):
            changed = True
        if changed:
            limitations = list(check.get('limitations', []))
            warning = '原件已变更、缺失或路径不安全，须重新核对'
            if warning not in limitations: limitations.append(warning)
            check.update(status='blocked' if check.get('status')=='blocked' else 'pending', invalidated=True, limitations=limitations)
    return check


def source_label(source, root=None):
    if not isinstance(source, dict):
        return str(source) + '（旧来源，尚待核对）'
    if source.get('document_type') == 'user_statement':
        return '用户陈述线索（无文书原件）'
    path = source.get('relative_path') or source.get('external_ref') or source.get('file') or '出处待补'
    loc = source.get('locator') or {}
    if isinstance(loc,dict):
        position = (f"第{loc['page']}页" if loc.get('page') else '')
        position += str(loc.get('region') or '')
        if loc.get('paragraph'): position += f"第{loc['paragraph']}段"
        if loc.get('line'): position += f"第{loc['line']}行"
    else: position = str(loc)
    check = effective_source(source, root)
    if check.get('status') == 'checked':
        status = '扫描件，已比对原始影像' if check.get('checked_against') == 'page_image' else '原文已核对'
    else:
        status = '仅 OCR，尚待原图核对' if source.get('extraction_method') == 'ocr' else '来源尚待核对'
        if check.get('status') == 'blocked':
            status = '核对受阻'
    limitations = '；'.join(check.get('limitations', []))
    link = f'[{Path(path).name}]({urlquote(path, safe="/")})' if source.get('relative_path') else path
    return f'{link}{position}（{status}{"；" + limitations if limitations else ""}）'


def semantic_sources(value):
    """时间/执行人不是材料语义；风险、对象、方式、原件hash均保留。"""
    if isinstance(value, list):
        return [semantic_sources(v) for v in value]
    if isinstance(value, dict):
        return {k: semantic_sources(v) for k, v in value.items() if k not in ('checked_at', 'checker', 'history', 'observed_at')}
    return value


def _run(arguments):
    try:
        p = subprocess.run(arguments, capture_output=True, timeout=40, check=False)
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise ValueError('原件读取工具不可用或超时') from exc
    if p.returncode:
        raise ValueError('原件解析失败或页码不存在')
    return p.stdout


def _page(source):
    loc = source.get('locator')
    if not isinstance(loc, dict) or not loc or not any(loc.get(k) for k in ('page', 'region', 'paragraph', 'line')):
        raise ValueError('每个来源须有具体 locator')
    page = loc.get('page')
    if page is not None and (type(page) is not int or page < 1):
        raise ValueError('page 必须为正整数')
    return page


def _validate_source(root, source):
    if not isinstance(source, dict) or 'source_check' in source or 'history' in source:
        raise ValueError('source_check/history 只能由核对内核产生')
    fields = source.get('high_impact_fields', [])
    if not isinstance(fields, list) or any(not isinstance(v, str) or not v.strip() for v in fields):
        raise ValueError('high_impact_fields 须为非空字段名数组')
    if source.get('document_type') not in DOCUMENTS or source.get('extraction_method') not in METHODS:
        raise ValueError('来源类型或提取方式无效')
    if source['document_type'] == 'user_statement':
        if not source.get('statement_ref') or source.get('relative_path'):
            raise ValueError('用户陈述须有输入引用，不能伪造原件')
        return None
    if not source.get('relative_path') and isinstance(source.get('external_ref'), str) and source['external_ref'].strip():
        return None
    page = _page(source)
    path = safe_path(root, source.get('relative_path'))
    for parent in path.parents:
        if parent == root: break
        if (parent/'matter.yaml').is_file(): raise ValueError('来源属于另一个Matter，拒绝跨案读取')
    if source['document_type'].endswith('pdf') and page is None:
        raise ValueError('PDF 来源必须有页码')
    if source.get('sha256') and not re.fullmatch('[a-f0-9]{64}', source['sha256']):
        raise ValueError('SHA256 格式无效')
    if path.is_file() and source.get('sha256') and file_digest(path) != source['sha256']:
        raise ValueError('原件 SHA256 不匹配')
    if not isinstance(source.get('quote'), str) or not source['quote'].strip():
        raise ValueError('须提供实际核对的原文 quote')
    if source.get('origin_role') not in ('original', 'derived_excerpt'):
        raise ValueError('必须声明 original/derived_excerpt，不把摘录视为原件')
    return path


def check_source(root, source, actor, image_observation=None):
    path = _validate_source(root, source)
    if image_observation is not None and not isinstance(image_observation, dict):
        raise ValueError('影像观察必须为JSON对象')
    result = copy.deepcopy(source)
    check = {'status': 'pending', 'limitations': [], 'checker': actor, 'checked_at': now_timestamp()}
    result['source_check'] = check
    if path is None:
        check['limitations'] = ['用户陈述线索，无文书原件' if source['document_type']=='user_statement' else '仅有外部原件引用，本次无法直接访问']
        return result
    if not path.is_file():
        check.update(status='blocked', limitations=['原件文件不可得，须补充材料'])
        return result
    if not result.get('sha256'):
        result['sha256'] = file_digest(path)
        source = {**source, 'sha256': result['sha256']}
    if source['document_type'] == 'derived_excerpt' or source['origin_role'] != 'original':
        check['limitations'] = ['仅摘录，未核对其指向的原件']
        return result
    if image_observation is not None:
        receipt = image_observation.get('receipt')
        if not isinstance(receipt, str) or not re.fullmatch('[a-f0-9]{64}', receipt):
            raise ValueError('影像凭据无效')
        record = json.loads(safe_path(root, f'_memory/source-images/{receipt}.json').read_text())
        image_path = safe_path(root, record['image_path'])
        if (record['matter_id'] != load_case(root)[1]['matter']['id'] or record['source_hash'] != file_digest(path)
                or record['source_key'] != digest(source) or file_digest(image_path) != record['image_hash']):
            raise ValueError('原件、影像或定位已变化，拒绝旧影像凭据')
        observation = image_observation.get('observation')
        if not isinstance(observation, str) or not observation.strip() or image_observation.get('quote') != source['quote']:
            raise ValueError('须实际查看影像，记录观察内容及逐字核对的 quote')
        if image_observation.get('legible') is not True or image_observation.get('ambiguities'):
            check.update(status='blocked', limitations=image_observation.get('ambiguities') or ['影像关键内容不可辨认'])
            return result
        fields = image_observation.get('field_checks')
        if not isinstance(fields, dict) or not all(isinstance(v, str) and v.strip() for v in fields.values()):
            raise ValueError('field_checks 必须记录高影响字段的复核过程')
        for field in source.get('high_impact_fields', []):
            if field not in fields:
                raise ValueError('缺少高影响字段针对性复核：' + field)
        check.update(status='checked', checked_against='page_image', receipt=receipt,
                     observation=observation, field_checks=fields, image_hash=record['image_hash'])
        return result
    if source['extraction_method'] != 'native_text' or source['document_type'] in ('scanned_pdf', 'image'):
        check['limitations'] = ['仅 OCR，尚未比对页面影像']
        return result
    if source['document_type'] in ('native_pdf', 'mixed_pdf'):
        page = str(_page(source))
        # 带影像的页/区域不靠文字层认定完整性；交给实际影像核对。
        images = _run(['pdfimages', '-f', page, '-l', page, '-list', str(path)]).decode('utf-8', 'replace')
        if len(images.strip().splitlines()) > 2:
            check['limitations'] = ['本页含影像区域，须比对页面影像']
            return result
        text = _run(['pdftotext', '-f', page, '-l', page, '-layout', str(path), '-']).decode('utf-8')
        against = 'text_layer'
    elif source['document_type'] == 'text' and path.suffix.lower() in ('.txt', '.md'):
        text = path.read_text(encoding='utf-8')
        loc = source['locator']
        if 'line' in loc:
            line = loc['line']
            if type(line) is not int or not 1 <= line <= len(text.splitlines()):
                raise ValueError('行号不存在')
            text = text.splitlines()[line - 1]
        elif 'paragraph' in loc:
            para = loc['paragraph']
            chunks = re.split(r'\n\s*\n', text)
            if type(para) is not int or not 1 <= para <= len(chunks):
                raise ValueError('段落不存在')
            text = chunks[para - 1]
        else:
            raise ValueError('文本须按行或段落定位')
        against = 'original_text'
    else:
        check['limitations'] = ['当前原件类型须影像核对']
        return result
    if source['quote'] not in text:
        check.update(status='blocked', limitations=['指定位置原文与 quote 不一致'])
    else:
        check.update(status='checked', checked_against=against,
                     field_checks={field: '已逐字匹配原件定位上下文：' + source['quote']
                                   for field in source.get('high_impact_fields', [])})
    if file_digest(path) != source['sha256']:
        raise ValueError('读取期间原件变化')
    return result


def prepare_image(case_dir, source):
    root, matter, _ = load_case(case_dir)
    path = _validate_source(root, source)
    if path is None or not path.is_file() or not source.get('sha256') or source.get('origin_role') != 'original' or source['document_type'] not in ('native_pdf', 'mixed_pdf', 'scanned_pdf', 'image'):
        raise ValueError('仅可为原始 PDF/图像准备影像')
    key = digest(source)
    with workspace_lock(root):
        target = safe_path(root, f'_memory/source-images/{key}.png')
        target.parent.mkdir(parents=True, exist_ok=True)
        if source['document_type'] == 'image':
            if path.suffix.lower() != '.png':
                raise ValueError('当前仅支持 PNG 原图，其他格式请用原 PDF')
            atomic_write(target, path.read_bytes())
        else:
            page = str(_page(source))
            _run(['pdftoppm', '-f', page, '-l', page, '-r', '120', '-singlefile', '-png', str(path), str(target.with_suffix(''))])
        if file_digest(path) != source['sha256']:
            raise ValueError('渲染期间原件变化')
        record = {'matter_id': matter['matter']['id'], 'source_key': key, 'source_hash': source['sha256'],
                  'image_path': str(target.relative_to(root)), 'image_hash': file_digest(target)}
        atomic_write(safe_path(root, f'_memory/source-images/{key}.json'), dump_json_bytes(record))
    return {'receipt': key, 'image_path': str(target), 'instruction': '实际查看此图，再提交 observation、quote、legible、ambiguities、field_checks；本操作尚未核对内容'}


def sync_source_tasks(data, fact):
    """同一来源核查对应唯一TASK；检查完成保留条目及历史，不另建正文清单。"""
    from matter_io import next_pending_item_id
    items=data.setdefault('pending_items',[])
    for index,source in enumerate(fact.get('sources', [])):
        if not isinstance(source,dict) or fact.get('importance')=='low': continue
        status=source.get('source_check',{}).get('status','pending')
        key=f"{identifier(fact)}:source:{index}"
        task=next((t for t in items if t.get('source_task_key')==key),None)
        if task:
            if status=='checked' and task.get('status')=='open':
                task.setdefault('history',[]).append({'previous_status':'open','reason':'原件记载核对已完成，未裁断实体事实'})
                task['status']='completed'
                task['completion_basis']='source_check'
            elif status!='checked' and task.get('status')=='completed' and task.get('completion_basis')=='source_check':
                task.setdefault('history',[]).append({'previous_status':'completed','reason':'来源失效，需重新核对'})
                task['status']='open'
            continue
        if status=='checked': continue
        ref=next(iter(fact.get('issue_refs',[])), '')
        tid=next_pending_item_id(items,recorded_sequence(data,'pending_item'))
        task={'item_id':tid,'title':f"核对{identifier(fact)}第{index+1}项来源："+str(source.get('relative_path') or source.get('external_ref') or source.get('statement_ref') or '出处'),
              'issue_ref':ref,'status':'open','priority':'high' if source.get('high_impact_fields') else 'medium',
              'current_stage':True,'source_task_key':key,'fact_ref':identifier(fact),'origin':'fact-source-check',
              'note':'仅核对来源记载；真实性、争议与律师采纳分别处理'}
        items.append(task);record_sequence(data,'pending_item',tid)


def _notify(data, refs):
    for issue in data.get('issues', []):
        if issue.get('issue_id') in refs:
            review = issue.setdefault('source_review', {})
            review['generation'] = review.get('generation', 0) + 1
            review['required'] = True
            issue['source_review']['reason'] = '关联 Fact 来源或表达已变化；请评估，已确认立场和策略保持原文'


def _commit(root, matter, state, data, actor, expected, *, fail_after=None):
    outputs = {}
    if data.get('memory', {}).get('enabled'):
        from memory_render import OVERVIEW, overview_document
        overview, overview_hash = overview_document(root, data, matter)
        outputs[OVERVIEW] = overview.encode('utf-8')
        data['memory']['overview_block_hash'] = overview_hash
    data['last_writer'] = writer_record(actor, 'fact-source')
    outputs['_case_state.json'] = dump_json_bytes(data)
    # 只重验本次新增/改变的已核来源，旧来源的独立失效不能阻断逐项登记失效。
    previous = {(identifier(f), index): s for f in state.get('facts', [])
                for index,s in enumerate(f.get('sources', []) if isinstance(f.get('sources'),list) else [])}
    for fact in data.get('facts', []):
        for index, source in enumerate(fact.get('sources', []) if isinstance(fact.get('sources'), list) else []):
            if source == previous.get((identifier(fact), index)): continue
            if isinstance(source, dict) and isinstance(source.get('source_check'),dict) and source['source_check'].get('status') == 'checked':
                if effective_source(source, root).get('status') != 'checked':
                    raise ValueError('提交前原件变化，请先 recheck')
    return submit(root, outputs, {rel: expected[rel] for rel in outputs},
                  {'matter_id': matter['matter']['id'], 'operation': 'fact-source'}, fail_after=fail_after)


def _baseline(root):
    return {rel: file_digest(safe_path(root, rel)) for rel in ('_case_state.json', '00-律师工作底稿.md')}


def register(case_dir, payload, actor, *, fail_after=None):
    if not isinstance(payload, dict): raise ValueError('Fact输入必须为JSON对象')
    if actor not in ACTORS: raise ValueError('actor无效')
    root, _, _ = load_case(case_dir)
    with workspace_lock(root):
        expected = _baseline(root)
        root, matter, state = load_case(root)
        if payload.get('matter_id') != matter['matter']['id']:
            raise ValueError('Matter 身份不符')
        allowed = {'matter_id','entry_id','text','kind','source_party','sources','issue_refs','dispute_status','conflicts_with','supersedes','date','importance'}
        if set(payload) - allowed:
            raise ValueError('不支持的 Fact 字段；核对与律师确认不可由输入声明')
        if payload.get('importance', 'normal') not in ('low','normal','high'): raise ValueError('importance 无效')
        if payload.get('kind') not in KINDS or not isinstance(payload.get('text'), str) or not payload['text'].strip():
            raise ValueError('仅登记有出处的事实性信息；推论与法律判断请进入 ISS')
        if '<!-- cb:' in payload['text'] or not isinstance(payload.get('source_party'), str) or not payload['source_party'].strip():
            raise ValueError('须记录记载者/陈述者，且正文不能含受管锚点')
        if not isinstance(payload.get('entry_id'), str) or not re.fullmatch('[A-Za-z0-9_-]{1,80}', payload['entry_id']):
            raise ValueError('须提供稳定 entry_id 以保证批量/重试幂等')
        for f in state.get('facts', []):
            if f.get('entry_id') == payload['entry_id']:
                if f.get('entry_hash') != digest(payload):
                    raise ValueError('entry_id 冲突，修正请新增并 supersedes')
                return {'status': 'unchanged', 'fact_id': identifier(f)}
        refs = payload.get('issue_refs', [])
        if not isinstance(refs, list) or len(set(refs)) != len(refs):
            raise ValueError('issue_refs 必须为去重数组')
        for ref in refs: find_issue(state, ref)
        for key in ('supersedes', 'conflicts_with'):
            if not isinstance(payload.get(key, []), list): raise ValueError(key + ' 须为数组')
            for ref in payload.get(key, []): find_fact(state, ref)
        dispute = payload.get('dispute_status', 'not_assessed')
        if dispute not in DISPUTES: raise ValueError('dispute_status 无效')
        sources = payload.get('sources')
        if not isinstance(sources, list) or not sources: raise ValueError('每条 Fact 必须有出处')
        if any(not isinstance(s, dict) for s in sources): raise ValueError('新来源必须为结构化对象')
        if payload['kind'] != 'user_statement' and any(s.get('document_type')=='user_statement' for s in sources):
            raise ValueError('用户陈述来源必须登记为 user_statement 线索')
        if payload['kind'] == 'user_statement' and any(s.get('document_type') != 'user_statement' for s in sources):
            raise ValueError('用户口头陈述不能冒充书面原件')
        checked = [check_source(root, s, actor) for s in sources]
        data = copy.deepcopy(state)
        used = {identifier(f) for f in data.get('facts', [])}
        seq = max([recorded_sequence(data, 'fact')] + [int(m.group(1)) for x in used if isinstance(x,str) and (m:=re.fullmatch('FACT-([0-9]+)',x))] + [0]) + 1
        ref = f'FACT-{seq:04d}'
        fact = {k: copy.deepcopy(v) for k,v in payload.items() if k != 'matter_id'}
        fact.update(fact_id=ref, sources=checked, dispute_status=dispute, entry_hash=digest(payload), history=[])
        if 'date' in fact:
            from memory_timeline import validate_events
            validate_events([{'date': fact['date'], 'text': fact['text'], 'kind': 'party_statement' if fact['kind']=='user_statement' else fact['kind'], 'source_indices':[0]}], checked, data)
        data.setdefault('facts', []).append(fact)
        record_sequence(data, 'fact', ref)
        sync_source_tasks(data, fact)
        for ir in refs:
            issue = find_issue(data, ir)
            issue.setdefault('fact_refs', []).append(ref)
        _notify(data, refs)
        tx = _commit(root, matter, state, data, actor, expected, fail_after=fail_after)
        return {'status': 'registered', 'fact_id': ref, 'source_checks': [x['source_check'] for x in checked], 'transaction_id': tx}


def recheck(case_dir, fact_id, actor, source_index=None, image_observation=None, *, fail_after=None):
    root, _, _ = load_case(case_dir)
    with workspace_lock(root):
        expected = _baseline(root)
        root, matter, state = load_case(root)
        data = copy.deepcopy(state)
        fact = find_fact(data, fact_id)
        sources = fact.get('sources')
        if not isinstance(sources, list): raise ValueError('旧来源须显式补充结构化指针，原值保留')
        indices = list(range(len(sources))) if source_index is None else [source_index]
        if any(type(i) is not int or i < 0 or i >= len(sources) for i in indices): raise ValueError('来源索引越界')
        changed = False
        for i in indices:
            old = sources[i]
            if not isinstance(old, dict): raise ValueError('旧非结构化来源不能自动升级')
            source = {k: v for k, v in old.items() if k not in ('source_check', 'history')}
            if effective_source(old, root).get('invalidated'):
                fresh = copy.deepcopy(old)
                fresh['source_check'] = effective_source(old, root)
            else:
                fresh = check_source(root, source, actor, image_observation)
            if semantic_sources(fresh) == semantic_sources(old): continue
            previous = {k:v for k,v in old.items() if k!='history'}
            fresh['history'] = old.get('history', []) + [{'previous': previous, 'at': now_timestamp(), 'by': actor}]
            sources[i] = fresh
            changed = True
        if not changed: return {'status': 'unchanged', 'fact_id': fact_id}
        refs = set(fact.get('issue_refs', [])) | {x['issue_id'] for x in data.get('issues', []) if fact_id in x.get('fact_refs', [])}
        _notify(data, refs)
        sync_source_tasks(data, fact)
        tx = _commit(root, matter, state, data, actor, expected, fail_after=fail_after)
        return {'status': 'updated', 'fact_id': fact_id, 'transaction_id': tx}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', choices=('register','batch','prepare-image','recheck','inspect'))
    parser.add_argument('--case-dir', required=True)
    parser.add_argument('--actor', choices=ACTORS, default='codex')
    parser.add_argument('--input')
    parser.add_argument('--fact-id')
    parser.add_argument('--source-index', type=int)
    args = parser.parse_args(argv)
    try:
        payload = json.loads(Path(args.input).read_text(encoding='utf-8')) if args.input else None
        if args.command == 'register': result = register(Path(args.case_dir), payload, args.actor)
        elif args.command == 'prepare-image': result = prepare_image(Path(args.case_dir), payload)
        elif args.command == 'recheck': result = recheck(Path(args.case_dir), args.fact_id, args.actor, args.source_index, payload)
        elif args.command == 'inspect':
            root, _, state = load_case(Path(args.case_dir))
            f = find_fact(state, args.fact_id)
            result = {'fact': f, 'effective_sources': [effective_source(s,root) for s in f.get('sources',[])]}
        else:
            if not isinstance(payload, list): raise ValueError('批处理输入须为数组')
            result = {'results': []}
            for index, item in enumerate(payload):
                try: row = register(Path(args.case_dir), item, args.actor)
                except (ValueError, RuntimeError, OSError, TypeError, KeyError) as exc: row = {'status': 'error', 'error': str(exc)}
                result['results'].append({'index': index, **row})
            result['status'] = 'partial_failure' if any(r['status']=='error' for r in result['results']) else 'complete'
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return 2 if result.get('status') == 'partial_failure' else 0
    except (ValueError, RuntimeError, OSError, TypeError, KeyError) as exc:
        print(json.dumps({'status': 'error', 'error': str(exc)}, ensure_ascii=False)); return 2

if __name__ == '__main__': raise SystemExit(main())
