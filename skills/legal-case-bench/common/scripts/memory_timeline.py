"""从明确登记的事件生成时间线；不从叙述、记录时间或 ISS 编号猜日期。"""
from __future__ import annotations

import re
from datetime import date
from urllib.parse import quote

from matter_io import MatterInvalid

KIND_LABELS = {'material_record': '材料记载', 'party_statement': '当事人陈述', 'proceeding': '程序记录'}
DATE_HEADERS = ('时间', '事件', '来源')
# 展示层翻译规范 token；未登记取值原样显示，不猜。
PROCEEDING_TYPE_LABELS = {
    'arbitration-application': '申请仲裁', 'filing': '起诉立案', 'hearing': '开庭',
    'judgment': '裁判', 'appeal': '上诉', 'service': '送达', 'enforcement': '执行',
}
PROCEEDING_STATUS_LABELS = {
    'verified': '已核验', 'done': '已发生', 'pending': '待定', 'scheduled': '已排期',
    'claimed-by-manager-report': '仅管理人报告称，未回源',
}

# 版式只在渲染层收紧：不减少事件、来源或性质，只把重复的确认语、核验语和长路径
# 从每一行收到一次说明里，从每一行的相对路径收到文件名。可核验信息仍在链接目标、
# 来源定位与 SHA256（页脚／State）中完整保留。
DATED_LEGEND = (
    '按事件发生时间升序，按年分组；日期精度按来源保留（仅明确到月的标"月"），'
    '同一月或年内的先后未必可确定。记录／更新时间不作为事件时间。'
    '性质分材料记载、当事人陈述与程序记录三种，分析推断不列入事件。'
    '来源为案件内摘录件，原件未核验；未特别标注者为 AI 候选，待律师确认。'
    '程序记录来自 proceedings.events，本身不带来源链接与 SHA256，核验程度以状态列为准。'
)
PENDING_LEGEND = '日期不明的事件单独列出，不得据叙述或记录时间补成某一日。'
SUMMARY_LEGEND = (
    '以下为各争点的事实摘要，不是事件时间线，也不能代替逐条事实及原件；'
    '旧摘要尚未结构化为事件时，应补录事件日期与来源，不得自动提取日期。'
)


def validate_events(events, sources, state):
    if not isinstance(events, list) or len(events) > 200:
        raise MatterInvalid('events 须为最多 200 项的完整事件数组')
    fact_ids = {x.get('fact_id') for x in state.get('facts', []) if isinstance(x, dict)}
    for event in events:
        fields = {'date', 'text', 'kind', 'source_indices'}
        if not isinstance(event, dict) or not fields <= set(event) or set(event) - fields - {'fact_refs'}:
            raise MatterInvalid('事件需要 date/text/kind/source_indices，可选 fact_refs')
        value = event['date']
        if value is not None:
            if not isinstance(value, str) or not re.fullmatch(r'[0-9]{4}(?:-[0-9]{2})?(?:-[0-9]{2})?', value):
                raise MatterInvalid('事件日期须为 YYYY、YYYY-MM、YYYY-MM-DD 或 null；不得推定日期')
            try:
                date.fromisoformat(value + ('-01-01' if len(value) == 4 else '-01' if len(value) == 7 else ''))
            except ValueError as exc:
                raise MatterInvalid('事件日期无效') from exc
        if not isinstance(event['text'], str) or not 1 <= len(event['text'].strip()) <= 2000 or '<!-- cb:' in event['text']:
            raise MatterInvalid('事件正文须为 1–2000 字且不能含受管锚点')
        if event['kind'] not in KIND_LABELS:
            raise MatterInvalid('时间线只接受材料记载或当事人陈述，模型推断请放分析章节')
        indices = event['source_indices']
        if (not isinstance(indices, list) or not indices or
                any(type(i) is not int or not 0 <= i < len(sources) for i in indices) or len(indices) != len(set(indices))):
            raise MatterInvalid('事件须引用本 change.sources 中有效且不重复的零起始序号')
        refs = event.get('fact_refs', [])
        if not isinstance(refs, list) or any(not isinstance(x, str) or x not in fact_ids for x in refs):
            raise MatterInvalid('事件 fact_refs 必须指向本案已登记事实')


def cell(value):
    return str(value).replace('\n', ' ').replace('\r', ' ').replace('|', r'\|').replace('<', '&lt;').replace('>', '&gt;')


def date_label(value):
    if value is None:
        return '时间待核'
    return value + ('（仅明确到年）' if len(value) == 4 else '（仅明确到月）' if len(value) == 7 else '')


def source_label(source, prefix=''):
    """来源行只显示文件名与定位；完整相对路径留在链接目标，核验状态逐条保留。"""

    path = source['relative_path']
    return f"[{cell(path.rsplit('/', 1)[-1])}]({prefix}{quote(path, safe='/')})｜{cell(source['locator'])}（未核验）"


def event_rows(events, sources, mark='', prefix=''):
    rows = []
    for event in events:
        refs = '；'.join(source_label(sources[index], prefix) for index in event['source_indices'])
        kind = f"{KIND_LABELS[event['kind']]}{mark}"
        rows.append((event['date'], f"| {date_label(event['date'])} | {cell(event['text'])}（{kind}） | {refs} |"))
    return rows


def table(rows, headers=DATE_HEADERS):
    head = '| ' + ' | '.join(headers) + ' |'
    rule = '| ' + ' | '.join('---' for _ in headers) + ' |'
    return '\n'.join([head, rule, *rows])


def group_by_year(rows):
    """按年分组，保持组内原有升序；年份取日期串前四位，不推断精度。"""

    groups = []
    for value, row in rows:
        year = value[:4]
        if not groups or groups[-1][0] != year:
            groups.append((year, []))
        groups[-1][1].append(row)
    return groups


def _date_only(value):
    """proceedings.events 的 at 是带时区的时间戳。

    实测时分常为占位 00:00（如 2025-09-25T00:00:00+08:00），那不是真实时刻；
    传票庭期这类非零时分（13:45）是真实信息，保留。不把占位值当时刻展示。
    """

    if not isinstance(value, str):
        return None
    text = value.strip()
    match = re.match(r'^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}):(\d{2}))?', text)
    if match:
        day, hour, minute = match.groups()
        if hour and minute and (hour, minute) != ('00', '00'):
            return f'{day} {hour}:{minute}'
        return day
    for pattern in (r'^(\d{4}-\d{2})', r'^(\d{4})'):
        found = re.match(pattern, text)
        if found:
            return found.group(1)
    return None


def proceeding_rows(state):
    """程序事件（proceedings.events）：已结构化、带确切日期，是第一手时间线来源。

    这些事件没有来源字段，不能冒充已核验的材料记载；核验程度按 status 如实标注。
    单一程序时不逐行重复程序全称，改由节内说明一次；多程序时才在行内标出所属。
    """

    proceedings = [x for x in state.get('proceedings', []) if isinstance(x, dict)]
    multiple = len(proceedings) > 1
    rows = []
    for proceeding in proceedings:
        label = proceeding.get('name') or proceeding.get('proceeding_id') or ''
        number = proceeding.get('case_number') or ''
        for event in proceeding.get('events', []):
            if not isinstance(event, dict):
                continue
            value = _date_only(event.get('at'))
            kind = PROCEEDING_TYPE_LABELS.get(str(event.get('type') or '').strip(), str(event.get('type') or '').strip())
            status = PROCEEDING_STATUS_LABELS.get(str(event.get('status') or '').strip(), str(event.get('status') or '').strip())
            where = '｜'.join(x for x in (cell(number) if number else '', cell(label)) if x) if multiple else cell(number)
            note = '；'.join(x for x in (cell(status) if status else '', where) if x)
            rows.append((value, f"| {date_label(value)} | {cell(kind)}（程序记录） | {note} |"))
    return rows, proceedings


def timeline_body(state, summaries):
    dated, pending = [], []
    for issue in state.get('issues', []):
        meta = issue.get('memory', {})
        events = meta.get('timeline_events', [])
        if not events:
            continue
        level = meta.get('confirmations', {}).get('facts', {}).get('level')
        mark = '；律师已确认' if level == 'lawyer_confirmed' else ''
        for value, row in event_rows(events, meta['source_refs']['facts'], mark=mark):
            (pending if value is None else dated).append((value, row))
    rows, proceedings = proceeding_rows(state)
    dated.extend(rows)
    lines = ['### 事件时间线', DATED_LEGEND]
    if len(proceedings) == 1 and rows:
        proceeding = proceedings[0]
        named = '｜'.join(x for x in (proceeding.get('case_number') or '', proceeding.get('name') or '') if x)
        if named:
            lines.append(f"程序记录均属同一程序：{cell(named)}。")
    if dated:
        for year, rows in group_by_year(sorted(dated, key=lambda x: x[0])):
            lines.extend([f'**{year} 年**', table(rows)])
    else:
        lines.append('尚未登记有明确日期的事件，不能将 ISS 事实摘要视为时间线。')
    if pending:
        lines.extend(['### 时间待核', PENDING_LEGEND, table([r for _, r in pending])])
    else:
        # 空时收成两行：保留"已查过"的信号与不得补日期的规则，不占四行。
        lines.extend(['### 时间待核',
                      '暂无已登记的日期不明事件；日期不明的事实不得补成某一日。'])
    lines.extend(['### 按法律问题关联的事实摘要', SUMMARY_LEGEND,
                  summaries if summaries else '尚未建立事实摘要。'])
    return '\n\n'.join(lines)
