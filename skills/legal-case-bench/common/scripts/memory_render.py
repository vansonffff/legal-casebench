"""维护固定章节锚点；正文外的手工文字原样保留，受管区修改则拒绝。

版式目标（2026-10-16 用户反馈：共创底稿"视觉太疲惫、ISS 展示太密集"）：
把逐条重复的问题全称、确认语、状态语、时间戳和长路径收到"一处"，
每条只留可核验的要点，使底稿接近人写过程稿的分层结构：
案件坐标 → 事件时间线（窄表）→ 争点索引（窄表）→ 按争点分组的要点。

信息量不缩减：完整论证、来源定位、SHA256、确认与核验记录仍在本体
（03-法律问题/ISS-xxxx.md 正文与 State）中保留，底稿只做入口与摘要。
"""
from __future__ import annotations

import hashlib
import re
from urllib.parse import quote

from memory_contract import SECTIONS, safe_path
from memory_timeline import event_rows, group_by_year, table, timeline_body
from workspace_io import file_digest

OVERVIEW = '00-律师工作底稿.md'
LEVEL_LABELS = {'candidate': 'AI 候选，待律师确认', 'lawyer_confirmed': '律师已确认'}
STATUS_LABELS = {'open': '尚未研究', 'researching': '研究中', 'awaiting_verification': '待核实', 'position_confirmed': '当前倾向已确认', 'superseded': '已被后续研判替代'}
CARD_LIMIT = 320

# 展示层翻译规范 token；Contract 层仍只写 token。未登记的取值原样显示，不猜。
ROLE_LABELS = {
    'plaintiff': '原告', 'defendant': '被告', 'third-party': '第三人', 'appellant': '上诉人',
    'respondent': '被上诉人', 'applicant': '申请人', 'respondent-to-application': '被申请人',
    'administrator': '管理人', 'debtor': '债务人', 'creditor': '债权人', 'investor': '投资人',
    'restructuring-advisor': '重整顾问', 'unknown': '未知', 'other': '其他',
}
TYPE_LABELS = {'litigation': '诉讼', 'bankruptcy': '破产', 'non-litigation': '非诉', 'other': '其他', 'unclassified': '未分类'}
STAGE_LABELS = {'first-instance': '一审', 'second-instance': '二审', 'retrial': '再审', 'retrial-review': '再审审查', 'appeal': '上诉', 'interlocutory': '中间程序', 'claim-review': '债权审查', 'unknown': '待确认'}
POINT = re.compile(r'(?=（[一二三四五六七八九十]+）)')

GROUP_NOTE = ('下列按争点分组，每条只列摘要；完整论证、来源定位、核验限制与律师确认记录见对应问题正文。'
              '未另标注者均为 AI 候选，待律师确认。')
INDEX_NOTE = '争点编号是稳定身份，也是事实与时间的关联键；标题变更不改变编号。'
# 空章节各说各话：第六节没有"待研究"这回事，只是尚未登记交付成果。
# 原实现三节共用一句"尚未研究／待确认"，对交付成果节是错的，且仍会打印
# "下列按争点分组"的分组前言——承诺了一个并不存在的分组。
EMPTY_SECTION = {
    'position': '尚未建立研究摘要；完整判断见对应问题正文。',
    'strategy': '尚未登记诉讼策略、论点取舍与主要风险；请打开对应 ISS 核查。',
    'external': '尚未登记交付成果或内部关联。',
}
NO_CONTENT = '本节暂无已登记内容。'


def sha(text):
    return hashlib.sha256(text.encode('utf-8')).hexdigest()


def block(key, text):
    return f'<!-- cb:{key}:begin -->\n{text.rstrip()}\n<!-- cb:{key}:end -->'


def extract(document, key):
    start, end = f'<!-- cb:{key}:begin -->', f'<!-- cb:{key}:end -->'
    if document.count(start) != 1 or document.count(end) != 1:
        raise RuntimeError('MemoryConflict：受管章节缺失、重复或不可解析')
    a, b = document.index(start) + len(start) + 1, document.index(end)
    if a > b:
        raise RuntimeError('MemoryConflict：受管章节顺序错误')
    return document[a:b].rstrip('\n')


def replace(document, key, text):
    extract(document, key)
    pattern = re.compile(re.escape(f'<!-- cb:{key}:begin -->') + r'.*?' + re.escape(f'<!-- cb:{key}:end -->'), re.S)
    return pattern.sub(lambda _: block(key, text), document)


def issue_path(identifier):
    return f'03-法律问题/{identifier}.md'


TRUNCATED = '……（余见问题正文）'


def flat(text):
    return ' '.join(str(text).split())


def splittable(value):
    """按（一）（二）分点，只在段首或句末处识别，并保留原编号。

    法条名与条文引用不是分点标记，误切会打断法律依据——真实正文中实测到
    "解释（一）""解释（三）""第（五）项""与（二）（三）"等引用共 27 处，
    其前一字分别为"第""释""与""分""答"，均不含句末标点，故不以它们分点。
    保留（一）（二）编号，使正文中的交叉引用（如"与（二）（三）相矛盾"）仍可对应。
    """

    text = str(value)
    marks = [(m.start(), m.group(0)) for m in
             re.finditer(r'(?:(?<=^)|(?<=[\s。；！？]))（[一二三四五六七八九十]+）', text, re.M)]
    if not marks:
        return [flat(text)]
    parts = []
    lead = text[:marks[0][0]].strip()
    if lead:
        parts.append(flat(lead))
    for index, (start, _) in enumerate(marks):
        end = marks[index + 1][0] if index + 1 < len(marks) else len(text)
        chunk = text[start:end].strip()
        if chunk:
            parts.append(flat(chunk))
    return parts or [flat(text)]


def excerpt(text, limit=CARD_LIMIT):
    """入口摘要只收完整要点，不把一句话或一个（一）分点拦腰截断。

    正文按（一）（二）分段时，按整点收录并在超限处标明"余见问题正文"；
    段落之间保留分行，使入口仍可逐条扫读。完整正文始终在 03-法律问题/ISS-xxxx.md。
    """

    parts = splittable(text)
    if len(parts) > 1:
        budget, kept = limit - len(TRUNCATED), []
        for part in parts:
            if kept and sum(len(x) for x in kept) + len(part) > budget:
                break
            kept.append(flat(part))
        if len(kept) < len(parts):
            kept.append(TRUNCATED)
        return '\n'.join(kept)
    value = flat(text)
    if len(value) <= limit:
        return value
    cut = value[:limit]
    for mark in ('。', '；', '！', '？'):
        index = cut.rfind(mark)
        if index >= limit // 2:
            return cut[:index + 1]
    return cut[:limit - 1].rstrip('，、；：') + '…'


def points(text):
    """入口摘要按分点拆条；空正文返回空列表（不产出空条目），无分点则作单条。"""

    if not str(text).strip():
        return []
    return [part for part in splittable(text) if part.strip()] or [flat(text)]


def section_text(document, key):
    """取回章节正文本身（去掉确认语、来源与变更指针页脚），用于重排入口摘要。"""

    body = extract(document, key)
    return body.split('\n确认等级：', 1)[0].strip()


def label(value, mapping):
    if not isinstance(value, str) or not value.strip():
        return ''
    return mapping.get(value.strip(), value.strip())


def link_path(path, prefix=''):
    return f'{prefix}{quote(path, safe="/")}'


def issue_document(root, issue):
    relative = issue_path(issue['issue_id'])
    path = safe_path(root, relative)
    meta = issue.get('memory', {})
    if not path.exists():
        if meta:
            raise RuntimeError('MemoryConflict：已登记的正文缺失')
        lines = [f"# {issue['issue_id']}｜{issue['title']}", '> 内部研判｜候选与律师确认分别标注；原件与法条仍须回源。']
        for key, title in SECTIONS.items():
            # 保留旧 note/current_position，明确为未复核历史输入，不自动升级。
            legacy = ''
            if key == 'position':
                position = issue.get('current_position') or {}
                value = position.get('summary') if isinstance(position, dict) else str(position)
                if value:
                    legacy = f'历史结构化立场（本次未复核）：\n\n{value}'
            if key == 'definition':
                legacy = issue['title']
                if issue.get('note'):
                    legacy += '\n\n历史 note（本次未复核）：\n' + str(issue['note'])
            lines.extend([f'## {title}', block(key, legacy or '尚未研究／待核实')])
        lines.extend(['## 律师手工补充（自动更新保留）', ''])
        return '\n\n'.join(lines) + '\n'
    if not meta:
        raise RuntimeError('MemoryConflict：存在未登记的同名正文，不能接管')
    document = path.read_text(encoding='utf-8')
    for key, expected in meta.get('section_hashes', {}).items():
        if sha(extract(document, key)) != expected:
            raise RuntimeError(f'MemoryConflict：{relative} 的 {key} 有人工修改；请保留现状并人工合并差异')
    return document


def render_change(change, approval, capture_id, decision=None):
    """ISS 正文的章节页脚：保留确认等级、核验来源、哈希与变更指针，去掉重复表述。"""

    lines = [change['text'].strip(), '',
             f"确认等级：{LEVEL_LABELS[approval]}｜修改理由：{change['reason']}",
             '来源（未核验，SHA256 用于核对来源是否变更）：']
    for source in change['sources']:
        lines.append(f"- [{source['relative_path']}](../{link_path(source['relative_path'])})｜{source['locator']}｜未核验｜SHA256 {source['sha256']}")
    if 'events' in change:
        rows = event_rows(change['events'], change['sources'], prefix='../')
        lines.extend(['', '### 本问题事件（时间线来源）', table([r for _, r in rows]) if rows else '事件数组为空，旧事件已明确撤回。'])
    if decision:
        lines.append(f"律师指示：{decision['by']}｜{decision['at']}｜{decision['instruction_ref']}｜{decision['instruction_text']}")
    lines.append(f'变更记录：[{capture_id}](../_memory/inbox/{capture_id}.json)｜[旧版快照](../_memory/revisions/)｜[事务记录](../_memory/transactions/)')
    return '\n'.join(lines)


def case_profile(matter, state):
    """案件坐标：只输出确有取值的字段，缺失不补造。"""

    document, procedure = matter.get('matter', {}), matter.get('procedure', {})
    jurisdiction, engagement = matter.get('jurisdiction', {}), matter.get('engagement', {})
    proceedings = [x for x in state.get('proceedings', []) if isinstance(x, dict)]
    numbers = [x['case_number'] for x in proceedings if x.get('case_number')]
    role = label(engagement.get('role'), ROLE_LABELS)
    kind = label(document.get('type'), TYPE_LABELS)
    stage = label(procedure.get('stage'), STAGE_LABELS)
    issues = [x for x in state.get('issues', []) if isinstance(x, dict)]
    pending = [x for x in state.get('pending_items', []) if isinstance(x, dict)]
    open_pending = [x for x in pending if not is_done(x)]
    researched = [x for x in issues if x.get('memory')]
    confirmed = [x for x in researched if x['memory'].get('confirmations', {}).get('position', {}).get('level') == 'lawyer_confirmed']
    rows = [('案件', document.get('name') or ''),
            ('案号', numbers[0] if numbers else ''),
            ('法院', jurisdiction.get('court') or ''),
            ('案件类型', ' · '.join(x for x in (kind, stage) if x)),
            ('我方立场', role),
            ('研究进度', f"争点 {len(researched)}/{len(issues)} 已建立研究正文；其中立场经律师确认 {len(confirmed)} 条"),
            ('待办', f"未完成 {len(open_pending)}/{len(pending)} 条")]
    body = ['| 项 | 内容 |', '| --- | --- |']
    body.extend(f'| {cell(name)} | {cell(value)} |' for name, value in rows if value)
    body.append('')
    body.append('> 本稿为内部工作底稿，区分材料记载、当事人主张、管理人分析与律师确认；'
                '摘要不能代替问题正文与原件，标"待核"者不得直接写入对外文书。')
    return '\n'.join(body)


def cell(value):
    return str(value).replace('\n', ' ').replace('|', r'\|').replace('<', '&lt;').replace('>', '&gt;')


def issue_short(issue):
    """争点短名：优先显式登记的 short_title。

    不从标题截取——实测标题截断会产出"本案与"（3 字）、"即便2014"这类废名。
    未登记短名时回退完整标题，宁可长一点，也不能只留一个读不懂的编号。
    """

    short = str(issue.get('short_title') or '').strip()
    if short and short != issue.get('issue_id'):
        return short
    return str(issue.get('title') or '').strip()


def index_table(state):
    rows = []
    for issue in state.get('issues', []):
        if not isinstance(issue, dict) or not issue.get('issue_id'):
            continue
        meta = issue.get('memory', {})
        identifier = issue['issue_id']
        status = STATUS_LABELS.get(meta.get('research_status'), '尚未建立研究正文') if meta else '尚未建立研究正文'
        updated = str(meta.get('updated_at') or '')[:10]
        title = str(issue.get('title') or '')
        # 索引表保持完整问题本身——它是"编号代表什么"的权威对照表。
        # 短名只在正文分组标题使用，避免"短名（完整问题）"产生嵌套括号。
        rows.append(f"| [{identifier}]({issue_path(identifier)}) | {cell(title)} | {status} | {updated or '—'} |")
    return '\n'.join(['| 编号 | 争点 | 状态 | 更新时间 |', '| --- | --- | --- | --- |', *rows])


def issue_blocks(state, *keys):
    """按争点分组渲染章节：每个争点只出一次标题，标题下按小节列摘要。

    标题用「编号｜短名」，使往下读时不必回头查编号是什么；同一争点的多个小节
    （如策略／取舍／风险）合并在一个标题下，不再重复标题。
    """

    lines = []
    for issue in state.get('issues', []):
        if not isinstance(issue, dict) or not issue.get('issue_id'):
            continue
        meta = issue.get('memory', {})
        if not meta:
            continue
        cards = meta.get('cards', {})
        items = [(name, cards[name]) for name in keys if cards.get(name)]
        if not items:
            continue
        # 确认等级取该争点所涉小节中最高的一档；任一小节经律师确认即标注出来。
        levels = [meta.get('confirmations', {}).get(name, {}).get('level', 'candidate') for name, _ in items]
        mark = f"（{LEVEL_LABELS['lawyer_confirmed']}）" if 'lawyer_confirmed' in levels else ''
        status = STATUS_LABELS.get(meta.get('research_status'), meta.get('research_status') or '')
        lines.append(f"### [{issue['issue_id']}]({issue_path(issue['issue_id'])})｜{cell(issue_short(issue))}｜{status}{mark}")
        lines.append('')
        for index, (name, value) in enumerate(items):
            if index:
                lines.append('')
            lines.append(f'**{SECTIONS[name]}**')
            for part in points(value):
                lines.append(f'- {part}')
        lines.append('')
    return '\n'.join(lines).rstrip()


def facts_blocks(state):
    lines = []
    for issue in state.get('issues', []):
        if not isinstance(issue, dict) or not issue.get('issue_id'):
            continue
        meta = issue.get('memory', {})
        value = meta.get('cards', {}).get('facts')
        if not value:
            continue
        identifier = issue['issue_id']
        lines.append(f"### [{identifier}]({issue_path(identifier)})｜{cell(issue_short(issue))}")
        lines.extend(f'- {part}' for part in points(value))
        lines.append('')
    return '\n'.join(lines).rstrip()


def compose(*parts):
    """用空行拼接非空段落；不产生连续空行。"""

    return '\n\n'.join(str(part).strip() for part in parts if str(part).strip())


def _text(record, *keys):
    for key in keys:
        value = record.get(key)
        if isinstance(value, str) and value.strip():
            return value.strip()
    return ''


def _ref(record):
    for key in ('issue_ref', 'from_task'):
        value = record.get(key)
        if isinstance(value, str) and value.strip():
            match = re.search(r'ISS-[0-9]{4,}', value)
            if match:
                return match.group(0)
    return ''


PRIORITY_LABELS = {'urgent': '紧急', 'high': '高', 'medium': '中', 'low': '低',
                   'P0': '紧急', 'P1': '高', 'P2': '中', 'P3': '低'}
# 完成态实测中英文混用（completed/done/closed/已完成/已关闭/已办结）；
# 其余取值一律视为未完成，不用不认识的词去猜"已完成"。
DONE_STATUSES = {'completed', 'done', 'closed', '已完成', '已关闭', '已办结'}


def is_done(record):
    return str(record.get('status') or '').strip().lower() in DONE_STATUSES


def action_list(state):
    """第七节：完整行动清单，按优先级与期限排序，不按 ISS 分组。

    数据源是本案已登记的待办条目（pending_items）；字段名在各案不统一
    （title／item、item_id／id），按既有只读视图的做法探测读取，缺失不补造。
    """

    items = [x for x in state.get('pending_items', []) if isinstance(x, dict)]
    open_items = [x for x in items if not is_done(x)]
    order = {'紧急': 0, '高': 1, '中': 2, '低': 3, '': 4}
    rows = []
    for record in open_items:
        title = _text(record, 'title', 'item')
        if not title:
            continue
        priority = PRIORITY_LABELS.get(str(record.get('priority') or '').strip(), str(record.get('priority') or '').strip())
        due = str(record.get('due') or '').strip()
        ref = _ref(record)
        # note 是给律师看的补充说明；origin 只是来源出处，二者不同，不能混排成"备注"。
        note = _text(record, 'note')
        meta = ' · '.join(x for x in (priority, f'期限 {due}' if due else '', ref) if x)
        line = f"- [ ] {cell(title)}"
        if meta:
            line += f"（{cell(meta)}）"
        rows.append({'sort': (order.get(priority, 4), due or '9999'), 'line': line,
                     'title': cell(title), 'note': note})
    rows.sort(key=lambda x: x['sort'])
    lines = ['参见 `_case_state.json` 的 `pending_items`；状态与期限由工作台写回，本清单只读汇总。',
             '未完成 %d／%d 条，按优先级与期限排序：' % (len(rows), len(items)), '']
    lines.extend(row['line'] for row in rows)
    if not rows:
        lines.append('暂无未完成的待办条目。')
    notes = [row for row in rows if row['note']]
    if notes:
        lines.extend(['', '**条目备注**', ''])
        for row in notes:
            lines.append(f"- {row['title']}：{cell(row['note'])}")
    # 已登记待办未覆盖、但各争点已提出的待核事项，单独列出，避免静默丢失。
    refs = {_ref(x) for x in items if _ref(x)}
    uncovered = []
    for issue in state.get('issues', []):
        if not isinstance(issue, dict) or issue.get('issue_id') in refs:
            continue
        meta = issue.get('memory') or {}
        if not meta:
            continue
        parts = points(meta.get('cards', {}).get('pending') or '')
        if parts:
            uncovered.append((issue['issue_id'], issue.get('title') or '', parts))
    if uncovered:
        lines.extend(['', '### 尚未登记为待办条目的待核事项', '',
                      '以下争点已在正文提出待核事项，但未登记进 `pending_items`，因此不在上方清单；'
                      '补录后自动进入清单（本清单不代替问题正文）。'])
        for identifier, title, parts in uncovered:
            lines.append('')
            lines.append(f'**{identifier}｜{cell(title)}**')
            lines.extend(f'- {cell(part)}' for part in parts)
    return '\n'.join(lines)


def grouped(key, note, body):
    """有分组内容才打印分组前言；空章节只说这一节自己的实话。"""

    return compose(note, body) if body else EMPTY_SECTION[key]


def overview_body(state, matter):
    sections = {'position': issue_blocks(state, 'supporting', 'law', 'position'),
                'strategy': issue_blocks(state, 'strategy', 'selection', 'counter'),
                'external': issue_blocks(state, 'external')}
    headings = [
        ('一、案件概要及办案目标', case_profile(matter, state)),
        ('二、关键事实与时间线', timeline_body(state, facts_blocks(state))),
        ('三、核心法律问题与当前判断', compose(INDEX_NOTE, index_table(state),
                                              grouped('position', GROUP_NOTE, sections['position']))),
        ('四、诉讼策略、论点取舍与主要风险', grouped('strategy', GROUP_NOTE, sections['strategy'])),
        ('五、待核实事项与下一步工作', action_list(state)),
        ('六、重要交付成果及内部关联', grouped('external', GROUP_NOTE, sections['external']))]
    # 一／二／五 三节各有自己的空态文案（坐标表、时间线、行动清单），正常不为空；
    # 万一为空也不留一个没有内容的光标题。
    return '\n\n'.join(f'## {title}\n\n{body or NO_CONTENT}' for title, body in headings)


def overview_document(root, state, matter, documents=None):
    path = safe_path(root, OVERVIEW)
    if state.get('memory', {}).get('renderer_version') == '5.1':
        from workpaper_render import render
        generated = render(root, state, matter, documents)
    else:
        generated = overview_body(state, matter)
    if not path.exists():
        if state.get('memory', {}).get('overview_block_hash'):
            raise RuntimeError('MemoryConflict：律师工作底稿缺失')
        if state.get('memory', {}).get('renderer_version') == '5.1':
            header = f"# {matter['matter']['name']}｜律师工作底稿\n\n> 内部工作文件｜来源核对仅指原文一致；判断、策略逐项标注确认等级。\n\n"
        else:
            header = f"# {matter['matter']['name']}｜律师内部工作底稿\n\n> 内部专用｜部分分析待核实；当前摘要不能代替问题正文及原件。\n\n"
        document = header + block('overview', generated) + '\n\n## 律师手工补充（自动更新保留）\n'
    else:
        document = path.read_text(encoding='utf-8')
        expected = state.get('memory', {}).get('overview_block_hash')
        if not expected or sha(extract(document, 'overview')) != expected:
            raise RuntimeError('MemoryConflict：总底稿受管区存在人工修改；停止并人工合并差异')
        document = replace(document, 'overview', generated)
    return document, sha(generated)
