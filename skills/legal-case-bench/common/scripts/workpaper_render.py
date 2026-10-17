"""五部分办案底稿；ISS 正文为分析权威，Fact/Task 来自 State，纯渲染零写入。"""
from __future__ import annotations
from fact_source import effective_source, identifier, source_label
from memory_contract import safe_path
from memory_timeline import date_label, event_rows, proceeding_rows, table

DISPUTES = {'not_assessed': '争议状态未评估', 'uncontested_in_current_record': '当前材料未发现争议',
            'disputed': '存在争议', 'conflicting_sources': '来源记载冲突'}
KINDS = {'material_record': '材料记载', 'party_statement': '当事人主张', 'user_statement': '用户陈述线索',
         'model_inference': '历史模型推断（不作材料事实）'}


def fact_line(fact, root, brief=False):
    sources = fact.get('sources', fact.get('source', []))
    if not isinstance(sources, list): sources = [sources]
    labels = '；'.join(source_label(s, root) for s in sources) or '出处待补，本次未核对'
    text = fact.get('text') or fact.get('statement') or fact.get('content') or '旧记录正文待核'
    if brief:
        from memory_render import excerpt
        text = excerpt(text, 160)
    return (f"{identifier(fact) or '旧编号待核'}｜{KINDS.get(fact.get('kind'), fact.get('kind') or '性质待核')}"
            f"（{fact.get('source_party') or '记载者待核'}）：{text}"
            f"〔{DISPUTES.get(fact.get('dispute_status', 'not_assessed'), '争议状态待核')}〕；来源：{labels}")


def body_for(root, issue, key):
    from memory_render import section_text, issue_path
    path = safe_path(root, issue_path(issue['issue_id']))
    if path.is_file():
        return section_text(path.read_text(encoding='utf-8'), key)
    if key == 'position':
        position = issue.get('current_position') or {}
        return position.get('summary', '') if isinstance(position, dict) else str(position)
    return ''


def approval(issue, key):
    level = issue.get('memory', {}).get('confirmations', {}).get(key, {}).get('level')
    if key == 'position' and not level:
        pos = issue.get('current_position') or {}
        if isinstance(pos, dict) and (pos.get('confirmed_by') or pos.get('approval') == 'lawyer_confirmed'):
            level = 'lawyer_confirmed'
    return '律师已确认' if level == 'lawyer_confirmed' else 'AI 候选／待核条件'


def _timeline(root, state):
    from memory_render import cell
    rows, _ = proceeding_rows(state)
    dated = list(rows)
    undated = []
    for fact in state.get('facts', []):
        if fact.get('kind') == 'model_inference' or fact.get('importance') == 'low': continue
        value = fact.get('date')
        event_text, sources_text = fact_line(fact, root, brief=True).split('；来源：', 1)
        row = f'| {date_label(value)} | {cell(event_text)} | {cell(sources_text)} |'
        (dated if value else undated).append((value, row))
    # 保留旧5.0已登记事件，按其来源原有风险展示，不把摘录升为原件。
    referenced = {identifier(f) for f in state.get('facts', []) if f.get('date')}
    legacy = []
    for issue in state.get('issues', []):
        meta = issue.get('memory', {})
        for event in meta.get('timeline_events', []):
            if set(event.get('fact_refs', [])) & referenced: continue
            legacy.append(event)
        if legacy:
            for value, row in event_rows(legacy, meta.get('source_refs', {}).get('facts', [])):
                (dated if value else undated).append((value, row))
        legacy = []
    parts = []
    if dated: parts.append(table([r for _,r in sorted(dated, key=lambda p:p[0])]))
    else: parts.append('尚无已登记明确日期的关键事件。')
    if undated: parts.extend(['**时间待核**', table([r for _,r in undated])])
    return '\n\n'.join(parts)


def _strategy_parts(text):
    """作者可在 strategy 正文显式分段；不从结论猜备位条件。"""
    import re
    sections = {'main': [], 'risk': [], 'fallback': []}
    current = 'main'
    titles = {'主要突破方向': 'main', '需要防范的问题': 'risk', '备位考虑': 'fallback'}
    for line in text.splitlines():
        title = line.strip().lstrip('#').strip().rstrip('：:')
        if title in titles: current = titles[title]
        else: sections[current].append(line)
    return {k:'\n'.join(v).strip() for k,v in sections.items()}


def render(root, state, matter, documents=None):
    editorial = state.get('workpaper', {}).get('editorial')
    if editorial:
        from workpaper_editorial import render_editorial
        return render_editorial(root, state, documents)
    from memory_render import section_text, issue_path
    def read(issue, key):
        relative = issue_path(issue["issue_id"])
        if documents and relative in documents:
            value = section_text(documents[relative], key)
        else:
            value = body_for(root, issue, key)
        return "" if value == "尚未研究／待核实" else value
    from memory_render import issue_path, issue_short, compose, is_done, PRIORITY_LABELS, action_list
    name = matter['matter']['name']
    from memory_render import ROLE_LABELS, STAGE_LABELS
    role = matter.get('engagement', {}).get('role') or 'unknown'
    role = ROLE_LABELS.get(role, role)
    issues = [i for i in state.get('issues', []) if isinstance(i, dict) and i.get('issue_id')]
    from memory_render import issue_document
    for issue in issues:
        if issue.get('memory') and not (documents and issue_path(issue['issue_id']) in documents):
            issue_document(root, issue)
    facts = [f for f in state.get('facts', []) if isinstance(f,dict)]
    numbers = [p['case_number'] for p in state.get('proceedings', []) if p.get('case_number')]
    profile = [f"案号：{'、'.join(numbers) or '尚未登记'}；我方立场：{role}。"]
    summary = state.get('workpaper', {}).get('case_summary')
    if summary: profile.append(summary)
    else:
        profile.extend(f'- {fact_line(f,root)}' for f in facts if f.get('importance') != 'low')
        if not facts: profile.append('基本案情及诉请尚待据材料登记；以下研究可在来源限定下继续。')
    progress = state.get('workpaper', {}).get('progress')
    stage = matter.get('procedure', {}).get('stage') or 'unknown'
    stage = STAGE_LABELS.get(stage, stage)
    progress_lines = [f'当前程序阶段：{stage}。']
    if progress: progress_lines.append(progress)
    else:
        for i in issues:
            summary = i.get('memory', {}).get('summary')
            if summary: progress_lines.append(f'- {issue_short(i)}：{summary}')
        if len(progress_lines)==1: progress_lines.append('总体研判和下一步重点尚待登记。')
    obstacles = [i for i in issues if i.get('source_review',{}).get('required')]
    if obstacles: progress_lines.append('当前障碍：' + '、'.join(i['issue_id']+' 关联来源需重评' for i in obstacles) + '；已确认策略保持原文。')
    issue_lines=[]
    strategy={'main':[], 'risk':[], 'fallback':[]}
    for n,i in enumerate(issues,1):
        ref=i['issue_id']; pointer=f'[{ref}]({issue_path(ref)})'
        issue_lines.extend([f'## {n}. {issue_short(i)}（{pointer}）','### （1）当前判断',
                            f"{approval(i,'position')}：{read(i,'position') or '尚无当前判断。'}"])
        if i.get('source_review',{}).get('required'): issue_lines.append('关联来源变化或新增，需重评；本提示不推翻律师已确认判断。')
        issue_lines.append('### （2）事实依据')
        related=[f for f in facts if identifier(f) in i.get('fact_refs',[]) or ref in f.get('issue_refs',[])]
        issue_lines.extend('- '+fact_line(f,root,brief=True) for f in related)
        # 旧事实段完整展示，不使用320字卡片；利弊判断由ISS作者承担。
        for key,label in [('facts','材料与争议'),('supporting','有利依据'),('counter','不利材料与相反解释')]:
            value=read(i,key)
            if value and value!='尚未研究／待核实': issue_lines.append(f'**{label}**\n\n{value}')
        if not related and not read(i,'facts'): issue_lines.append('事实依据尚待补充。')
        law=read(i,'law')
        issue_lines.extend(['### （3）法律适用', '**法律依据**', law or '尚未登记已核对的规则；不得据此声称法律依据已核实。',
                            f'深入研究：{pointer}。', '**类案检索结果**',
                            '尚未编入该争点的类案报告摘要；请按冻结模板核对本案检索登记及报告后补入，不代表没有相关类案。', '### （4）仍需调查的事实及核实方式',
                            read(i,'pending') or '尚未登记调查问题，需判断是否有新增事实调查。'])
        related_tasks=[t for t in state.get('pending_items',[]) if t.get('issue_ref')==ref and not is_done(t)]
        if related_tasks:
            issue_lines.append('执行索引：' + '、'.join(t.get('item_id') or t.get('id') or '旧任务编号待核' for t in related_tasks) + '（行动见第五部分）。')
        parts=_strategy_parts(read(i,'strategy'))
        for k,value in parts.items():
            if value and value!='尚未研究／待核实': strategy[k].append(f"**{pointer}｜{approval(i,'strategy')}**\n\n{value}")
        selection=read(i,'selection')
        if selection and selection!='尚未研究／待核实': strategy['main'].append(f"**{pointer}｜取舍理由（{approval(i,'selection')}）**\n\n{selection}")
        counter=read(i,'counter')
        if counter and counter!='尚未研究／待核实': strategy['risk'].append(f'**{pointer}**\n\n{counter}')
    filtered = dict(state)
    # 第五节仅从统一pending读取。旧未结构化调查文字仍在第三节保留，不制造第二待办表。
    filtered['issues']=[]
    selected_tasks = set(state.get('workpaper', {}).get('current_task_refs', []))
    filtered['pending_items']=[t for t in state.get('pending_items',[]) if not is_done(t) and (
        (t.get('item_id') or t.get('id')) in selected_tasks or t.get('current_stage') is True or t.get('priority') in ('urgent','high','P0','P1') or t.get('due'))]
    actions=action_list(filtered)
    actions=actions[actions.find('\n')+1:]  # 省去数据层机制说明
    return compose(
        '# 一、案件概况','## 1. 基本案情',compose(*profile),'## 2. 事实与时间线',_timeline(root,state),
        '# 二、当前进度与思路',compose(*progress_lines),
        '# 三、争议焦点',compose(*issue_lines) or '尚未登记争议焦点。',
        '# 四、诉讼策略','## 1. 全案攻防安排','### （1）主要突破方向',compose(*strategy['main']) or '尚未登记主攻方案。',
        '### （2）需要防范的问题',compose(*strategy['risk']) or '尚未登记具体防范事项。',
        '### （3）备位考虑',compose(*strategy['fallback']) or '尚未按独立小节登记备位触发条件及限制；上列既有原文中的条件与保留安排继续保留，未因本次重排被撤回。',
        '# 五、庭审待准备事项',actions)
