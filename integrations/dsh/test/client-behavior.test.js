import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { parseReferences } from '../src/host/references.js';

const tick = () => new Promise((done) => setImmediate(done));
const deferred = () => { let resolve; const promise = new Promise((done) => { resolve = done; }); return { promise, resolve }; };
const context = (name) => ({ matter: { id: `id-${name}`, name, path: `/root/${name}` }, state_hash: 'a'.repeat(64),
  counts: { issues: 1 }, issues: [{ issue_id: 'ISS-0001', title: `争点-${name}` }], facts: [], pending_items: [] });

/** 执行真正的客户端组件和事件处理器；可控延迟模拟网络逆序，而非源码字符串断言。 */
async function clientHarness() {
  const slots = [], effects = [], pending = [];
  let cursor = 0, helpers;
  const same = (a, b) => a && b && a.length === b.length && a.every((value, index) => Object.is(value, b[index]));
  const React = {
    Component: class {},
    useState(initial) { const index = cursor++; if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial;
      return [slots[index], (value) => { slots[index] = typeof value === 'function' ? value(slots[index]) : value; }]; },
    useRef(initial) { const index = cursor++; if (!(index in slots)) slots[index] = { current: initial }; return slots[index]; },
    useEffect(fn, deps) { const index = cursor++; if (!same(effects[index]?.deps, deps)) {
      pending.push(() => { effects[index]?.dispose?.(); effects[index] = { deps, dispose: fn() }; });
    } },
  };
  const jsx = (type, props, key) => ({ type, props: props || {}, key });
  vm.runInNewContext(await readFile(new URL('../client.js', import.meta.url), 'utf8'), {
    document: { hidden: false, addEventListener() {}, removeEventListener() {} },
    window: { addEventListener() {}, removeEventListener() {}, innerHeight: 800, innerWidth: 1200, __ModuleLoader__: { load: ({ factory }) => { helpers = factory((name) => name === 'react' ? React : { jsx, jsxs: jsx }).uiHelpers; } } },
    setTimeout, clearTimeout, setInterval, clearInterval,
  });
  return { helpers, renderComponent(type, props) { cursor = 1000; const tree = type(props); while (pending.length) pending.shift()();
      function expand(node) { if (Array.isArray(node)) return node.map(expand); if (!node || typeof node !== 'object') return node;
        if (node.type === helpers.WorkpaperTabs) { cursor = 2000; const tabs = node.type(node.props); while (pending.length) pending.shift()(); return tabs; }
        if (node.props?.children) node.props.children = expand(node.props.children); return node; }
      return expand(tree); }, render(props) { cursor = 0; const tree = helpers.CaseBenchBody(props); while (pending.length) pending.shift()(); return tree; },
    /** 模拟侧栏标签切换导致的卸载重挂载：组件状态槽清空，模块级会话记忆（sessionSelections）保留。 */
    remount() { for (const effect of effects) effect?.dispose?.(); slots.length = 0; effects.length = 0; pending.length = 0; cursor = 0; },
    dispose() { for (const effect of effects) effect?.dispose?.(); } };
}
function nodes(tree, predicate) {
  const result = [];
  function visit(node) {
    if (Array.isArray(node)) return node.forEach(visit);
    if (!node || typeof node !== 'object') return;
    if (predicate(node)) result.push(node);
    visit(node.props?.children);
  }
  visit(tree); return result;
}
const button = (tree, name) => nodes(tree, (node) => node.type === 'button' && node.props.children === name)[0];
const paper = (tree) => nodes(tree, (node) => node.type?.name === 'WorkpaperView')[0];
const body = (tree) => nodes(tree, (node) => typeof node.type === 'function' && node.type.name === 'ContextDetail')[0];

test('甲案请求后返回也不得覆盖乙案；切会话废弃原会话请求', async () => {
  const harness = await clientHarness();
  const a = deferred(), b = deferred();
  const remote = { workspace: async () => ({ matters: ['甲', '乙'].map((name) => ({ name, path: `/root/${name}`, status: 'ok' })) }),
    followSession: async () => ({ status: 'missing', cwd: '/root', source: 'workspace' }),
    context: ({ matterPath }) => matterPath.endsWith('甲') ? a.promise : b.promise,
    matter: async ({ path }) => ({ matter: { id: path, path }, recent_artifacts: [] }),
  };
  const props = { remote, sessionId: 's1', useTabInfo: () => ({ tab: {} }) };
  harness.render(props); await tick(); let tree = harness.render(props);
  // 清单行是 HoverRow 组件（function 节点；harness 不执行嵌套组件，直接读 props）。
  const rows = nodes(tree, (node) => node.type?.name === 'HoverRow');
  const first = rows[0].props.onClick(), second = rows[1].props.onClick();
  b.resolve(context('乙')); await second;
  a.resolve(context('甲')); await first;
  tree = harness.render(props);
  // 进入上下文须用当前乙案指针，而不能因甲案晚到而倒退。
  let requested;
  remote.context = async ({ matterPath }) => { requested = matterPath; return context('乙'); };
  assert.equal(paper(tree).props.matterPath, '/root/乙');
  paper(tree).props.onMaterials(); tree = harness.render(props);
  nodes(tree, (node) => node.type?.name === 'MatterDetail')[0].props.onContext(); await tick();
  tree = harness.render(props); assert.equal(requested, '/root/乙'); assert.equal(body(tree).props.context.matter.name, '乙');
  const late = deferred(); remote.followSession = ({ sessionId }) => sessionId === 's1' ? late.promise : Promise.resolve({ status: 'missing', cwd: '/root', source: 'workspace' });
  // 「重新读取」全面板只有标题行那一个；在上下文页点击它同样重读上下文（refresh('context')）。
  const refreshing = button(tree, '重新读取').props.onClick();
  harness.render({ ...props, sessionId: 's2' }); await tick();
  late.resolve({ status: 'ready', context: context('甲'), source: 'manual' }); await refreshing;
  tree = harness.render({ ...props, sessionId: 's2' }); assert.equal(body(tree), undefined);
  harness.dispose();
});

test('自动跟随默认进入上下文；引用校验期间的草稿冲突不得写入', async () => {
  const harness = await clientHarness(); const checked = deferred(); const draft = { revision: 1, text: '原文', attachments: ['附件'] };
  const remote = { workspace: async () => ({ matters: [] }),
    followSession: async () => ({ status: 'ready', cwd: '/root/甲', source: 'reference', context: context('甲') }),
    quoteIssue: async (args) => { assert.equal(args.matterId, 'id-甲'); assert.equal(args.expectedHash, 'a'.repeat(64)); return checked.promise; },
  };
  const actions = { captureInsertion: () => ({ revision: draft.revision }), insertText(text, span) {
    if (span.revision !== draft.revision) return false; draft.text += text; return true;
  } };
  const props = { remote, sessionId: 'quote-session', useTabInfo: () => ({ tab: {} }), inputActions: actions };
  harness.render(props); await tick(); let tree = harness.render(props); assert.equal(body(tree).props.context.matter.id, 'id-甲');
  const insert = body(tree).props.onQuote(context('甲').issues[0]);
  draft.revision++; draft.text = '用户后续编辑';
  checked.resolve({ ...context('甲'), issue: context('甲').issues[0] }); await insert;
  assert.equal(draft.text, '用户后续编辑'); assert.deepEqual(draft.attachments, ['附件']);
  remote.quoteIssue = async () => ({ ...context('甲'), issue: context('甲').issues[0] });
  tree = harness.render(props); await body(tree).props.onQuote(context('甲').issues[0]);
  assert.equal(parseReferences(draft.text)[0].matterPath, '/root/甲');
  assert.deepEqual(draft.attachments, ['附件']);
  assert.match(harness.helpers.factVerificationLabel({ status: 'verified; original_not_seen_in_current_read' }), /本次读取未见原件/);
  harness.dispose();
});

test('面板重挂载后停在离开时的详情页（含二级页指针）', async () => {
  const harness = await clientHarness();
  const remote = {
    workspace: async () => ({ matters: [{ name: '甲', path: '/root/甲', status: 'ok' }] }),
    followSession: async () => ({ status: 'missing', cwd: '/root', source: 'workspace' }),
    context: async () => context('甲'),
    matter: async ({ path }) => ({ matter: { id: 'id-甲', name: '甲', path },
      recent_artifacts: [], final_artifacts: [], authority_refs: [] }),
  };
  const props = { remote, sessionId: 's1', useTabInfo: () => ({ tab: {} }) };
  const detailOf = (tree) => nodes(tree, (node) => node.type?.name === 'MatterDetail')[0];

  harness.render(props); await tick(); let tree = harness.render(props);
  // 点开案件详情。
  const rows = nodes(tree, (node) => node.type?.name === 'HoverRow');
  await rows[0].props.onClick(); await tick();
  tree = harness.render(props);
  assert.ok(paper(tree), '点选案件后应打开律师底稿');
  paper(tree).props.onMaterials(); tree = harness.render(props);
  assert.ok(detailOf(tree), '底稿可进入案件资料');

  // 模拟侧栏标签切换导致的卸载重挂载：应恢复案件详情，而不是回到列表首页。
  harness.remount();
  harness.render(props); await tick(); tree = harness.render(props);
  const restored = detailOf(tree);
  assert.ok(restored, '重挂载后应恢复离开时的案件详情页');
  assert.equal(restored.props.data.matter.path, '/root/甲');
  assert.equal(restored.props.initialPage, 'main');
  restored.props.onPageChange('final');
  harness.render(props); harness.remount();
  harness.render(props); await tick(); tree = harness.render(props);
  assert.equal(detailOf(tree).props.initialPage, 'final');
  harness.dispose();
});

test('打开文件后恢复最近工作及三级子页，保留展开状态、隔离会话，主动返回不复活详情', async () => {
  const harness = await clientHarness(); const opened = [];
  const artifact = { title: '文书', path: 'Agents/文书.docx' };
  const remote = {
    workspace: async () => ({ matters: [{ name: '甲', path: '/root/甲', status: 'ok' }] }),
    followSession: async () => ({ status: 'ready', source: 'manual', context: context('甲') }),
    context: async () => context('甲'),
    matter: async ({ path }) => ({ matter: { id: 'id-甲', name: '甲', path },
      proceedings: [{ proceeding_id: '1' }, { proceeding_id: '2' }],
      recent_artifacts: Array.from({ length: 6 }, () => artifact), final_artifacts: [artifact],
      authority_refs: [{ ...artifact, type: 'statute' }, { ...artifact, type: 'case' }] }),
  };
  const props = { remote, sessionId: 'navigation', useTabInfo: () => ({ tab: {
    actions: { openResource: (address) => opened.push(address) } } }) };
  const detailOf = (tree) => nodes(tree, (node) => node.type?.name === 'MatterDetail')[0];
  const renderDetail = (tree) => { const node = detailOf(tree); return harness.renderComponent(node.type, node.props); };
  const restore = async () => { harness.remount(); harness.render(props); await tick(); return harness.render(props); };
  harness.render(props); await tick(); let tree = harness.render(props);
  await button(tree, '切换案件').props.onClick(); tree = harness.render(props);
  await nodes(tree, (node) => node.type?.name === 'HoverRow')[0].props.onClick();
  tree = harness.render(props); paper(tree).props.onMaterials();
  tree = harness.render(props); let detail = renderDetail(tree);
  nodes(detail, (node) => node.type?.name === 'Collapsible')[1].props.onToggle();
  const recent = nodes(renderDetail(tree), (node) => node.type?.name === 'Collapsible')[0];
  nodes(recent, (node) => node.type?.name === 'HoverRow')[0].props.onClick();
  detail = renderDetail(tree);
  nodes(detail, (node) => node.type?.name === 'ArtifactRow')[0].props.onOpen(artifact.path);
  tree = await restore(); detail = renderDetail(tree);
  assert.equal(detailOf(tree).props.initialPage, 'main');
  assert.equal(nodes(detail, (node) => node.type?.name === 'Collapsible')[1].props.open, true);
  assert.equal(nodes(detail, (node) => node.type?.name === 'ArtifactRow').length, 6);
  for (const [index, page] of [[0, 'final'], [1, 'statute'], [2, 'case']]) {
    nodes(detail, (node) => node.type?.name === 'NavRow')[index].props.onClick();
    tree = harness.render(props); detail = renderDetail(tree);
    nodes(detail, (node) => node.type?.name === 'ArtifactRow')[0].props.onOpen(artifact.path);
    tree = await restore(); detail = renderDetail(tree);
    assert.equal(detailOf(tree).props.initialPage, page);
    assert.equal(nodes(detail, (node) => node.type?.name === 'PageHead')[0].props.title,
      { final: '已定稿', statute: '本案法条', case: '参考案例' }[page]);
    nodes(detail, (node) => node.type?.name === 'PageHead')[0].props.onBack();
    tree = harness.render(props); detail = renderDetail(tree);
  }
  assert.equal(opened.length, 4);
  harness.remount(); harness.render({ ...props, sessionId: 'other' }); await tick();
  assert.equal(detailOf(harness.render({ ...props, sessionId: 'other' })), undefined);
  tree = await restore(); assert.ok(detailOf(tree));
  detailOf(tree).props.onBack(); harness.render(props);
  tree = await restore(); assert.equal(detailOf(tree), undefined);
  assert.equal(paper(tree), undefined, '资料返回案件列表，重挂载不复活详情');
  harness.dispose();
});


test('办案经验按当前文档读取关联依据，点选与返回均可达', async () => {
  const harness = await clientHarness();
  const data = { metadata: { title: '办案经验', origin: {} }, body: '经验正文',
    authorities: [{ id: 'a1', title: '关联依据', type: 'statute', locator: '第一条' }] };
  let tree = harness.renderComponent(harness.helpers.PracticeDetail, { data });
  assert.equal(nodes(tree, (node) => node.type?.name === 'PageHead')[0].props.title, '办案经验');
  nodes(tree, (node) => node.type?.name === 'HoverRow')[0].props.onClick();
  tree = harness.renderComponent(harness.helpers.PracticeDetail, { data });
  const head = nodes(tree, (node) => node.type?.name === 'PageHead')[0];
  assert.equal(head.props.title, '关联依据');
  head.props.onBack();
  tree = harness.renderComponent(harness.helpers.PracticeDetail, { data });
  assert.equal(nodes(tree, (node) => node.type?.name === 'PageHead')[0].props.title, '办案经验');
  harness.dispose();
});

test('行高按对象类型内联生效：导航行 30、案件行 48、其余 48', async () => {
  const harness = await clientHarness();
  const { HoverRow } = harness.helpers;
  // 2.0 §3.3 / §6.4 的行高必须通过内联样式下发：CSS 的 min-height 压不过内联样式，
  // 写在内联里才是真实生效的（改前 CSS 写了 40/64，实际渲染全是 56，已用预览 HTML 核对）。
  assert.equal(HoverRow({ kind: 'nav', children: 'x' }).props.style.minHeight, 30);
  assert.equal(HoverRow({ kind: 'case', children: 'x' }).props.style.minHeight, 48);
  assert.equal(HoverRow({ kind: 'practice', children: 'x' }).props.style.minHeight, 48);
  assert.equal(HoverRow({ children: 'x' }).props.style.minHeight, 48);
  // 2.0 §5.1：选中只改字重（500/400）与背景，不改尺寸与文字坐标。
  const plain = HoverRow({ children: 'x' }).props.style;
  const selected = HoverRow({ selected: true, children: 'x' }).props.style;
  assert.equal(plain.fontWeight, 400);
  assert.equal(selected.fontWeight, 500);
  assert.equal(plain.minHeight, selected.minHeight);
  assert.equal(plain.paddingBlock, selected.paddingBlock);
  harness.dispose();
});


test('上下文不重复案件标题；公共 Shell 与正文滚动区分离', async () => {
  const harness = await clientHarness();
  const tree = harness.renderComponent(harness.helpers.ContextDetail, {
    context: context('布局案'), sub: 'issues', onSub() {}, onBack() {}, onOpenMatter() {},
  });
  assert.equal(nodes(tree, (node) => node.type === 'h2').length, 0);
  assert.ok(button(tree, '← 案件资料'));
  assert.ok(button(tree, '律师工作底稿 ›'));
  const panel = harness.render({ remote: { workspace: async () => ({ matters: [] }), followSession: async () => ({ status: 'missing' }) },
    sessionId: 'layout', useTabInfo: () => ({ tab: {} }) });
  assert.equal(panel.props.className, 'cb-panel cb-workspace');
  assert.equal(panel.props.style.overflow, 'hidden');
  assert.equal(nodes(panel, node => node.props?.className === 'cb-workspace-shell').length, 1);
  assert.equal(nodes(panel, node => node.props?.className === 'cb-scroll-body').length, 1);
  harness.dispose();
});


test('上下文使用同一案件详情的阶段与身份，切换案件不串元信息', async () => {
  const harness = await clientHarness();
  const remote = { workspace: async () => ({ matters: [] }),
    followSession: async () => ({ status: 'ready', context: context('元信息') }),
    matter: async ({ path }) => ({ matter: { id: 'id-元信息', path, stage: 'unknown', role: 'appellant' } }) };
  const props = { remote, sessionId: 'metadata', useTabInfo: () => ({ tab: {} }) };
  harness.render(props); await tick(); await tick();
  const tree = harness.render(props);
  const meta = nodes(tree, node => node.props?.className === 'cb-current-meta')[0];
  assert.ok(meta);
  assert.equal(meta.props.children, '阶段待确认 · 上诉人');
  harness.dispose();
});


test('紧凑筛选菜单支持箭头确认和 Escape，选择不触发案件写入', async () => {
  const harness = await clientHarness();
  let value = 'all';
  const props = { label: '测试筛选', value, options: [['all', '全部'], ['verified', '已核验']], onChange: next => { value = next; } };
  let tree = harness.renderComponent(harness.helpers.FilterSelect, props);
  const trigger = nodes(tree, node => node.props?.['aria-haspopup'] === 'listbox')[0];
  trigger.props.ref.current = { getBoundingClientRect: () => ({ left: 16, top: 100, bottom: 136, width: 180 }), focus() {} };
  trigger.props.onClick();
  tree = harness.renderComponent(harness.helpers.FilterSelect, props);
  assert.equal(nodes(tree, node => node.props?.role === 'listbox').length, 1);
  const box = nodes(tree, node => node.props?.role === 'listbox')[0];
  assert.ok(nodes(tree, node => node.props?.id === box.props['aria-activedescendant']).length === 1);
  tree.props.onKeyDown({ key: 'ArrowDown', preventDefault() {} });
  tree = harness.renderComponent(harness.helpers.FilterSelect, props);
  tree.props.onKeyDown({ key: 'Enter', preventDefault() {} });
  assert.equal(value, 'verified');
  tree = harness.renderComponent(harness.helpers.FilterSelect, { ...props, value });
  assert.equal(nodes(tree, node => node.props?.role === 'listbox').length, 0);
  nodes(tree, node => node.props?.['aria-haspopup'] === 'listbox')[0].props.onClick();
  tree = harness.renderComponent(harness.helpers.FilterSelect, { ...props, value });
  tree.props.onKeyDown({ key: 'Escape', preventDefault() {} });
  tree = harness.renderComponent(harness.helpers.FilterSelect, { ...props, value });
  assert.equal(nodes(tree, node => node.props?.role === 'listbox').length, 0);
  assert.equal(value, 'verified');
  harness.dispose();
});

test('案件列表小字：真实 type/role 渲染为「案件类型 · 我方立场」', async () => {
  const harness = await clientHarness();
  // 取真实工作区 5 案的 type/role 取值（litigation/bankruptcy/non-litigation × plaintiff/appellant/administrator/debtor）。
  const remote = {
    workspace: async () => ({ matter_count: 3, matters: [
      { name: '甲案', path: '/root/甲', status: 'ok', type: 'litigation', role: 'plaintiff' },
      { name: '乙案', path: '/root/乙', status: 'ok', type: 'bankruptcy', role: 'administrator' },
      { name: '丙案', path: '/root/丙', status: 'ok', type: 'non-litigation', role: 'debtor' }] }),
    followSession: async () => ({ status: 'missing', cwd: '/root', source: 'workspace' }),
    context: async () => context('甲'), matter: async () => ({ matter: { id: 'id-甲', path: '/root/甲' }, recent_artifacts: [] }),
  };
  const props = { remote, sessionId: 's1', useTabInfo: () => ({ tab: {} }) };
  harness.render(props); await tick();
  const tree = harness.render(props);
  const texts = [];
  nodes(tree, (node) => { if (typeof node.props?.children === 'string') texts.push(node.props.children); return false; });
  for (const expected of ['诉讼 · 原告', '破产 · 管理人', '非诉 · 债务人']) {
    assert.ok(texts.includes(expected), `案件行缺少统一小字「${expected}」；实际文本：${JSON.stringify(texts)}`);
  }
  assert.ok(!texts.some((text) => /阶段|最近：|个关联案件/.test(text)),
    `案件行不得再渲染阶段/最近成果/关联案件数；实际文本：${JSON.stringify(texts)}`);
  harness.dispose();
});

test('争点搜索匹配标题与编号，清空恢复列表', async () => {
  const harness = await clientHarness();
  const data = { ...context('搜索'), issues: [{ issue_id: 'ISS-0001', title: '借款性质' }, { issue_id: 'ISS-0002', title: '工程款清偿' }] };
  const props = { context: data, sub: 'issues', onSub() {}, onBack() {} };
  let tree = harness.renderComponent(harness.helpers.ContextDetail, props);
  let search = nodes(tree, node => node.props?.['aria-label'] === '搜索争点')[0];
  search.props.onChange({ target: { value: '工程款' } });
  tree = harness.renderComponent(harness.helpers.ContextDetail, props);
  assert.equal(nodes(tree, node => node.type?.name === 'HoverRow').length, 1);
  search = nodes(tree, node => node.props?.['aria-label'] === '搜索争点')[0];
  search.props.onChange({ target: { value: 'ISS-0001' } });
  tree = harness.renderComponent(harness.helpers.ContextDetail, props);
  assert.equal(nodes(tree, node => node.type?.name === 'HoverRow').length, 1);
  nodes(tree, node => node.props?.['aria-label'] === '搜索争点')[0].props.onChange({ target: { value: '' } });
  tree = harness.renderComponent(harness.helpers.ContextDetail, props);
  assert.equal(nodes(tree, node => node.type?.name === 'HoverRow').length, 2);
  harness.dispose();
});


const collaborationView = () => ({status:'ready',path:'00-律师工作底稿.md',matter_id:'virtual',document_hash:'d1',state_hash:'s1',documents:[{path:'00-律师工作底稿.md'}],blocks:[{id:'issues.ISS-0001.position',module:'issues',label:'当前判断',heading:'当前判断',text:'甲。\n\n乙。',kind:'body'}],tasks:[],hidden:[],candidates:[],requests:[],history:[],links:[]});
test('未建立底稿的空状态注入底稿样式，动作是次级按钮并可进入案件资料', async () => {
  const harness = await clientHarness(); let opened = 0;
  const props = { remote: { workpaperRead: async () => ({ status: 'missing' }) }, matterPath: '/virtual', sessionId: 'empty', scope: 'empty',
    openFile() {}, onMaterials() { opened++; } };
  try {
    harness.renderComponent(harness.helpers.WorkpaperView, props); await tick();
    const tree = harness.renderComponent(harness.helpers.WorkpaperView, props);
    // 这一支不经过正文视图，样式必须自带：漏注入时按钮退回宿主原生方框（用户 2026-10-22 截图）。
    const style = nodes(tree, (node) => node.type === 'style')[0];
    assert.ok(style, '空状态必须注入 WPCSS');
    assert.match(style.props.children, /\.cbw button\{/);
    assert.match(style.props.children, /\.cbw-empty\{/);
    assert.equal(nodes(tree, (node) => node.props.className === 'cbw-reading').length, 1);
    assert.equal(nodes(tree, (node) => node.props.className === 'cbw-empty').length, 1);
    assert.match(nodes(tree, (node) => node.props.className === 'cbw-emptytext')[0].props.children, /尚未建立律师工作底稿/);
    const action = button(tree, '查看案件资料');
    assert.ok(action);
    assert.equal(action.props.type, 'button');
    assert.equal(action.props.style.border, '1px solid var(--dsw-alias-border-l3, #0000001f)');
    action.props.onClick(); assert.equal(opened, 1);
  } finally { harness.dispose(); }
});
test('底稿编辑冲突保留草稿，比较后的保存使用最新基线', async () => {
  const harness=await clientHarness(); let view=collaborationView(), sent;
  const remote={workpaperRead:async()=>view, workpaperEdit:async({payload})=>{sent=payload;return {status:'conflict',current:{...view,document_hash:'d2',blocks:[{...view.blocks[0],text:'外部改动。'}]},message:'文件变化'};}};
  const props={remote,matterPath:'/virtual',sessionId:'edit',scope:'edit',openFile(){}};
  harness.renderComponent(harness.helpers.WorkpaperView,props);await tick();let tree=harness.renderComponent(harness.helpers.WorkpaperView,props);
  button(tree,'编辑').props.onClick();tree=harness.renderComponent(harness.helpers.WorkpaperView,props);
  nodes(tree,n=>n.type==='textarea')[0].props.onChange({target:{value:'律师草稿。'}});tree=harness.renderComponent(harness.helpers.WorkpaperView,props);
  await button(tree,'保存修改').props.onClick();tree=harness.renderComponent(harness.helpers.WorkpaperView,props);
  assert.equal(nodes(tree,n=>n.type==='textarea'&&n.props['aria-label']==='合并后的内容')[0].props.value,'律师草稿。');
  remote.workpaperEdit=async({payload})=>{sent=payload;return {status:'saved',current:{...view,document_hash:'d3'}};};
  await button(tree,'采用比较后的内容').props.onClick();assert.equal(sent.document_hash,'d2');assert.equal(sent.text,'律师草稿。');harness.dispose();
});
test('两段AI候选逐段采用，基线更新后剩余段仍可操作', async () => {
  const harness=await clientHarness();let view=collaborationView();view.candidates=[{candidate_id:'c1',block_id:view.blocks[0].id,base_text:view.blocks[0].text,text:'甲改。\n\n乙改。',instruction:'修改两段'}];let sent=[];
  const remote={workpaperRead:async()=>view,workpaperDecide:async({payload})=>{sent.push(payload);view={...view,blocks:[{...view.blocks[0],text:payload.text}],candidates:payload.complete?[]:[{...view.candidates[0],base_text:payload.text,text:payload.candidate_text}]};return {status:'saved',current:view};}};
  const props={remote,matterPath:'/virtual',sessionId:'ai',scope:'ai',openFile(){}};
  harness.renderComponent(harness.helpers.WorkpaperView,props);await tick();let tree=harness.renderComponent(harness.helpers.WorkpaperView,props);
  let adopt=nodes(tree,n=>n.type==='button'&&n.props.children==='采用此段');assert.equal(adopt.length,2);nodes(tree,n=>n.type==='textarea')[0].props.onChange({target:{value:'甲手改。'}});tree=harness.renderComponent(harness.helpers.WorkpaperView,props);
  nodes(tree,n=>n.type==='button'&&n.props.children==='采用此段')[0].props.onClick();await tick();
  tree=harness.renderComponent(harness.helpers.WorkpaperView,props);adopt=nodes(tree,n=>n.type==='button'&&n.props.children==='采用此段');assert.equal(adopt.length,1);adopt[0].props.onClick();await tick();
  assert.equal(sent[1].text,'甲手改。\n\n乙改。');assert.equal(sent[1].complete,true);harness.dispose();
});
test('新宿主跟随案件默认进入律师底稿', async () => {
  const harness=await clientHarness();const remote={workspace:async()=>({matters:[]}),followSession:async()=>({status:'ready',context:context('主视图')}),matter:async()=>({matter:context('主视图').matter}),workpaperRead:async()=>collaborationView()};
  const props={remote,sessionId:'primary-workpaper',useTabInfo:()=>({tab:{}})};
  harness.render(props);await tick();const tree=harness.render(props);assert.equal(paper(tree).props.matterPath,'/root/主视图');harness.dispose();
});


test('首页无入口Tab，案内并列底稿与资料；旧上下文组件保留三Tab', async () => {
  const harness=await clientHarness(), base={tab:'cases',onChoose(){},onRefresh(){},follow:{},onReset(){},onPick(){}};
  for (const props of [base,{...base,materialActive:true},{...base,workpaperActive:true}]) {
    const tree=harness.helpers.WorkspaceShell(props);
    assert.equal(nodes(tree,n=>n.props.role==='tab').length,props.materialActive || props.workpaperActive ? 2 : 0);
    assert.equal(button(tree,'办案经验'),undefined);assert.equal(button(tree,'案件上下文'),undefined);
  }
  let sub='issues';const tree=harness.helpers.WorkspaceShell({...base,contextActive:true,context:context('布局'),sub,onSub:value=>{sub=value;}});
  const headings=nodes(tree,n=>n.type==='h3');assert.equal(headings[0].props.children,'案件上下文');
  const tabs=nodes(tree,n=>n.props.role==='tab');assert.equal(tabs.length,3);assert.equal(tabs[0].props.children,'事实 0');
  const root=tree.props.children;assert.equal(root[0].props.children[0].type,'h3');assert.equal(root[1].type,'details');assert.equal(root[3].props.role,'tablist');
  tabs[2].props.onClick();assert.equal(sub,'pending');harness.dispose();
});
test('旧上下文返回资料，资料返回列表；顶部入口并列切换', async () => {
  const harness=await clientHarness();const remote={workspace:async()=>({matters:[{name:'层级',path:'/root/层级',status:'ok'}]}),followSession:async()=>({status:'missing'}),context:async()=>context('层级'),matter:async()=>({matter:context('层级').matter,recent_artifacts:[]})};
  const props={remote,sessionId:'hierarchy',useTabInfo:()=>({tab:{}})};
  harness.render(props);await tick();let tree=harness.render(props);
  await nodes(tree,n=>n.type?.name==='HoverRow')[0].props.onClick();tree=harness.render(props);paper(tree).props.onMaterials();tree=harness.render(props);
  let materials=nodes(tree,n=>n.type?.name==='MatterDetail')[0];materials.props.onContext();await tick();tree=harness.render(props);
  assert.ok(body(tree));body(tree).props.onBack();await tick();tree=harness.render(props);
  materials=nodes(tree,n=>n.type?.name==='MatterDetail')[0];assert.equal(materials.props.initialPage,'main');button(tree,'律师工作底稿').props.onClick();tree=harness.render(props);assert.ok(paper(tree));button(tree,'案件资料').props.onClick();tree=harness.render(props);materials=nodes(tree,n=>n.type?.name==='MatterDetail')[0];materials.props.onBack();tree=harness.render(props);assert.equal(paper(tree),undefined);assert.ok(nodes(tree,n=>n.type?.name==='HoverRow').length);harness.dispose();
});


test('修改记录可点击当前Tab退出并恢复正文阅读位置', async () => {
  const harness=await clientHarness();const view=collaborationView();view.history=[{kind:'task',at:'测试记录时间'}];
  const props={remote:{workpaperRead:async()=>view},matterPath:'/virtual',sessionId:'history-current',scope:'history-current',openFile(){}};
  const render=()=>harness.renderComponent(harness.helpers.WorkpaperView,props);
  render();await tick();let tree=render();
  const reading=nodes(tree,n=>n.props.className==='cbw-reading')[0].props.ref;reading.current={scrollTop:264};
  button(tree,'修改记录').props.onClick();tree=render();assert.equal(reading.current.scrollTop,0);
  assert.equal(nodes(tree,n=>n.props.role==='tab'&&n.props['aria-selected']).length,0);
  nodes(tree,n=>n.props.role==='tab'&&n.props.children==='争议焦点')[0].props.onClick();tree=render();
  assert.equal(reading.current.scrollTop,264);assert.ok(button(tree,'修改记录'));assert.equal(nodes(tree,n=>n.props.className==='cbw-history').length,0);harness.dispose();
});
test('修改记录可切其他Tab、键盘切换或显式返回，均不被锁定', async () => {
  const harness=await clientHarness(),view=collaborationView();view.history=[{kind:'task',at:'测试记录时间'}];
  const props={remote:{workpaperRead:async()=>view},matterPath:'/virtual',sessionId:'history-other',scope:'history-other',openFile(){}};
  const render=()=>harness.renderComponent(harness.helpers.WorkpaperView,props);
  render();await tick();let tree=render();button(tree,'修改记录').props.onClick();tree=render();
  nodes(tree,n=>n.props.role==='tab'&&n.props.children==='诉讼策略')[0].props.onClick();tree=render();
  assert.ok(button(tree,'修改记录'));assert.equal(nodes(tree,n=>n.type==='h3'&&n.props.children==='诉讼策略').length,1);
  button(tree,'修改记录').props.onClick();tree=render();button(tree,'返回底稿').props.onClick();tree=render();assert.ok(button(tree,'修改记录'));
  button(tree,'修改记录').props.onClick();tree=render();nodes(tree,n=>n.props.role==='tablist')[0].props.onKeyDown({key:'ArrowRight',preventDefault(){}});tree=render();
  assert.ok(button(tree,'修改记录'));assert.equal(nodes(tree,n=>n.type==='h3'&&n.props.children==='庭审准备').length,1);harness.dispose();
});

const findingView = () => {
  const view = collaborationView();
  view.blocks[0] = { ...view.blocks[0], id: 'issues.ISS-0001.facts', issue_refs: ['ISS-0001'] };
  view.candidates = [{ candidate_id: 'finding-1', kind: 'finding', block_id: view.blocks[0].id, issue_refs: ['ISS-0001'], fact_refs: ['FACT-0008'], text: '金额差异待核。\n\n也可能是部分履行，建议核实付款期间。' }];
  return view;
};

test('5.3 发现默认折叠，填写事项后只发原候选决定接口', async () => {
  const harness = await clientHarness(); let view = findingView(), decided;
  const calls = [];
  const props = { remote: { workpaperRead: async (args) => { calls.push(args); return view; }, workpaperDecide: async ({ payload }) => { decided = payload; view = { ...view, candidates: [] }; return { status: 'saved', current: view }; } }, matterPath: '/virtual', sessionId: 'finding', scope: 'finding', openFile() {} };
  const render = () => harness.renderComponent(harness.helpers.WorkpaperView, props);
  try {
    render(); await tick(); let tree = render();
    const detail = nodes(tree, n => n.type === 'details' && n.props.className === 'cbw-discovery')[0];
    assert.equal(detail.props.open, undefined); assert.equal(decided, undefined);
    assert.equal(calls[0].inspectSources, true);
    assert.equal(button(tree, '采纳为待办').props.disabled, true);
    nodes(tree, n => n.props['aria-label'] === '要登记的核实事项')[0].props.onChange({ target: { value: '核对80万元付款覆盖期间' } });
    tree = render(); await button(tree, '采纳为待办').props.onClick();
    assert.equal(decided.action, 'accept'); assert.equal(decided.text, '核对80万元付款覆盖期间');
    assert.equal(decided.candidate_id, 'finding-1'); assert.equal(decided.operation, undefined);
  } finally { harness.dispose(); }
});

test('5.3 检查疑点与继续研究插入当前会话，不自动采用', async () => {
  const harness = await clientHarness(), view = findingView(), sent = [], inserted = [];
  const props = { remote: { workpaperRead: async () => view, workpaperRequest: async ({ payload }) => { sent.push(payload); return { prompt: '本案实际请求' }; } }, inputActions: { captureInsertion: () => ({ revision: 1 }), insertText: text => { inserted.push(text); return true; } }, matterPath: '/virtual', sessionId: 'research53', scope: 'research53', openFile() {} };
  const render = () => harness.renderComponent(harness.helpers.WorkpaperView, props);
  try {
    render(); await tick(); let tree = render();
    await button(tree, '检查疑点').props.onClick(); assert.equal(sent[0].kind, 'finding');
    tree = render(); await button(tree, '继续研究').props.onClick();
    assert.equal(sent[1].kind, undefined); assert.deepEqual([...sent[1].fact_refs], ['FACT-0008']);
    assert.match(sent[1].instruction, /部分履行/); assert.equal(inserted.length, 2);
  } finally { harness.dispose(); }
});

test('5.3 发现过期只提示重新研究，不开启正文覆盖比较', async () => {
  const harness = await clientHarness(), view = findingView();
  const props = { remote: { workpaperRead: async () => view, workpaperDecide: async () => ({ status: 'stale', message: '分析依据已变化，请重新研究', current: view }) }, matterPath: '/virtual', sessionId: 'stale53', scope: 'stale53', openFile() {} };
  const render = () => harness.renderComponent(harness.helpers.WorkpaperView, props);
  try {
    render(); await tick(); let tree = render();
    nodes(tree, n => n.props['aria-label'] === '要登记的核实事项')[0].props.onChange({ target: { value: '核对期间' } });
    tree = render(); await button(tree, '采纳为待办').props.onClick(); tree = render();
    assert.equal(nodes(tree, n => n.props['aria-label'] === '合并后的内容').length, 0);
    assert.ok(nodes(tree, n => n.props.role === 'status' && JSON.stringify(n.props.children).includes('重新研究')).length);
  } finally { harness.dispose(); }
});

test('5.3 人工草稿跨卸载恢复并隔离会话，候选不能覆盖编辑中正文', async () => {
  const harness = await clientHarness(), view = collaborationView(); let decisions = 0;
  view.candidates = [{ candidate_id: 'edit-53', block_id: view.blocks[0].id, base_text: view.blocks[0].text, text: 'AI修改。' }];
  const props = { remote: { workpaperRead: async () => view, workpaperDecide: async () => { decisions++; return {}; } }, matterPath: '/virtual', sessionId: 'draft53', scope: 'draft53', openFile() {} };
  const render = (p = props) => harness.renderComponent(harness.helpers.WorkpaperView, p);
  try {
    render(); await tick(); let tree = render(); button(tree, '编辑').props.onClick(); tree = render();
    nodes(tree, n => n.type === 'textarea' && n.props['aria-label'] === '编辑当前判断')[0].props.onChange({ target: { value: '尚未保存的律师手稿' } });
    tree = render(); button(tree, '采用剩余段落').props.onClick(); assert.equal(decisions, 0);
    tree = render(); harness.remount(); render(); await tick(); tree = render();
    assert.equal(nodes(tree, n => n.props['aria-label'] === '编辑当前判断')[0].props.value, '尚未保存的律师手稿');
    harness.remount(); render({ ...props, sessionId: 'another', scope: 'another' }); await tick(); tree = render({ ...props, sessionId: 'another', scope: 'another' });
    assert.equal(nodes(tree, n => n.props['aria-label'] === '编辑当前判断').length, 0);
  } finally { harness.dispose(); }
});

test('5.3 来源页返回恢复原正文阅读位置', async () => {
  const harness = await clientHarness(), view = collaborationView();
  view.links = [{ label: '来源', target: '材料.md', path: '材料.md', kind: 'file' }];
  const props = { remote: { workpaperRead: async () => view, workpaperResource: async () => ({ kind: 'text', text: '虚构来源正文', path: '/virtual/材料.md', links: [] }) }, matterPath: '/virtual', sessionId: 'return53', scope: 'return53', openFile() {} };
  const render = () => harness.renderComponent(harness.helpers.WorkpaperView, props);
  try {
    render(); await tick(); let tree = render();
    const reading = nodes(tree, n => n.props.className === 'cbw-reading')[0].props.ref;
    reading.current = { scrollTop: 321 };
    await nodes(tree, n => n.type?.name === 'WorkpaperMarkdown')[0].props.onOpen(view.links[0]); tree = render();
    button(tree, '← 返回').props.onClick(); tree = render(); assert.equal(reading.current.scrollTop, 321);
  } finally { harness.dispose(); }
});

test('5.3.2 待办勾选立即完成，失败保持原状态，空结果可保存', async () => {
  const harness=await clientHarness();let view=collaborationView(), sent=[], fail=true;
  view.tasks=[{id:'TASK-0001',title:'虚构核实事项',done:false,result:'',source:''}];
  const remote={workpaperRead:async()=>view,workpaperEdit:async({payload})=>{
    sent.push(payload);if(fail)throw new Error('模拟保存失败');
    view={...view,document_hash:'d'+sent.length,tasks:[{...view.tasks[0],done:payload.status==='completed',...(Object.hasOwn(payload,'result')?{result:payload.result,source:payload.source}:{})}]};return{status:'saved',current:view};}};
  const props={remote,matterPath:'/virtual',sessionId:'quick-task',scope:'quick-task',openFile(){}};
  const render=()=>harness.renderComponent(harness.helpers.WorkpaperView,props);
  try {
    render();await tick();let tree=render();button(tree,'庭审准备').props.onClick();tree=render();
    const checkbox=()=>nodes(tree,n=>n.type==='input'&&n.props.type==='checkbox')[0];
    await checkbox().props.onChange();tree=render();assert.equal(checkbox().props.checked,false);assert.equal(nodes(tree,n=>n.type==='textarea').length,0);
    fail=false;await checkbox().props.onChange();tree=render();assert.equal(checkbox().props.checked,true);
    assert.equal(Object.hasOwn(sent[1],'result'),false);assert.equal(Object.hasOwn(sent[1],'source'),false);
    assert.ok(nodes(tree,n=>n.props.children==='已完成，未填写核实结果').length);
    button(tree,'补充结果').props.onClick();tree=render();assert.equal(nodes(tree,n=>n.props['aria-label']==='核实结果')[0].props.value,'');
    await button(tree,'保存结果').props.onClick();assert.equal(sent[2].result,'');assert.equal(sent[2].source,'');
    tree=render();await checkbox().props.onChange();tree=render();assert.equal(checkbox().props.checked,false);
  } finally {harness.dispose();}
});

test('5.3.2 旧上下文会话恢复到同案底稿，资料不再呈现上下文去向', async () => {
  const harness=await clientHarness();let current=context('旧视图');
  const remote={workspace:async()=>({matters:[{name:'旧视图',path:current.matter.path,status:'ok'}]}),followSession:async()=>({status:'ready',context:current}),context:async()=>current,matter:async()=>({matter:current.matter,recent_artifacts:[],authority_refs:[]})};
  const props={remote,sessionId:'legacy-context',useTabInfo:()=>({tab:{}})};
  try {
    harness.render(props);await tick();let tree=harness.render(props);assert.ok(body(tree));
    // 旧客户端会话记忆保留context，再启用新底稿能力进行重挂载。
    harness.remount();remote.workpaperRead=async()=>collaborationView();harness.render(props);await tick();tree=harness.render(props);
    assert.equal(paper(tree).props.matterPath,current.matter.path);assert.equal(body(tree),undefined);
    const entries=nodes(tree,n=>n.props.role==='tab'&&['律师工作底稿','案件资料'].includes(n.props.children));assert.equal(entries.length,2);
    button(tree,'案件资料').props.onClick();tree=harness.render(props);
    const detail=nodes(tree,n=>n.type?.name==='MatterDetail')[0];const materialTree=harness.renderComponent(detail.type,detail.props);
    assert.equal(nodes(materialTree,n=>n.type?.name==='NavRow'&&n.props.children==='案件上下文').length,0);
  } finally {harness.dispose();}
});

test('5.3.2 溢出箭头按实测边界显隐，点击只滚动不切模块', async () => {
  const harness=await clientHarness();let selected='overview',scroll=0;
  const props={module:selected,history:false,onSwitch:id=>{selected=id;}};
  try {
    let tree=harness.renderComponent(harness.helpers.WorkpaperTabs,props);
    const rail=nodes(tree,n=>n.props.className==='cbw-tabs')[0];
    const el={scrollLeft:0,scrollWidth:700,clientWidth:220,querySelector(){return null;},scrollBy({left}){scroll=left;}};
    rail.props.ref.current=el;rail.props.onScroll();tree=harness.renderComponent(harness.helpers.WorkpaperTabs,props);
    assert.equal(nodes(tree,n=>n.props['aria-label']==='向左滚动底稿标签').length,0);
    nodes(tree,n=>n.props['aria-label']==='向右滚动底稿标签')[0].props.onClick();assert.ok(scroll>0);assert.equal(selected,'overview');
    el.scrollLeft=480;nodes(tree,n=>n.props.className==='cbw-tabs')[0].props.onScroll();tree=harness.renderComponent(harness.helpers.WorkpaperTabs,props);
    assert.equal(nodes(tree,n=>n.props['aria-label']==='向右滚动底稿标签').length,0);assert.equal(nodes(tree,n=>n.props['aria-label']==='向左滚动底稿标签').length,1);
    el.scrollWidth=el.clientWidth;el.scrollLeft=0;nodes(tree,n=>n.props.className==='cbw-tabs')[0].props.onScroll();tree=harness.renderComponent(harness.helpers.WorkpaperTabs,props);
    assert.equal(nodes(tree,n=>n.props.className==='cbw-tab-arrow cb-quiet-nav').length,0);
  } finally {harness.dispose();}
});

test('融合模式 ProjectCase 切到 workpaper 无 TDZ 崩溃且内联 onDashboard 不触发重复循环', async () => {
  const harness = await clientHarness();
  let calls = 0, lastDash;
  const remote = {
    project: async ({ action }) => {
      if (action === 'state') return { ok: true, value: { version: 'v1', matter: { matterId: 'M-1', name: '示例案', path: '/root/M-1', role: 'plaintiff', stage: 'second-instance' }, sessionId: 's1' } };
      if (action === 'summary') return { ok: true, value: { proceedings: 1, facts: 2, issues: 1, pending_open: 1, pending_items: [{ id: 'P-1', title: '核对回单' }], next_event: null, recent_artifacts: [] } };
      if (action === 'context') return { ok: true, value: context('示例案') };
      if (action === 'workpaperRead') return { ok: true, value: { status: 'ready', path: 'w.md', matter_id: 'M-1', document_hash: 'h', state_hash: 's', documents: [], blocks: [{ id: 'issues.ISS-0001.title', module: 'issues', kind: 'issue_title', heading: '1. 测试争点 (ISS-0001)', issue_refs: ['ISS-0001'], text: '' }, { id: 'issues.ISS-0001.position', module: 'issues', label: '当前判断', text: '判断正文' }], tasks: [], hidden: [], history: [], links: [] } };
      return { ok: true, value: {} };
    },
  };
  try {
    const base = { remote, workspaceId: 'w1', projectId: 'p1', sessionId: 's1', embeddedHeader: true, onLinked() {}, navigate() {}, openFile() {} };
    // 每次渲染都传入新函数引用，验证不会因内联回调造成 effect 死循环。
    harness.renderComponent(harness.helpers.ProjectCase, { ...base, page: 'command', onDashboard: (d) => { calls++; lastDash = d; } });
    await tick();
    // 第二轮 render 拿到 state 后才会发起 summary；第三轮 render 收到 summary 结果并上报 onDashboard。
    harness.renderComponent(harness.helpers.ProjectCase, { ...base, page: 'command', onDashboard: (d) => { calls++; lastDash = d; } });
    await tick();
    const afterCmd = harness.renderComponent(harness.helpers.ProjectCase, { ...base, page: 'command', onDashboard: (d) => { calls++; lastDash = d; } });
    await tick();
    assert.equal(lastDash?.pendingOpenCount, 1);
    assert.ok(afterCmd);
    const beforePaper = calls;
    const paperTree = harness.renderComponent(harness.helpers.ProjectCase, { ...base, page: 'workpaper', onDashboard: (d) => { calls++; lastDash = d; } });
    await tick();
    const paperTree2 = harness.renderComponent(harness.helpers.ProjectCase, { ...base, page: 'workpaper', onDashboard: (d) => { calls++; lastDash = d; } });
    assert.ok(nodes(paperTree2, (n) => n.type?.name === 'WorkpaperView').length === 1, 'workpaper 页应正常挂载 WorkpaperView');
    assert.ok(!JSON.stringify(paperTree).includes('案件工作台显示失败'));
    // 再次用全新内联引用重渲染，不应再触发 onDashboard。
    harness.renderComponent(harness.helpers.ProjectCase, { ...base, page: 'workpaper', onDashboard: (d) => { calls++; lastDash = d; } });
    assert.equal(calls - beforePaper, 0, '仅变更 onDashboard 函数引用不得重新触发上报');
  } finally { harness.dispose(); }
});

test('融合模式 WorkpaperView 折叠目录后只渲染 1 枚展开目录按钮', async () => {
  const harness = await clientHarness();
  const remote = {
    workpaperRead: async () => ({
      ok: true,
      value: {
        status: 'ready', path: 'w.md', matter_id: 'M-1', document_hash: 'h', state_hash: 's', documents: [],
        blocks: [
          { id: 'issues.ISS-0001.title', module: 'issues', kind: 'issue_title', heading: '1. 测试争点 (ISS-0001)', issue_refs: ['ISS-0001'], text: '' },
          { id: 'issues.ISS-0001.position', module: 'issues', label: '(1) 当前判断', text: '判断正文' },
        ],
        tasks: [], hidden: [], history: [], links: [],
      },
    }),
  };
  const integrated = { context: context('示例案'), related() {}, quote() {} };
  try {
    harness.renderComponent(harness.helpers.WorkpaperView, { integrated, remote, sessionId: 's1', matterPath: '/root/M-1', scope: 'test-fold', openFile() {}, onMaterials() {} });
    await tick();
    let tree = harness.renderComponent(harness.helpers.WorkpaperView, { integrated, remote, sessionId: 's1', matterPath: '/root/M-1', scope: 'test-fold', openFile() {}, onMaterials() {} });
    const foldBtns = nodes(tree, (n) => n.props?.className === 'cb-rail-toggle');
    assert.equal(foldBtns.length, 1);
    assert.equal(foldBtns[0].props['aria-label'], '收起目录');
    foldBtns[0].props.onClick();
    tree = harness.renderComponent(harness.helpers.WorkpaperView, { integrated, remote, sessionId: 's1', matterPath: '/root/M-1', scope: 'test-fold', openFile() {}, onMaterials() {} });
    const expandBtns = nodes(tree, (n) => n.props?.className === 'cb-rail-toggle');
    assert.equal(expandBtns.length, 1, '折叠目录后不应重复渲染顶部工具条中的展开按钮');
    assert.equal(expandBtns[0].props['aria-label'], '展开目录');
  } finally { harness.dispose(); }
});

test('融合模式底稿无案件资料降级入口、无待办不显示待核0，争点详情在原地抽屉展示', async () => {
  const harness = await clientHarness();
  const remote = {
    workpaperRead: async () => ({
      ok: true,
      value: {
        status: 'ready', path: 'w.md', matter_id: 'M-1', document_hash: 'h', state_hash: 's', documents: [],
        blocks: [
          { id: 'issues.ISS-0001.title', module: 'issues', kind: 'issue_title', heading: '1. 测试争点 (ISS-0001)', issue_refs: ['ISS-0001'], text: '' },
          { id: 'issues.ISS-0001.position', module: 'issues', label: '(1) 当前判断', text: '判断正文' },
        ],
        tasks: [], hidden: [], history: [], links: [],
      },
    }),
  };
  const ctx = {
    matter: { id: 'M-1', name: '示例案', path: '/root/M-1' },
    state_hash: 'a'.repeat(64),
    issues: [{ issue_id: 'ISS-0001', title: '测试争点', status: 'active', note: '示例办案备注', fact_refs: [] }],
    facts: [],
    pending_items: [],
  };
  const integrated = { context: ctx, related() { throw new Error('不应整页跳转 related'); }, quote() {} };
  try {
    harness.renderComponent(harness.helpers.WorkpaperView, { integrated, remote, sessionId: 's1', matterPath: '/root/M-1', scope: 'test-drawer', openFile() {}, onMaterials() {} });
    await tick();
    let tree = harness.renderComponent(harness.helpers.WorkpaperView, { integrated, remote, sessionId: 's1', matterPath: '/root/M-1', scope: 'test-drawer', openFile() {}, onMaterials() {} });
    const text = JSON.stringify(tree);
    assert.ok(!text.includes('案件资料'), '无文件链接时不应再渲染案件资料降级按钮');
    assert.ok(!text.includes('待核事项 0'), '无关联待办时不应渲染待核事项 0');
    const detailBtn = nodes(tree, (n) => n.type === 'button' && Array.isArray(n.props?.children) && n.props.children.includes('争点详情'))[0];
    assert.ok(detailBtn, '应提供争点详情按钮');
    detailBtn.props.onClick();
    tree = harness.renderComponent(harness.helpers.WorkpaperView, { integrated, remote, sessionId: 's1', matterPath: '/root/M-1', scope: 'test-drawer', openFile() {}, onMaterials() {} });
    assert.equal(nodes(tree, (n) => n.props?.className === 'cb-drawer').length, 1, '应打开原地右侧抽屉');
    assert.ok(JSON.stringify(tree).includes('示例办案备注'), '抽屉应直接展示当前争点详情与办案备注');
    assert.ok(!JSON.stringify(tree).includes('搜索争点'), '不应先跳一遍搜索列表');
  } finally { harness.dispose(); }
});

test('融合模式 openIssues 弹出居中争点引用弹层而非切入 ContextDetail', async () => {
  const harness = await clientHarness();
  let dash;
  const remote = {
    project: async ({ action }) => {
      if (action === 'state') return { ok: true, value: { version: 'v1', matter: { matterId: 'M-1', name: '示例案', path: '/root/M-1', role: 'plaintiff', stage: 'second-instance' }, sessionId: 's1' } };
      if (action === 'summary') return { ok: true, value: { proceedings: 1, facts: 0, issues: 1, pending_open: 0, pending_items: [], next_event: null, recent_artifacts: [] } };
      if (action === 'context') return { ok: true, value: context('示例案') };
      return { ok: true, value: {} };
    },
  };
  try {
    const base = { remote, workspaceId: 'w1', projectId: 'p1', sessionId: 's1', embeddedHeader: true, onLinked() {}, navigate() {}, openFile() {}, onDashboard: (d) => { if (d) dash = d; } };
    harness.renderComponent(harness.helpers.ProjectCase, { ...base, page: 'sessions' });
    await tick();
    harness.renderComponent(harness.helpers.ProjectCase, { ...base, page: 'sessions' });
    await tick();
    harness.renderComponent(harness.helpers.ProjectCase, { ...base, page: 'sessions' });
    assert.ok(dash?.openIssues);
    assert.equal(dash.openMaterials, undefined, '不再上报 openMaterials');
    assert.equal(dash.openOverview, undefined, '不再上报 openOverview');
    dash.openIssues();
    await tick();
    const tree = harness.renderComponent(harness.helpers.ProjectCase, { ...base, page: 'sessions' });
    assert.equal(nodes(tree, (n) => n.props?.className === 'cb-picker-modal').length, 1, '应弹出居中争点速选弹层');
    assert.equal(nodes(tree, (n) => n.type?.name === 'ContextDetail').length, 0, '不得整页跳入旧 ContextDetail');
  } finally { harness.dispose(); }
});

test('融合模式时间线空结构化事实隐藏事实核验清单，有数据时展示并打开抽屉，遮罩去模糊且返回按钮贴合文字', async () => {
  const harness = await clientHarness();
  const remote = {
    workpaperRead: async () => ({
      ok: true,
      value: {
        status: 'ready', path: 'w.md', matter_id: 'M-1', document_hash: 'h', state_hash: 's', documents: [],
        blocks: [{ id: 'timeline.main', module: 'timeline', label: '事实与时间线', text: '已有事实表格' }],
        tasks: [], hidden: [], history: [], links: [],
      },
    }),
  };
  const emptyCtx = { matter: { id: 'M-1', name: '示例案', path: '/root/M-1' }, state_hash: 'a'.repeat(64), issues: [], facts: [], pending_items: [] };
  const richCtx = { ...emptyCtx, facts: [{ fact_id: 'FACT-0001', text: '合同签署日', kind: 'material_record', verification: { status: 'verified' } }] };
  try {
    harness.renderComponent(harness.helpers.WorkpaperView, { integrated: { context: emptyCtx, related() {}, quote() {} }, remote, sessionId: 's1', matterPath: '/root/M-1', scope: 'test-tl-empty', openFile() {}, onMaterials() {} });
    await tick();
    let tree = harness.renderComponent(harness.helpers.WorkpaperView, { integrated: { context: emptyCtx, related() {}, quote() {} }, remote, sessionId: 's1', matterPath: '/root/M-1', scope: 'test-tl-empty', openFile() {}, onMaterials() {} });
    const tlNav = nodes(tree, (n) => typeof n.type === 'function' && n.type.name === 'PaperRail')[0];
    assert.ok(tlNav);
    tlNav.props.switchModule('timeline');
    tree = harness.renderComponent(harness.helpers.WorkpaperView, { integrated: { context: emptyCtx, related() {}, quote() {} }, remote, sessionId: 's1', matterPath: '/root/M-1', scope: 'test-tl-empty', openFile() {}, onMaterials() {} });
    assert.ok(!JSON.stringify(tree).includes('事实清单'), '无结构化事实时不显示事实清单按钮');
    assert.ok(!JSON.stringify(tree).includes('事实核验清单'), '无结构化事实时不显示事实核验清单按钮');
    const styleTexts = nodes(tree, (n) => n.type === 'style').map((n) => String(n.props?.children || '')).join('\n');
    assert.ok(!styleTexts.includes('backdrop-filter:blur'), '抽屉与弹层遮罩不应使用全窗模糊');

    const panelTree = harness.renderComponent(harness.helpers.PanelStyles, {});
    const panelCss = String(panelTree.props?.children || '');
    assert.ok(panelCss.includes('.cb-panel > button { align-self:flex-start; width:fit-content; }'), '直接挂在 .cb-panel 下的返回按钮应贴合文字宽度');

    harness.renderComponent(harness.helpers.WorkpaperView, { integrated: { context: richCtx, related() {}, quote() {} }, remote, sessionId: 's1', matterPath: '/root/M-1', scope: 'test-tl-rich', openFile() {}, onMaterials() {} });
    await tick();
    let richTree = harness.renderComponent(harness.helpers.WorkpaperView, { integrated: { context: richCtx, related() {}, quote() {} }, remote, sessionId: 's1', matterPath: '/root/M-1', scope: 'test-tl-rich', openFile() {}, onMaterials() {} });
    const tlNavRich = nodes(richTree, (n) => typeof n.type === 'function' && n.type.name === 'PaperRail')[0];
    assert.ok(tlNavRich);
    tlNavRich.props.switchModule('timeline');
    richTree = harness.renderComponent(harness.helpers.WorkpaperView, { integrated: { context: richCtx, related() {}, quote() {} }, remote, sessionId: 's1', matterPath: '/root/M-1', scope: 'test-tl-rich', openFile() {}, onMaterials() {} });
    const factBtn = nodes(richTree, (n) => n.type === 'button' && JSON.stringify(n.props?.children).includes('事实核验清单 1'))[0];
    assert.ok(factBtn, '存在结构化事实时显示事实核验清单 1');
    factBtn.props.onClick();
    richTree = harness.renderComponent(harness.helpers.WorkpaperView, { integrated: { context: richCtx, related() {}, quote() {} }, remote, sessionId: 's1', matterPath: '/root/M-1', scope: 'test-tl-rich', openFile() {}, onMaterials() {} });
    const drawer = nodes(richTree, (n) => n.props?.className === 'cb-drawer')[0];
    assert.ok(drawer);
    assert.equal(drawer.props['aria-label'], '事实核验清单');
    assert.ok(JSON.stringify(drawer).includes('合同签署日'));
  } finally { harness.dispose(); }
});
