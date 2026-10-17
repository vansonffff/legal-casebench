"""有来源绑定的编辑式底稿投影；不替代Fact、ISS和统一任务。"""
from __future__ import annotations
import hashlib
import json
from memory_contract import safe_path
from workspace_io import file_digest

HEADINGS = ['# 一、案件概况', '# 二、当前进度与思路', '# 三、争议焦点', '# 四、诉讼策略']


def state_stamp(state):
    keys = ('facts', 'issues', 'proceedings', 'authority_refs', 'research_artifacts', 'analysis_artifacts')
    value = {key: state.get(key) for key in keys}
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True).encode()).hexdigest()


def prepare(root, state, input_path):
    payload = json.loads(safe_path(root, input_path).read_text(encoding='utf-8'))
    rel = payload['body_path']
    body_path = safe_path(root, rel)
    body = body_path.read_text(encoding='utf-8').strip()
    positions = [body.find(h) for h in HEADINGS]
    if any(body.count(h) != 1 for h in HEADINGS) or positions != sorted(positions):
        raise ValueError('编辑稿须依序包含第一至第四部分且各一次')
    if '# 五、' in body or '<!-- cb:' in body:
        raise ValueError('编辑稿不含第五部分或受管区标记；第五部分从统一任务生成')
    section = body[positions[2]:positions[3]]
    issues = section.split('### （3）法律适用')[1:]
    if not issues or any('法律依据' not in x.split('### （4）')[0] or '类案检索结果' not in x.split('### （4）')[0] for x in issues):
        raise ValueError('每项法律适用须包含法律依据和类案检索结果')
    paths = payload.get('source_paths')
    if not isinstance(paths, list) or not paths:
        raise ValueError('须列出实际使用的来源文件')
    hashes = {}
    for path in paths:
        p = safe_path(root, path)
        if path in ('_case_state.json', '00-律师工作底稿.md') or not p.is_file():
            raise ValueError('来源须为现存材料/问题/报告，不能循环依赖底稿或State文件')
        hashes[path] = file_digest(p)
    result = dict(state.get('workpaper', {}))
    if 'current_task_refs' in payload:
        refs = payload['current_task_refs']
        known = {t.get('item_id') or t.get('id') for t in state.get('pending_items', [])}
        if not isinstance(refs, list) or any(x not in known for x in refs):
            raise ValueError('编辑稿只能选择既有任务')
        result['current_task_refs'] = refs
    result['editorial'] = {'body_path': rel, 'sha256': file_digest(body_path), 'source_hashes': hashes,
                           'state_hash': state_stamp(state), 'template': 'workpaper-5.1-20261017'}
    return result


def render_editorial(root, state, documents=None):
    from memory_render import action_list, is_done, sha
    spec = state['workpaper']['editorial']
    path = safe_path(root, spec['body_path'])
    if file_digest(path) != spec['sha256']:
        raise RuntimeError('MemoryConflict：编辑正文已变化，须回读差异并重新显式应用prepared')
    stale = state_stamp(state) != spec['state_hash']
    for rel, expected in spec['source_hashes'].items():
        digest = sha(documents[rel]) if documents and rel in documents else file_digest(safe_path(root, rel))
        stale = stale or digest != expected
    body = path.read_text(encoding='utf-8').strip()
    if spec.get('template') == 'workpaper-5.2-collaboration':
        from workpaper_collab import render_tasks
        if stale:
            body = '> **需重新编排**：详细研究或关联来源已有变化，底稿当前口径尚待合并该增量。\n\n' + body
        return render_tasks(body, state)
    if stale:
        body = '> **需重新编排**：事实、争点或关联来源已有变化；以下编辑摘要尚未合并该增量，须回源更新。\n\n' + body
    filtered = dict(state)
    filtered['issues'] = []
    selected = set(state.get('workpaper', {}).get('current_task_refs', []))
    filtered['pending_items'] = [t for t in state.get('pending_items', []) if not is_done(t) and (
        (t.get('item_id') or t.get('id')) in selected or t.get('current_stage') is True or
        t.get('priority') in ('urgent', 'high', 'P0', 'P1') or t.get('due'))]
    labelled = []
    for item in filtered['pending_items']:
        value = dict(item)
        title_key = 'title' if value.get('title') else 'item'
        value[title_key] = (value.get('item_id') or value.get('id') or '编号待核') + '｜' + str(value.get(title_key) or '')
        labelled.append(value)
    filtered['pending_items'] = labelled
    actions = action_list(filtered).split('\n', 1)[-1]
    return body + '\n\n# 五、庭审待准备事项\n\n' + actions
