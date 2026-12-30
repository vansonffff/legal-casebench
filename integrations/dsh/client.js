// CaseBench 律师底稿协作侧栏：分块编辑与MD双向同步，所有文件写入由Core事务处理。
//
// 视觉遵循 DSH/docs/DSH-PLUGIN-DESIGN-SYSTEM-2.0.md（Native Metrics，2026-10-03）：
// 单列 Object List / Detail、语义 Surface、Content Rail 严格对齐、36px 标准控件、
// Compact / Reading 双密度；面板内字重只用 400 / 500。
window.__ModuleLoader__.load({
  id: 'dsh-legal-casebench',
  factory: (require) => {
    const module = { exports: {} };
    const exports = module.exports;
    const React = require('react');
    const { jsx, jsxs } = require('react/jsx-runtime');
    const { useEffect, useRef, useState, Component } = React;
    exports.inject = ['remote', 'slots', 'sidebarRightTabs'];

    const PACKAGE = 'dsh-legal-casebench';
    const NAMESPACE = 'casebench';
    const ID = 'legal-casebench';
    const KIND = 'casebench';
    const INVOCATIONS = [
      { method: 'status', implementation: 'remoteStatus', parameters: [] },
      { method: 'project', implementation: 'remoteProject', parameters: [{ name: 'args' }] },
      { method: 'workspace', implementation: 'remoteWorkspace', parameters: [] },
      { method: 'matter', implementation: 'remoteMatter', parameters: [{ name: 'args' }] },
      { method: 'context', implementation: 'remoteContext', parameters: [{ name: 'args' }] },
      { method: 'followSession', implementation: 'remoteFollowSession', parameters: [{ name: 'args' }] },
      { method: 'quoteIssue', implementation: 'remoteQuoteIssue', parameters: [{ name: 'args' }] },
      { method: 'reference', implementation: 'remoteReference', parameters: [{ name: 'args' }] },
      { method: 'practiceList', implementation: 'remotePracticeList', parameters: [] },
      { method: 'practiceShow', implementation: 'remotePracticeShow', parameters: [{ name: 'args' }] },
      // 协作写入和原有事实、待办接口均由Core校验身份与案件边界。
      { method: 'workpaperRead', implementation: 'remoteWorkpaperRead', parameters: [{ name: 'args' }] },
      { method: 'workpaperEdit', implementation: 'remoteWorkpaperEdit', parameters: [{ name: 'args' }] },
      { method: 'workpaperSync', implementation: 'remoteWorkpaperSync', parameters: [{ name: 'args' }] },
      { method: 'workpaperRequest', implementation: 'remoteWorkpaperRequest', parameters: [{ name: 'args' }] },
      { method: 'workpaperDecide', implementation: 'remoteWorkpaperDecide', parameters: [{ name: 'args' }] },
      { method: 'workpaperResource', implementation: 'remoteWorkpaperResource', parameters: [{ name: 'args' }] },
      { method: 'setPendingStatus', implementation: 'remoteSetPendingStatus', parameters: [{ name: 'args' }] },
      { method: 'setFactVerification', implementation: 'remoteSetFactVerification', parameters: [{ name: 'args' }] },
    ];
    const codec = () => ({ mode: 'strict', parse: (value) => value });
    const TYPERT_REMOTE = { package: PACKAGE, descriptors: INVOCATIONS.map((entry) => ({
      id: `${PACKAGE}#${NAMESPACE}/${entry.method}`,
      service: NAMESPACE,
      namespace: NAMESPACE,
      method: entry.method,
      implementation: entry.implementation,
      invocation: { kind: 'direct' },
      parameters: entry.parameters.map((parameter) => ({
        name: parameter.name, wire: parameter.name, source: 'json', acceptsUndefined: false,
        codec: { mode: 'strict', typeSymbol: `${PACKAGE}#${NAMESPACE}/${entry.method}:${parameter.name}`, create: codec },
      })),
      result: { mode: 'strict', typeSymbol: `${PACKAGE}/${NAMESPACE}#${entry.method}:result`, create: codec },
    })) };

    // ── 统一设计 Token（DSH 插件设计体系 2.0 · Native Metrics）────────────
    // 字号层级只用五档：20 页面/对象标题、14 正文与节/对象标题（争点仅保留字重区别）、
    // 13 面包屑（§15）、12 元信息（§3.1）；字重只用 400 / 500（§5.1），面板内不得出现 600。
    const FONT = '14px';
    const LH_BODY = '20px';
    const SECONDARY_FONT = '13px';
    const LH_SECONDARY = '18px';
    const NOTE_FONT = '12px';
    const LH_META = '18px';
    const H3_FONT = '14px';
    const H2_FONT = '20px';
    const H1_FONT = '20px';
    const LH_TITLE = '28px';
    const LH_READING = '22px';
    // 控件与行高：标准控件 36px、主操作 40px（§3.3 / §12）；导航行30px、对象行48px、案件行48px（§6.4）。
    const CONTROL_HEIGHT = 36;
    const PRIMARY_HEIGHT = 40;
    const ROW_MIN = { nav: 30, case: 48, default: 48 };
    const TEXT_PRIMARY = 'var(--dsw-alias-label-primary, #17191c)';
    const TEXT_SECONDARY = 'var(--dsw-alias-label-secondary, #666b70)';
    const TEXT_TERTIARY = 'var(--dsw-alias-label-tertiary, #8a8f94)';
    const BORDER = 'var(--dsw-alias-border-l3, #0000001f)';
    const HOVER = 'var(--plugin-interactive-hover)';
    const PANE_BG = 'var(--cb-pane-bg, var(--dsw-alias-bg-overlay, #fff))';
    const SURFACE = 'var(--plugin-surface-subtle)';
    const CONTROL = 'var(--plugin-surface-control)';
    const H1 = { fontSize: H1_FONT, lineHeight: LH_TITLE, fontWeight: 500, color: TEXT_PRIMARY, margin: 0, overflowWrap: 'anywhere' };
    const H2 = { fontSize: H2_FONT, lineHeight: LH_TITLE, fontWeight: 500, color: TEXT_PRIMARY, margin: 0, overflowWrap: 'anywhere' };
    // H3 会内联进按钮（折叠段标题），所以这里不能带 margin：内联的 margin 简写会压掉
    // CSS 的 Surface Bleed（行盒几何全在 PANEL_CSS 里，见下）。H3 的使用处都是 div/span，
    // 本身没有默认外边距，去掉 margin 不影响其它位置。
    const H3 = { fontSize: H3_FONT, lineHeight: '22px', fontWeight: 500, color: TEXT_PRIMARY };
    const MUTED = { color: TEXT_SECONDARY, fontSize: NOTE_FONT, lineHeight: LH_META };
    const TINY = { color: TEXT_TERTIARY, fontSize: NOTE_FONT, lineHeight: LH_META };
    // 根容器承担页面 16/24px 留白；正文与标题一律落 Content Rail。
    const PAD_X = '0px';
    // 行盒的几何（水平内边距、外边距、圆角）全部由 PANEL_CSS 决定：内联写死就没法区分
    // 裸行（P）与卡内行（P+16，底色铺满卡），实测踩过两次。
    // 也没有 maxWidth:100%：Surface Bleed 行本来就比包含块左右各宽 8px（宽度由 CSS 的
    // calc(100% + 16px) 给出），内联 max-width:100% 会把它夹回包含块宽度，右侧又短 8px
    // （2026-10-04 实测：行盒停在 [轨左−8, 轨右−8]）。溢出由滚动区的 8px 内边距与
    // overflow-x:hidden 承接，长内容由 overflowWrap:anywhere 折行。
    const ROW = {
      display: 'flex', alignItems: 'center', gap: '8px', boxSizing: 'border-box',
      minWidth: 0, minHeight: ROW_MIN.default, paddingBlock: 8,
      border: 'none', background: 'transparent', color: TEXT_PRIMARY,
      font: 'inherit', fontSize: FONT, lineHeight: LH_BODY, textAlign: 'left', cursor: 'pointer', overflowWrap: 'anywhere',
    };
    const BUTTON = { ...ROW, width: 'auto', minHeight: CONTROL_HEIGHT, borderRadius: '12px',
      border: `1px solid ${BORDER}`, padding: '6px 12px' };
    const QUIET = {
      display: 'inline-flex', alignItems: 'center', alignSelf: 'flex-start', width: 'fit-content',
      border: 'none', background: 'transparent', color: TEXT_SECONDARY,
      font: 'inherit', fontSize: FONT, lineHeight: LH_BODY, padding: '4px 8px', borderRadius: '8px',
      cursor: 'pointer', textAlign: 'left', minHeight: 32,
    };
    // 面包屑是 13/20（§15）：必须内联下发——QUIET 已经把字号写在行内，CSS 规则压不过它
    // （实测过：写了 `.cb-breadcrumb button{font-size:13px}` 仍是 14/22）。
    const QUIET_BREADCRUMB = { ...QUIET, fontSize: SECONDARY_FONT, lineHeight: LH_SECONDARY };
    // 次级操作（切换案件 / 恢复跟随会话）：比主信息小一档，避免和「当前案件」抢层级。
    const QUIET_SMALL = { ...QUIET, fontSize: SECONDARY_FONT, lineHeight: LH_SECONDARY };
    const INPUT = {
      width: '100%', boxSizing: 'border-box', minWidth: 0, minHeight: CONTROL_HEIGHT, height: CONTROL_HEIGHT,
      border: `1px solid ${BORDER}`, borderRadius: '12px', padding: '6px 12px',
      background: CONTROL, color: TEXT_PRIMARY, font: 'inherit', fontSize: FONT, lineHeight: LH_BODY,
    };
    const SELECT = { ...INPUT, width: 'auto', maxWidth: '100%', flex: '1 1 120px', fontSize: SECONDARY_FONT, lineHeight: LH_SECONDARY };
    const CONTENT = { background: SURFACE, borderRadius: '20px', padding: '12px var(--surface-padding-x)',
      margin: '12px 0', minWidth: 0, overflowWrap: 'anywhere' };
    // 案件详情里的分区（最近工作 / 关联案件 / 去向）不做灰色卡片：它们是连续的可点行，
    // 按 §10.2 / §17 用裸行 + Hover Surface 表达；**全页只用一套行距**（行 40px + 8px，§7 的
    // ObjectRow 间距），不再区分"组内紧、组间松"——用户 2026-10-03 要求「统一间距」。
    const FLAT_BLOCK = { margin: 0 };
    const NOTICE_BOX = { ...MUTED, padding: 12, margin: '12px 0',
      borderRadius: '12px', border: `1px solid ${BORDER}`, overflowWrap: 'anywhere' };
    const NOTE = { ...MUTED, padding: `4px ${PAD_X}`, overflowWrap: 'anywhere' };
    // 无上延阴影与负 margin：不透明背景、top:0，留白由头块自身承担。
    const HEAD_STICKY = { position: 'sticky', top: 0, zIndex: 2, background: PANE_BG,
      paddingTop: 0, paddingBottom: 0, marginBottom: 8 };
    const PANEL_STYLE = {
      color: TEXT_PRIMARY, fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif',
      fontSize: FONT, lineHeight: LH_BODY, width: '100%', marginInline: 0,
      padding: '0 var(--page-gutter) 24px', minWidth: 0, boxSizing: 'border-box',
    };
    // 样式限定在插件根节点，不改宿主组件；主题由实际面板背景推导并随宿主变化更新。
    const PANEL_CSS = `
      .cb-panel { --plugin-surface-subtle:#f7f7f7; --plugin-surface-control:#fff;
        --plugin-interactive-hover:var(--dsw-alias-interactive-bg-hover,#0000000a);
        --plugin-interactive-active:var(--dsw-alias-interactive-bg-active,#0000001a);
        --space-1:4px; --space-2:8px; --space-3:12px; --space-4:16px; --space-5:24px; --space-6:32px;
        --page-gutter:16px; --surface-padding-x:16px; --leading-size:20px; --leading-gap:12px;
        --radius-lg:20px; --radius-md:12px; --radius-sm:8px; --radius-pill:999px;
      }
      .cb-panel[data-cb-theme="dark"] { --plugin-surface-subtle:#252525; --plugin-surface-control:#181818;
        --plugin-interactive-hover:var(--dsw-alias-interactive-bg-hover,#ffffff0a);
        --plugin-interactive-active:var(--dsw-alias-interactive-bg-active,#ffffff24); }
      /* hover / active 反馈只给行与按钮。标签（.cb-tab）和「当前案件」信息行必须**在源头就排除**：
         它们自身那条 transparent!important 的选择器更短（.cb-panel .cb-tab:hover 只有 (0,3,0)），
         和下面这两条通用规则（(0,4,1)）比优先级是输的——两条都 !important 时按优先级定胜负，
         结果就是"只在鼠标放上去时冒灰底"（用户 2026-10-03 实测反馈）。
         不要再靠"后面再补一条 transparent"来盖，只能在这里 :not() 掉。 */
      .cb-panel button:not(:disabled):not(.cb-primary):not(.cb-tab):not(.cbw-tab):not([role="tab"]):not(.cb-quiet-nav):hover,
      .cb-panel summary:not(.cb-current-summary):hover { background:var(--plugin-interactive-hover)!important; }
      .cb-panel button:not(:disabled):not(.cb-primary):not(.cb-tab):not(.cbw-tab):not([role="tab"]):not(.cb-quiet-nav):active { background:var(--plugin-interactive-active)!important; }
      .cb-panel > button { align-self:flex-start; width:fit-content; }
      .cb-panel > button:not(.cb-primary), .cb-panel .cb-breadcrumb > button:first-child { margin-inline-start:-8px; }
      .cb-panel :is(button,input,select,a,summary):focus-visible { outline:2px solid #1c80ff; outline-offset:3px; }
      .cb-panel input[placeholder^="搜索"]:focus { outline:none; box-shadow:none; }
      .cb-panel :is(button,input,select):disabled { opacity:.5; cursor:not-allowed; }
      .cb-panel input::placeholder { color:var(--dsw-alias-label-secondary,#666b70); opacity:1; }
      .cb-panel input[type="checkbox"] { accent-color:var(--dsw-alias-brand-primary,#1c80ff); }
      .cb-panel [role="alert"] { color:var(--dsw-alias-state-error-primary,var(--dsw-alias-label-primary)); }
      .cb-panel .cb-primary { background:var(--dsw-alias-label-primary,#17191c); color:var(--plugin-surface-control); border:none!important; }
      .cb-panel .cb-primary:not(:disabled):hover { opacity:.85; }
      .cb-panel .cb-primary:not(:disabled):active { opacity:.7; }
      /* 标签任何状态都不铺灰底：不只 background，连 background-image、box-shadow 和伪元素一起按住
         ——宿主样式可能用渐变/内阴影/::before 画选中块，只清 background 拦不住（用户两次反馈）。 */
      .cb-panel .cb-tab, .cb-panel .cb-tab:hover, .cb-panel .cb-tab:active, .cb-panel .cb-tab:focus,
      .cb-panel .cb-tab[aria-pressed="true"] { background:transparent!important; background-image:none!important; box-shadow:none!important; }
      .cb-panel .cb-tab::before, .cb-panel .cb-tab::after { content:none!important; }
      /* 所有新旧Tab和文字导航均排除灰底；鼠标状态与键盘焦点分别处理。 */
      .cb-panel :is([role="tab"],.cbw-tab,.cb-quiet-nav),
      .cb-panel :is([role="tab"],.cbw-tab,.cb-quiet-nav):is(:hover,:active,:focus,[aria-selected="true"]) {
        background:transparent!important; background-image:none!important; box-shadow:none!important;
      }
      .cb-panel :is([role="tab"],.cbw-tab,.cb-quiet-nav)::before,
      .cb-panel :is([role="tab"],.cbw-tab,.cb-quiet-nav)::after { content:none!important; }
      /* 标签 14/22；6px 纵向内边距 + 2px 下划线 = 36px，与标准控件同高（§3.3、§13.1）。 */
      .cb-panel .cb-tab { font-size:14px; line-height:22px; min-height:36px; padding:6px 0; }
      /* 裸行 Surface Bleed：背景向内容轨外扩 8px，文字仍落在页面轨 P（§4.4）。
         **宽度必须显式给**：行是 <button>，表单控件的 auto 宽度是 fit-content、不会撑满包含块；
         只写负外边距在宽度确定时又会过约束——内联 width:100% 会让右外边距被反算成 +8px，
         只有左边外扩、右侧短 8px（2026-10-04 实测）。calc(100% + 16px) 与左右 −8px 配对才左右对称。 */
      .cb-panel .cb-object-row { margin-block:4px; margin-inline:-8px; padding-inline:8px; border-radius:12px; line-height:22px;
        width:calc(100% + 16px); }
      /* 卡内行：背景铺满整张卡（外扩卡的水平内边距），文字仍落在卡内容轨 P+16；
         卡片本身 overflow:hidden，让铺满的背景被卡的圆角裁掉，不露出直角。 */
      .cb-panel .cb-content { overflow:hidden; }
      .cb-panel .cb-content .cb-object-row { margin-inline:calc(var(--surface-padding-x) * -1);
        padding-inline:var(--surface-padding-x); border-radius:0;
        width:calc(100% + 2 * var(--surface-padding-x)); }
      .cb-panel .cb-content .cb-object-row:focus-visible { outline-offset:-3px; }
      /* 去向行与其它对象行同节距：全页只有一套行距（行 40px + 上下各 4px ⇒ 行间 8px）。
         分隔线用 CSS border-top 会被行内 border:none（ROW）压掉，从来没生效过，故不再使用。 */
      /* 当前案件摘要行：它是信息行，不是按钮条——hover 灰底在上面那条通用规则里用
         :not(.cb-current-summary) 排除了（这里再补一条 transparent 是无效的：优先级比通用规则低）。 */
      .cb-panel .cb-context-actions > summary .cb-arrow::after { content:'›'; }
      .cb-panel .cb-context-actions[open] > summary .cb-arrow::after { content:'⌄'; }
      /* 公共 Shell 不参与正文滚动；各子页共用同一条页面轨。 */
      .cb-panel.cb-workspace { display:flex; flex-direction:column; overflow:hidden; padding-bottom:0; }
      .cb-panel .cb-workspace-shell { flex:0 0 auto; min-width:0; background:var(--cb-pane-bg,var(--dsw-alias-bg-overlay,#fff)); }
      .cb-panel .cb-scroll-body { flex:1 1 auto; min-height:0; min-width:0; overflow-y:auto; overflow-x:hidden; margin-inline:-8px; padding:0 8px 24px; }
      .cb-panel .cb-workspace-shell h3 { margin:0; padding:0; }
      .cb-panel .cb-current-summary { margin:0; padding-inline:0; }
      .cb-panel .cb-page-head { padding-inline:0; }
      /* 同级入口之间加细线，绝对定位不改变行距；分割线落在正文轨。 */
      .cb-panel .cb-matter-main > .cb-flat { position:relative; }
      .cb-panel .cb-matter-main > .cb-flat + .cb-flat::before { content:''; position:absolute;
        inset-inline:0; top:0; height:1px; background:var(--dsw-alias-border-l3,#0000001f); pointer-events:none; }
      .cb-panel .cb-navigation-item { position:relative; }
      .cb-panel .cb-matter-main .cb-navigation > .cb-navigation-item + .cb-navigation-item::before { content:''; position:absolute;
        inset-inline:0; top:0; height:1px; background:var(--dsw-alias-border-l3,#0000001f); pointer-events:none; }
      /* 案件详情分区入口使用48px热区，完整占满分割线之间的区域。
         这些行没有负外边距（margin:0），宽度回到 100%，不参与 Surface Bleed 的 calc 外扩。 */
      .cb-panel .cb-matter-main > .cb-flat > .cb-object-row,
      .cb-panel .cb-matter-main .cb-navigation-item > .cb-object-row {
        margin:0; padding:13px 0!important; min-height:48px!important; border-radius:0; width:100%; }
      .cb-panel .cb-matter-main > .cb-flat + .cb-flat::before,
      .cb-panel .cb-matter-main .cb-navigation > .cb-navigation-item + .cb-navigation-item::before { z-index:1; }
      /* 事实／待办列表分割线（用户 2026-10-04）：两条相邻条目之间一条 1px 细线。
         绝对定位的 ::before，不参与布局、不改变行高；不能用 border-top——行内 border:none（ROW）
         会把它整条压掉（这个坑已经踩过一次）。
         横向落页面轨（条目本身就在页面轨上），纵向取节距中点：0 + 24px → 24px → -12px。
         争点行是可点卡片（hover 圆角底），不参与，故 :not(.cb-issue) 排除在外。
         案件列表按用户同一轮的要求**不划线**（只留案件名，保持首页洁净），所以这里没有 data-kind="case" 的规则。 */
      .cb-panel .cb-reading-list > .cb-reading-item { position:relative; }
      .cb-panel .cb-reading-list > .cb-reading-item:not(.cb-issue) + .cb-reading-item:not(.cb-issue)::before {
        content:''; position:absolute; inset-inline:0; top:-12px; height:1px;
        background:var(--dsw-alias-border-l3,#0000001f); pointer-events:none; }
      .cb-panel .cb-list { padding-top:0; }
      .cb-panel .cb-reading-text { max-width:720px; margin-left:0; margin-right:auto; font-size:14px; line-height:22px; font-weight:400; }
      .cb-panel .cb-reading-item { margin-block:0 24px; padding-block:0; }
      .cb-panel .cb-issue { padding-block:0!important; }
      .cb-panel .cb-issue .cb-object-title { font-size:14px; font-weight:500; line-height:22px; }
      .cb-panel .cb-todo { display:grid; grid-template-columns:var(--leading-size) minmax(0,1fr); column-gap:var(--leading-gap); padding:0; margin-block:0 24px; }
      .cb-panel .cb-todo-title { font-size:14px; line-height:22px; }
      .cb-panel .cb-reading-meta { font-size:12px; line-height:18px; color:var(--dsw-alias-label-secondary,#666b70); margin-top:4px; }
      /* 面包屑 13/20 由 QUIET_BREADCRUMB 内联下发：行内样式压过 CSS，写在这里等于没写。 */
      .cb-panel .cb-breadcrumb { display:flex; align-items:center; gap:8px; flex-wrap:nowrap; min-height:32px; margin-bottom:8px; }
      .cb-panel .cb-context-title { font-size:20px; line-height:28px; font-weight:500; margin:0; }
      .cb-panel .cb-context-meta { margin-top:4px; margin-bottom:16px; }
      .cb-panel .cb-page-head .cb-context-meta { margin-bottom:0; }
      .cb-panel .cb-context-meta > div { padding:0!important; }
      .cb-panel .cb-select { flex:1 1 120px; min-width:0; }
      .cb-panel .cb-select-menu { position:fixed; z-index:100; box-sizing:border-box; overflow-y:auto;
        padding:4px; border:1px solid var(--dsw-alias-border-l3,#0000001f); border-radius:12px;
        background:var(--plugin-surface-control); color:var(--dsw-alias-label-primary,#17191c); }
      .cb-panel .cb-select-menu button { display:block; width:100%; min-height:32px; border:0; padding:6px 8px;
        border-radius:8px; background:transparent; color:inherit; font:inherit; font-size:13px; line-height:20px; text-align:left; }
      .cb-panel .cb-select-menu button[aria-selected="true"] { font-weight:500; }
      .cb-panel .cb-select-menu button[data-active="true"] { background:var(--plugin-interactive-hover); }
      .cb-panel .cb-filter { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px; align-items:center; padding-block:8px 0; height:44px; box-sizing:border-box; }
      .cb-panel .cb-filter > :only-child { grid-column:1 / -1; }
      .cb-panel .cb-filter-note { margin-left:auto; min-width:0; max-width:96px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
      .cb-panel .cb-pending-hit { display:flex; justify-content:center; align-items:flex-start; padding-top:3px; min-height:22px; cursor:pointer; }
      .cb-panel .cb-pending-hit:has(input:disabled) { cursor:default; }
      .cb-panel .cb-context-actions { margin-top:8px; }
      /* 面板顶部的「当前案件」= 案件详情页的标题：名称 20/28/500（§5.1 子页标题 / §5.3 案件名），
         前面 13/20 的标签说明这一行是什么，下面 12/18 是它的阶段与身份（原详情页那两行移到这里）。 */
      .cb-panel .cb-context-actions > summary { display:flex; gap:12px; align-items:center; padding:4px 0; list-style:none; }
      .cb-panel .cb-context-actions > summary::-webkit-details-marker { display:none; }
      .cb-panel .cb-current { display:block; flex:1; min-width:0; min-height:48px; }
      .cb-panel .cb-current-line { display:block; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
      .cb-panel .cb-current-label { font-size:13px; line-height:18px; font-weight:400; color:var(--dsw-alias-label-secondary,#666b70); }
      .cb-panel .cb-current-name { font-size:20px; line-height:28px; font-weight:500; color:var(--dsw-alias-label-primary,#17191c); }
      .cb-panel .cb-current-meta { display:block; margin-top:2px; font-size:12px; line-height:18px; font-weight:400;
        color:var(--dsw-alias-label-secondary,#666b70); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
      .cb-panel .cb-context-actions[open] > summary { margin-bottom:8px; }
      .cb-panel strong { font-size:14px; font-weight:500; line-height:22px; }
      .cb-panel summary { cursor:pointer; border-radius:8px; }
      .cb-panel .cb-technical { font-size:12px; line-height:18px; color:var(--dsw-alias-label-secondary); overflow-wrap:anywhere; }
      .cb-panel .cb-reading-detail > .cb-content { padding:16px!important; }
      .cb-panel .cb-content > .cb-content { background:transparent; border-radius:0; padding:12px 0; border-top:1px solid var(--dsw-alias-border-l3,#0000001f); }
    `;
    /**
     * 面板样式表的归属标记。**必须自带 `data-plugin`，不能只写 `data-plugin-css`。**
     *
     * 内核（`@deepseek-ai/dsh-client-modules` 的 `claimStyles`）在**任一模块 materialize 时**
     * 认领文档里所有 `style:not([data-plugin])`，打上**那个模块的 id**；随后该模块被
     * replace / invalidate / prune 时，`removeOwnedStyles(id)` 按
     * `style[data-plugin=<id>]` 把它删掉（`replace()` / `reconcile()` / `prune()` 与
     * materialize 出错路径都会调）。
     *
     * 本样式表由 React 在**本插件模块 materialize 之后**才插进 DOM，插进去时是未标记状态，
     * 于是被**下一个 materialize 的无关模块**认领；那个模块一被裁剪，样式表就跟着消失，
     * 而面板还挂在右栏里 —— 表现就是整屏裸奔：`<details>` 露出 UA 默认 `▶`、
     * 省略号/换行规则失效（长案件名把「阶段待确认 · 被申请人」挤成第二行）、
     * 灰卡与 `›` 箭头（`content` 由 CSS 给）全部消失。
     * 2026-10-09 已用内核自身的 `claimStyles`/`removeOwnedStyles` 源码复现：
     * 未标记 → 无关模块裁剪后 `style` 数 0；自带 `data-plugin` → 存活。
     *
     * 这与本工作区 2026-09-29 记录在 `dsh-multi-project` 上的是**同一个内核机制**；
     * `data-plugin-css` 只是内核回读用的清单标签，**不构成归属**。
     */
    const STYLE_TAG_ID = `${PACKAGE}/panel.css`;
    function PanelStyles() {
      return jsx('style', { 'data-plugin': PACKAGE, 'data-plugin-css': STYLE_TAG_ID, children: PANEL_CSS });
    }
    const pageGutter = (width) => width < 520 ? 16 : 24;
    function usePaneTheme(holder) {
      useEffect(() => {
        const root = holder.current;
        if (!root || !globalThis.getComputedStyle) return;
        const update = () => {
          let node = root.parentElement;
          while (node) {
            const bg = globalThis.getComputedStyle(node).backgroundColor;
            const channels = bg.match(/[\d.]+/g)?.map(Number);
            if (channels?.length >= 3 && (channels.length < 4 || channels[3] === 1)) {
              root.style.setProperty('--cb-pane-bg', bg);
              const lightness = channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722;
              root.setAttribute('data-cb-theme', lightness < 128 ? 'dark' : 'light');
              break;
            }
            node = node.parentElement;
          }
        };
        update();
        const layout = () => root.style.setProperty('--page-gutter', `${pageGutter(root.getBoundingClientRect().width)}px`);
        layout();
        const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(layout);
        resize?.observe(root);
        const observer = typeof MutationObserver === 'undefined' ? null : new MutationObserver(update);
        // 只观察祖先主题属性，不监听插件自己写入的 style，避免循环触发。
        for (let node = root.parentElement; node; node = node.parentElement)
          observer?.observe(node, { attributes: true, attributeFilter: ['class', 'style', 'data-theme', 'data-color-scheme'] });
        const media = globalThis.matchMedia?.('(prefers-color-scheme: dark)');
        media?.addEventListener?.('change', update);
        return () => { resize?.disconnect(); observer?.disconnect(); media?.removeEventListener?.('change', update); };
      }, []);
    }
    /**
     * 连续对象保持裸行。当前案件只用字重（500）与 aria-current 标记，**不铺常驻灰底**——
     * 用户 2026-10-03：选过案件再回列表时，那行的灰色强调会一直留着（面板顶部已写明当前案件）。
     * 交互反馈只有 hover / active 两态。
     *
     * **宽度由 CSS 给，不能内联写死**（2026-10-04 修几何不对称时实测）：
     * .cb-object-row 靠左右各 8px 的负外边距 + 8px 内边距做 Surface Bleed（背景向外 8px、
     * 文字留在页面轨）。一旦内联写死宽度，左右外边距就都成了确定值，属于过约束，
     * 浏览器按规则**忽略右外边距并反算它**——负值被改写成 +8px，
     * 结果是行盒 = [页面轨左−8, 页面轨右−8]：只有左半边外扩，右侧反而短 8px；
     * 卡内行更明显（左右各 −16px），右缘短 32px，悬停底色铺不满卡。
     * 宽度统一写在 PANEL_CSS 里（裸行 calc(100% + 16px)、卡内行 calc(100% + 2 * surface-padding-x)）：
     * <button> 的 auto 宽度是 fit-content，靠它撑不满包含块，负外边距也就无从生效。
     */
    function HoverRow({ onClick, disabled, children, strong, selected, kind, reading }) {
      return jsx('button', { type: 'button', onClick, disabled,
        className: `cb-object-row${kind === 'nav' ? ' cb-nav-row' : ''}${reading ? ' cb-reading-item cb-issue' : ''}`, 'data-kind': kind,
        'aria-current': selected ? 'true' : undefined,
        // 行高按对象类型内联下发：CSS 的 min-height 压不过内联样式，写在 CSS 里等于没写（实测）。
        style: { ...ROW, display: 'block', minHeight: ROW_MIN[kind] || ROW_MIN.default,
          fontWeight: strong || selected ? 500 : 400, background: 'transparent' }, children });
    }
    function useHover() {
      const [hover, setHover] = useState(false);
      return [hover, { onMouseEnter: () => setHover(true), onMouseLeave: () => setHover(false) }];
    }

    function unwrap(response) {
      if (response && response.ok === true) return response.value;
      if (response && response.ok === false) throw new Error(String(response.error?.message || '远程调用未成功'));
      if (response && typeof response === 'object') return response;
      throw new Error('未返回结果');
    }
    /** 只读视图是纯 JSON，深度相同即"没有新真相"；用于避免无谓重绘，切断重读回环。 */
    function sameJson(left, right) {
      if (left === right) return true;
      try { return JSON.stringify(left ?? null) === JSON.stringify(right ?? null); }
      catch { return false; }
    }
    function fileAddress(sessionId, path) {
      if (!sessionId) throw new Error('请先选择一个会话再打开文件。');
      return 'dsh-resource://file/session/' + encodeURIComponent(sessionId) + '/' + path.split('/').map(encodeURIComponent).join('/');
    }
    // 仅翻译展示值；规范字段仍按原值参与匹配，未知英文值用中文提示。
    const labels = {
      stage: { 'first-instance': '一审', 'second-instance': '二审', 'retrial-review': '再审审查',
        retrial: '再审', enforcement: '执行', interlocutory: '中间程序', 'claim-review': '债权审查' },
      role: { plaintiff: '原告', defendant: '被告', 'third-party': '第三人', appellant: '上诉人',
        respondent: '被上诉人', applicant: '申请人', 'respondent-to-application': '被申请人',
        administrator: '管理人', debtor: '债务人', creditor: '债权人', investor: '投资人',
        'restructuring-advisor': '重整顾问', other: '其他' },
      status: { active: '进行中', closed: '已结案', 'appeal-filed': '已提起上诉', appealed: '已上诉',
        withdrawn: '已撤回', scheduled: '已安排', completed: '已完成', cancelled: '已取消', pending: '待处理' },
      kind: { research: '检索成果', analysis: '分析成果', final: '定稿成果', draft: '过程稿', legacy_file: '历史定稿文件',
        litigation: '诉讼', bankruptcy: '破产', 'non-litigation': '非诉', other: '其他' },
      authority: { statute: '法律规范', case: '参考案例' },
      verification: {
        unverified: '未核验', partially_verified: '部分核验', verified: '已核验',
        pending: '待核验', legacy_unverified: '未核验（旧编号）',
        model_inference: '模型推断，未核验', conditional_inference: '有条件推断，未核验',
        verified_as_party_statement: '已核验（属当事人陈述）',
        verified_as_judgment_record: '已核验（属裁判记载）',
        verified_as_current_judgment_record: '已核验（属本次裁判记载）',
        verified_with_limited_proposition: '已核验（证明范围有限）',
        verified_with_unresolved_source_and_destination: '已核验（付款人与去向未查明）',
      },
      // 事实类别（fact.kind）：真实数据里 4 种取值都在用。
      factKind: {
        material_record: '材料记载', party_statement: '当事人陈述',
        model_inference: '模型推断', legacy_unclassified: '未分类旧条目',
        judgment_record: '裁判记载', third_party_record: '第三方记载',
      },
      // 材料性质是 A/B/C 分级，不是编号，按"等级"显示更可读。
      materialGrade: { A: 'A 级', B: 'B 级', C: 'C 级', D: 'D 级' },
      // 争点状态与确信度：只翻译已知的英文枚举值，中文自由值（如"异议待处理"）原样保留。
      issue: {
        open: '待处理', active: '进行中', pending: '待处理', closed: '已结束', resolved: '已解决',
        withdrawn: '已撤回', moot: '已无实际意义',
        // 真实数据里这四个中文自由值照原样，此处列出只为说明它们不会被改写。
      },
      confidence: { high: '高', medium: '中', low: '低' },
      // 待办状态：真实数据混用中英文（进行中/待办/open/pending/done…）。
      pending: {
        open: '待处理', pending: '待处理', in_progress: '进行中', doing: '进行中',
        done: '已完成', completed: '已完成', closed: '已关闭', cancelled: '已取消',
        blocked: '受阻', deferred: '已搁置',
      },
    };
    function valueLabel(group, value, fallback) {
      if (!value || value === 'unknown' || value === 'unclassified') return fallback;
      return labels[group]?.[value] || (/[A-Za-z]/.test(String(value)) ? fallback : String(value));
    }
    const stageLabel = (value) => valueLabel('stage', value, '阶段待确认');
    const roleLabel = (value, type) => value === 'restructuring-advisor' && type === 'non-litigation'
      ? '重组顾问' : valueLabel('role', value, '角色待确认');
    const statusLabel = (value) => valueLabel('status', value, '状态待确认');
    /**
     * 面板顶部「当前案件」下面的阶段与身份（从案件详情页移上来的那一行）。
     * 只拼接**数据里真实存在**的字段：从工作区列表来的案件没有 role，就不会凭空写「角色待确认」；
     * 阶段确实登记为 unknown 时保留「阶段待确认」——只显示一次，是有信息量的（与列表行的省略规则不同）。
     */
    /** 紧凑筛选菜单：保留单选语义，键盘箭头选择，Enter 确认，Escape 关闭。 */
    let filterSequence = 0;
    function FilterSelect({ label, value, options, onChange }) {
      const [menu, setMenu] = useState(null);
      const [active, setActive] = useState(0);
      const trigger = useRef(null);
      const listbox = useRef(null);
      const [menuId] = useState(() => `cb-filter-${++filterSequence}`);
      useEffect(() => { if (menu) listbox.current?.focus(); }, [menu]);
      useEffect(() => { listbox.current?.querySelector(`[data-active="true"]`)?.scrollIntoView({ block: "nearest" }); }, [active]);
      const current = Math.max(0, options.findIndex(([id]) => id === value));
      useEffect(() => {
        if (!menu) return;
        const close = event => { if (!event.target?.closest?.('.cb-select-menu')) setMenu(null); };
        window.addEventListener?.('scroll', close, true);
        window.addEventListener?.('resize', close);
        return () => { window.removeEventListener?.('scroll', close, true); window.removeEventListener?.('resize', close); };
      }, [menu]);
      function open() {
        const rect = trigger.current.getBoundingClientRect();
        const height = Math.min(options.length * 32 + 8, 240);
        const below = window.innerHeight - rect.bottom;
        setActive(current);
        setMenu({ left: Math.max(8, Math.min(rect.left, window.innerWidth - rect.width - 8)),
          top: below >= height ? rect.bottom + 4 : Math.max(8, rect.top - height - 4), width: rect.width,
          maxHeight: Math.min(height, window.innerHeight - 16) });
      }
      function pick(index) { onChange(options[index][0]); setMenu(null); trigger.current?.focus(); }
      function key(event) {
        if (['ArrowDown', 'ArrowUp', 'Home', 'End', 'Enter', ' ', 'Escape'].includes(event.key)) {
          event.preventDefault();
          if (event.key === 'Escape') { setMenu(null); trigger.current?.focus(); return; }
          if (!menu) { open(); return; }
          if (event.key === 'Enter' || event.key === ' ') { pick(active); return; }
          setActive(index => event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1
            : (index + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length);
        }
      }
      return jsxs('div', { className: 'cb-select', onKeyDown: key,
        onBlur: event => { if (!event.currentTarget.contains(event.relatedTarget)) setMenu(null); }, children: [
        jsxs('button', { ref: trigger, type: 'button', style: { ...SELECT, width: '100%', textAlign: 'left', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
          'aria-label': label, 'aria-haspopup': 'listbox', 'aria-expanded': Boolean(menu), 'aria-controls': menu ? menuId : undefined,
          onClick: () => menu ? setMenu(null) : open(), children: [jsx('span', { children: options[current][1] }), jsx('span', { 'aria-hidden': true, children: '⌄' })] }),
        menu && jsx('div', { ref: listbox, id: menuId, tabIndex: -1, className: 'cb-select-menu', role: 'listbox', 'aria-label': label, 'aria-activedescendant': `${menuId}-option-${active}`, style: menu,
          children: options.map(([id, title], index) => jsx('button', { type: 'button', role: 'option', id: `${menuId}-option-${index}`,
            'aria-selected': id === value, 'data-active': index === active, tabIndex: -1,
            onMouseEnter: () => setActive(index), onClick: () => pick(index), children: title }, id)) }),
      ] });
    }

    function matterMeta(matter) {
      const parts = [];
      if (matter?.stage) parts.push(stageLabel(matter.stage));
      if (matter?.role) parts.push(roleLabel(matter.role, matter.type));
      return parts.join(' · ');
    }
    const kindLabel = (value) => valueLabel('kind', value, '成果类型待确认');
    /** 案件类型（matter.type）：与成果类型共用 kind 映射（诉讼/破产/非诉/其他），但缺失时的提示语不同。 */
    const caseTypeLabel = (value) => valueLabel('kind', value, '案件类型待确认');
    const authorityLabel = (value) => valueLabel('authority', value, '依据类型待确认');
    /** 争点状态：中文自由值原样显示，未知英文值退到"状态待确认"，不外泄英文。 */
    const issueStatusLabel = (value) => valueLabel('issue', value, '状态待确认');
    /** 确信度：`unknown` 与缺失一律显示"未登记"，避免把"未评估"说成"低"。 */
    const confidenceLabel = (value) => (value === 'unknown' ? '未登记' : valueLabel('confidence', value, '未登记'));
    const verificationLabel = (value) => valueLabel('verification', value, '核验状态待确认');
    /** 事实类别。 */
    const factKindLabel = (value) => valueLabel('factKind', value, '类别待确认');
    /** 材料性质：A/B/C 是分级，用"级"表述以免被读成编号。 */
    const materialGradeLabel = (value) => valueLabel('materialGrade', value, '未登记');
    /** 待办状态：中文自由值原样保留。 */
    const pendingStatusLabel = (value) => valueLabel('pending', value, '状态待确认');
    /**
     * 已了结的待办状态（中英混用）。同一判断驱动四件事：未完成计数、加粗显示、
     * 复选框勾选态与筛选分组——口径必须一致，只能有这一个实现。
     */
    const SETTLED_PENDING = new Set(['completed', 'done', 'closed', 'cancelled', '已完成', '已关闭', '已取消']);
    const isSettledPending = (value) => SETTLED_PENDING.has(String(value ?? '').trim().toLowerCase());
    /**
     * 事实核验状态。真实数据里除少量枚举外还有一长串组合编码
     * （如 verified_as_party_statement、verified_with_unresolved_source_and_destination），
     * 逐个硬编码不可持续：已知枚举走词表，其余按前缀给出中文可读形式并附原编码，
     * 既不把英文原样甩给用户，也不隐瞒底层值。
     */
    function factVerificationLabel(value) {
      if (!value?.status) return '核验状态待确认';
      const [prefix, ...limits] = String(value.status).split(';').map((part) => part.trim());
      const legacy = value.form === 'legacy_string' ? '（旧格式）' : '';
      const head = labels.verification[prefix] || (/^verified/.test(prefix) ? `已核验（编码：${prefix}）`
        : /^(unverified|not_verified)/.test(prefix) ? `未核验（编码：${prefix}）` : `状态待确认（编码：${prefix}）`);
      const qualifiers = limits.filter(Boolean).map((part) => part === 'original_not_seen_in_current_read' ? '本次读取未见原件' : part);
      return `核验：${head}${legacy}${qualifiers.length ? `；限定：${qualifiers.join('；')}` : ''}`;
    }
    /**
     * 事实核验状态的筛选分组：把一长串组合编码折成四档，与 factVerificationLabel
     * 同一前缀思路（不逐码硬译）。筛选按分组匹配，不按原编码。
     */
    const FACT_VERIFICATION_GROUPS = [['all', '全部核验状态'], ['verified', '已核验'],
      ['partial', '部分核验'], ['unverified', '未核验/待核验'], ['unknown', '待确认']];
    function factVerificationGroup(status) {
      const prefix = String(status || '').split(';')[0].trim();
      if (!prefix) return 'unknown';
      if (/^partially/.test(prefix)) return 'partial';
      if (/^verified/.test(prefix)) return 'verified';
      if (/^(unverified|not_verified|pending|legacy_unverified|model_inference|conditional_inference)/.test(prefix)) return 'unverified';
      return 'unknown';
    }
    /**
     * 事实勾选框的勾选态：与筛选分组**同口径**（只有 `verified*` 前缀算已核验）。
     * 若两处口径分叉，会出现"筛到已核验、但勾选框没勾"的自相矛盾。
     */
    const factVerificationChecked = (value) => factVerificationGroup(value?.status) === 'verified';
    /**
     * 带限定语的核验状态（`verified_as_party_statement`、`verified_with_limited_proposition`、
     * `verified; original_not_seen_in_current_read` 等）：勾选框只能表达"已核验/未核验"两态，
     * **承载不了这些限定语义**。取消勾选前必须先确认，原值由 Core 写进该事实的 history。
     * 判定与勾选态一致：已勾选、但不是朴素 `verified` 本身。
     */
    function factVerificationQualified(value) {
      const status = String(value?.status || '').trim();
      return factVerificationChecked(value) && status !== 'verified';
    }
    /** 事实筛选：verification 按分组、kind 按原值（缺失归入 'unknown' 档）。 */
    function factMatchesFilter(fact, filter) {
      if (filter.verification && filter.verification !== 'all'
        && factVerificationGroup(fact.verification?.status) !== filter.verification) return false;
      if (filter.kind && filter.kind !== 'all' && (fact.kind || 'unknown') !== filter.kind) return false;
      return true;
    }
    /** 待办筛选：三档（全部/未完成/已完成），判定复用 isSettledPending。 */
    const PENDING_FILTERS = [['all', '全部状态'], ['open', '未完成'], ['done', '已完成']];
    function pendingMatchesFilter(item, filter) {
      if (!filter || filter === 'all') return true;
      return (filter === 'done') === isSettledPending(item.status);
    }
    function errorLabel(error, fallback = '读取失败，请重新读取；如仍失败，请检查工作区配置。') {
      const message = String(error?.message || error || '');
      return message && !/[A-Za-z]/.test(message) ? message : fallback;
    }
    // 版本号按原样显示：alpha / beta / rc 后缀保留英文，不翻译成中文（用户 2026-10-17）。
    function versionLabel(value) {
      return value === null || value === undefined ? '' : String(value).trim();
    }
    const dateLabel = (value) => String(value || '').replace('T', ' ').replace(/Z$/, ' +00:00');
    function rowKey(tab, item, index) {
      return `${tab}:${tab === 'practice' ? item.id : item.matter_id || item.path || index}`;
    }
    function caption(text) { return jsx('div', { style: { ...NOTE, marginBottom: 4 }, children: text }); }
    function empty(text) { return jsx('div', { style: { ...TINY, padding: `12px ${PAD_X}` }, children: text }); }
    function labelled(label, value) {
      if (value === null || value === undefined || value === '') return null;
      return jsxs('div', { style: { marginBottom: 12, padding: `0 ${PAD_X}` }, children: [caption(label), jsx('div', { children: String(value) })] });
    }
    function guarded(View) {
      return class Boundary extends Component {
        constructor(props) { super(props); this.state = { error: null }; }
        static getDerivedStateFromError(error) { return { error }; }
        render() {
          return this.state.error ? jsx('div', { style: { padding: 16, ...TINY },
            children: errorLabel(this.state.error, '案件工作台显示失败，请重新读取或刷新页面。') }) : jsx(View, this.props);
        }
      };
    }

    /**
     * Detail：返回与对象标题分行，长案件名在窄栏仍保留完整阅读宽度。
     * 案件详情页不再传 title——案件名与阶段身份都由面板顶部的「当前案件」一行承担，
     * 页面里不再重复一次（用户 2026-10-03：上下两处都写案件名，重复了）。
     */
    function PageHead({ onBack, backLabel, title, extra, children }) {
      return jsxs('div', { className: 'cb-page-head', style: HEAD_STICKY, children: [
        jsxs('div', { className: 'cb-breadcrumb', children: [
          onBack && jsx('button', { type: 'button', style: QUIET_BREADCRUMB, onClick: onBack, children: `← ${backLabel || '返回'}` }),
          extra || null,
        ] }),
        title && jsx('h2', { style: H2, children: title }),
        children && jsx('div', { className: 'cb-context-meta', children }),
      ] });
    }

    /**
     * 可折叠段：段标题用 H3 确立层级，整行可点（hover 出底色）。
     * 吸附只保留在各子页的 PageHead 上，段标题不再各自 sticky——两个 sticky
     * 叠同一个 top 会互相遮挡。
     */
    /**
     * 箭头槽：折叠段与去向行的箭头统一放右缘定宽槽（16px 居中）。
     * 原来箭头用全角空格跟在标题后面（`标题　›`），x 位置随标题长度漂移，
     * 且 › 与 ⌄ 字形宽度不同，展开/收起时箭头左右跳（用户截图指出）。
     */
    function ArrowSlot({ open, children }) {
      return jsx('span', { style: { width: 16, textAlign: 'center', flexShrink: 0,
        color: TEXT_TERTIARY }, children: children || (open ? '⌄' : '›') });
    }

    function Collapsible({ title, open, onToggle, children }) {
      const [hover, hoverEvents] = useHover();
      // 裸行分区，不套灰色卡片：标题行走 Surface Bleed（文字在页面轨 P，底色向外 8px），
      // 展开后的条目与它同轨——层级由字重与箭头表达，不靠卡片底色和缩进。
      return jsxs('section', { className: 'cb-flat', style: FLAT_BLOCK, children: [
        jsxs('button', { type: 'button', 'aria-expanded': open, onClick: onToggle, ...hoverEvents,
          className: 'cb-object-row',
          style: { ...ROW, minHeight: 48, paddingBlock: 0, display: 'flex', width: '100%', ...H3, background: hover ? HOVER : 'transparent' },
          children: [
            jsx('span', { style: { flex: 1, minWidth: 0 }, children: title }),
            jsx(ArrowSlot, { open }),
          ] }),
        // 展开的条目不再额外加内边距：全页只有一套行距（行间 4px），展开前后节距一致。
        open && jsx('div', { children }),
      ] });
    }

    /**
     * 去向行：标题（含计数）在左，› 在右缘箭头槽——与折叠段箭头同一列。
     * 与 Collapsible 段标题同层级：字号统一用 H3 字级（统一设计体系 §4），
     * 只靠字重区分重要性（用户 2026-10-03 截图指出）。
     */
    function NavRow({ onClick, strong, children }) {
      return jsx('div', { className: 'cb-navigation-item', children: jsx(HoverRow, { onClick, kind: 'nav', children: jsxs('span', {
        style: { display: 'flex', alignItems: 'center', width: '100%',
          fontSize: H3_FONT, fontWeight: strong ? 500 : 400 }, children: [
        jsx('span', { style: { flex: 1, minWidth: 0 }, children }),
        jsx(ArrowSlot, {}),
      ] }) }) });
    }

    /** 段正文：左右留白已由行样式统一提供，这里不再重复加，保证与段标题左对齐。 */
    const sectionBody = { padding: 0 };

    /**
     * 成果条目：有 path 的整行单击直接打开文件，不再用独立的「打开」按钮行
     * （按钮独占一行太占空间，且与文字不对齐——用户截图指出）。无 path 保持只读行。
     */
    function ArtifactRow({ title, meta, note, path, onOpen }) {
      // 展开后的文件列表是**条目**，不是节标题：字重 400；只有「最近工作 · 18」这类分区标题才是 500
      //（用户 2026-10-03：最近工作等展开后的文件列表不要用加粗字号）。
      const inner = jsxs('span', { children: [
        jsx('span', { style: { ...H3, fontWeight: 400, display: 'block' }, children: title }),
        meta && jsx('span', { style: { ...MUTED, display: 'block', marginTop: 4 }, children: meta }),
        note && jsx('span', { style: { ...TINY, display: 'block', marginTop: 4 }, children: note }),
      ] });
      if (!path) return jsx('div', { style: { ...ROW, display: 'block', cursor: 'default' }, children: inner });
      return jsx(HoverRow, { onClick: () => onOpen(path), children: inner });
    }

    function MatterDetail({ data, onBack, openFile, onContext, viewScope, initialPage = 'main', onPageChange }) {
      const matter = data.matter || {};
      const procedures = data.proceedings || [];
      // 二级页（已定稿/法条/案例）通过 onPageChange 上报给外层做会话级记忆：
      // 面板被标签切换卸载后重挂载，要停在离开时的那一页（用户 2026-10-03 报告）。
      const [page, setPageState] = useState(initialPage);
      const setPage = (next) => { setPageState(next); onPageChange?.(next); };
      // 折叠默认值：关联案件通常很长（系列案可到十几个），默认收起；
      // 最近工作是常用的落点，默认展开。
      const [openSections, setOpenSections] = useViewState(viewScope, 'sections', { proceedings: false, recent: true });
      /** 最近工作默认只展示 5 条，其余点「查看更多」。 */
      const [showAllRecent, setShowAllRecent] = useViewState(viewScope, 'recent-all', false);
      const toggle = (key) => setOpenSections((current) => ({ ...current, [key]: !current[key] }));
      const sublist = page === 'final' ? data.final_artifacts : page === 'statute'
        ? data.authority_refs.filter((x) => x.type === 'statute')
        : data.authority_refs.filter((x) => x.type === 'case');
      if (page !== 'main') return jsxs('div', { children: [
        jsx(PageHead, { onBack: () => setPage('main'), backLabel: '返回',
          title: page === 'final' ? '已定稿' : page === 'statute' ? '本案法条' : '参考案例' }),
        ...(sublist || []).map((item, index) => jsx(ArtifactRow, {
          title: item.title || item.case_number || item.path || '未命名',
          meta: item.locator || item.proposition || '',
          note: item.verification?.status ? `核验：${verificationLabel(item.verification.status)}` : null,
          path: item.path, onOpen: openFile,
        }, item.artifact_id || item.authority_ref_id || index)),
        !(sublist || []).length && empty('暂无内容'),
      ] });
      const recent = data.recent_artifacts || [];
      const visibleRecent = showAllRecent ? recent : recent.slice(0, 5);
      return jsxs('div', { className: 'cb-matter-main', children: [
        // 标题与阶段身份上移到面板顶部（WorkspaceShell 的「当前案件」一行），这里只留返回。
        jsx(PageHead, { onBack, backLabel: '返回' }),
        procedures.length === 1 && jsxs('section', { className: 'cb-content', style: CONTENT, children: [
          labelled('案件', procedures[0].name), labelled('案号', procedures[0].case_number),
          ...(procedures[0].parties || []).map((party, index) => labelled(roleLabel(party.role, matter.type), party.name)),
        ] }),
        data.next_event && jsxs('section', { className: 'cb-content', style: CONTENT, children: [caption('下次开庭或程序节点'),
          jsx('div', { style: { padding: `0 ${PAD_X}` }, children: dateLabel(data.next_event.at) }),
          data.next_event.location && jsx('div', { style: NOTE, children: data.next_event.location }),
        ] }),
        // 最近工作排在关联案件之前：它是常用落点，系列案的关联案件列表很长。
        // 计数格式与同层级去向行统一为「名称 · 数量」（用户 2026-10-03 截图指出格式不一）。
        jsx(Collapsible, { title: `最近工作 · ${recent.length}`, open: openSections.recent, onToggle: () => toggle('recent'),
          children: jsxs('div', { style: sectionBody, children: [
            ...visibleRecent.map((item, index) => jsx(ArtifactRow, {
              title: item.title || '成果',
              meta: `${kindLabel(item.kind)} · ${String(item.at || '').slice(0, 10)}`,
              path: item.path, onOpen: openFile,
            }, item.artifact_id || index)),
            !recent.length && empty('暂无登记成果'),
            recent.length > 5 && jsx(HoverRow, { onClick: () => setShowAllRecent((current) => !current),
              children: showAllRecent ? '收起' : `查看更多（共 ${recent.length} 项）` }),
          ] }) }),
        procedures.length > 1 && jsx(Collapsible, { title: `关联案件 · ${procedures.length}`,
          open: openSections.proceedings, onToggle: () => toggle('proceedings'),
          children: jsx('div', { style: sectionBody, children: procedures.map((item) => jsxs('div', {
            style: { ...ROW, display: 'block', cursor: 'default' }, children: [
            jsx('span', { style: { display: 'block' }, children: item.name }),
            jsx('span', { style: { ...MUTED, display: 'block', marginTop: 4 },
              children: `${item.case_number || '案号待核'} · ${stageLabel(item.stage)} · ${statusLabel(item.status)}` }),
          ] }, item.proceeding_id)) }) }),
        jsxs('section', { className: 'cb-flat cb-navigation', style: FLAT_BLOCK, children: [
          jsx(NavRow, { onClick: () => setPage('final'), children: `已定稿 · ${data.final_artifact_count || 0}` }),
          jsx(NavRow, { onClick: () => setPage('statute'),
            children: `本案法条 · ${(data.authority_refs || []).filter((x) => x.type === 'statute').length}` }),
          jsx(NavRow, { onClick: () => setPage('case'),
            children: `参考案例 · ${(data.authority_refs || []).filter((x) => x.type === 'case').length}` }),
        ] }),
        (data.warnings || []).length > 0 && jsx('div', { style: NOTICE_BOX,
          children: data.warnings.map((warning) => errorLabel(warning, '案件信息存在待核事项，请检查案件登记。')).join('；') }),
      ] });
    }

    function PracticeDetail({ data, onBack, onSource }) {
      const meta = data.metadata || {};
      const [selectedId, setSelectedId] = useState(null);
      const selected = selectedId === null ? null : (data.authorities || []).find((item) => item.id === selectedId) || null;
      if (selected) return jsxs('div', { children: [
        jsx(PageHead, { onBack: () => setSelectedId(null), backLabel: '办案经验',
          title: selected.title || selected.case_number || '关联依据' }),
        labelled('类型', authorityLabel(selected.type)), labelled('案号', selected.case_number),
        labelled('法院', selected.court), labelled('裁判日期', selected.decision_date),
        labelled('条文定位', selected.locator),
        selected.source?.url && /^https?:\/\//.test(selected.source.url) && jsx('div', {
          style: { padding: `0 ${PAD_X}` }, children: jsx('a', {
            href: selected.source.url, target: '_blank', rel: 'noreferrer', children: '查看来源' }) }),
        labelled('历史核验时间', dateLabel(selected.source?.verified_at)),
        jsx('div', { style: NOTICE_BOX, children: '历史依据用于新案件前须重新联网核验。' }),
      ] });
      return jsxs('div', { children: [
        jsx(PageHead, { onBack, backLabel: '办案经验', title: meta.title || '办案经验' }),
        jsx('div', { style: { padding: `0 ${PAD_X}`, marginBottom: 8 }, children: jsx('button', {
          type: 'button', style: BUTTON, onClick: onSource,
          children: `来源：${meta.origin?.matter_name || '待核'}` }) }),
        caption(`关联争点：${(meta.origin?.issue_refs || []).length} 项 · 关联成果：${(meta.origin?.artifact_refs || []).length} 项`),
        jsx('div', { className: 'cb-content', style: CONTENT, children: jsx('div', { className: 'cb-reading-text', style: { whiteSpace: 'pre-wrap' }, children: data.body || '' }) }),
        jsxs('section', { className: 'cb-content', style: CONTENT, children: [
          jsx('div', { style: { ...H3, padding: `0 ${PAD_X} 8px` }, children: '关联依据' }),
          ...(data.authorities || []).map((item) => jsx(HoverRow, { onClick: () => setSelectedId(item.id),
            children: jsxs('span', { children: [
              jsx('span', { style: { display: 'block' }, children: item.title || item.case_number || '关联依据' }),
              jsx('span', { style: { ...MUTED, display: 'block', marginTop: 4 }, children: item.locator || item.court || '' }),
            ] }) }, item.id)),
          // 实测两条真实经验都没有关联依据：原来只剩一个空标题，看不出是"没有"还是"没渲染出来"。
          !(data.authorities || []).length && empty('暂无关联依据')] }),
        jsx('div', { style: NOTICE_BOX,
          children: '历史经验仅用于研究起点，在新案件使用法条或案例前须重新联网核验。' }),
      ] });
    }

    // 案件上下文：事实/争点为只读浏览，待办状态可勾选写回；引用经 inputActions
    // 以纯文本标识插入，完整快照由 Host 在模型准备阶段展开（不使用 setDraft，
    // 避免覆盖用户后来的编辑）。
    const subTabs = [['facts', '事实'], ['issues', '争点'], ['pending', '待办']];
    const REFERENCE_PREFIX = '【案件引用：';

    function quoteText(context, issue) {
      if (!context.matter?.id || !context.matter?.path || !issue.issue_id || !context.state_hash) throw new Error('案件身份或状态不完整，请重新读取。');
      const clean = (text) => String(text).replace(/[·】\n]/g, ' ');
      const payload = encodeURIComponent(JSON.stringify({ matterId: context.matter.id, matterPath: context.matter.path,
        issueId: issue.issue_id, expectedHash: context.state_hash }));
      return `${REFERENCE_PREFIX}${clean(context.matter.name || '案件')} · ${issue.issue_id} · ${clean(issue.title || issue.issue_id)} · v2:${payload}】`;
    }
    /** 每个读取动作绑定会话与代次；旧请求即使晚返回也不得更新面板。 */
    function createRequestGate() {
      let session, generation = 0;
      return {
        session(id) { if (id !== session) { session = id; generation++; } },
        begin() { return { session, generation: ++generation }; },
        current(ticket) { return ticket.session === session && ticket.generation === generation; },
      };
    }
    // 仅保存会话级面板选择指针，不缓存事实、争点或快照。
    const sessionSelections = new Map();
    // 仅保存本次 Client 生命周期内的导航/UI 状态，不写案件文件或浏览器存储。
    const viewStates = new Map();
    function useViewState(scope, field, initial) {
      const key = JSON.stringify([scope, field]);
      const [value, setValue] = useState(() => viewStates.has(key) ? viewStates.get(key) : initial);
      return [value, (next) => setValue((current) => {
        const result = typeof next === 'function' ? next(current) : next;
        viewStates.set(key, result);
        return result;
      })];
    }

    /** 待办状态复选框：面板唯一的写入口。勾选态由 isSettledPending 决定，与加粗、计数同口径。 */
    function PendingCheck({ item, busy, onTogglePending }) {
      const done = isSettledPending(item.status);
      return jsx('input', { type: 'checkbox', checked: done, disabled: Boolean(busy) || !item.item_id,
        'aria-label': done ? `把 ${item.item_id || '该待办'} 标记为未完成` : `把 ${item.item_id || '该待办'} 标记为已完成`,
        title: done ? '标记为未完成' : '标记为已完成',
        onChange: (event) => onTogglePending(item, event.target.checked),
        style: { margin: 0, width: 16, height: 16, boxSizing: 'border-box' } });
    }

    /** 待办行：复选框 + 标题 + 小字元信息；已完成用 500、未完成 400（2.0 只有 400/500 两档）。 */
    function PendingRow({ item, busy, onTogglePending, showIssueRef }) {
      return jsxs('div', { className: 'cb-todo cb-reading-item', children: [
        jsx('label', { className: 'cb-pending-hit', children: jsx(PendingCheck, { item, busy, onTogglePending }) }),
        jsxs('div', { style: { minWidth: 0 }, children: [
          jsx('div', { className: 'cb-todo-title cb-reading-text', style: { fontWeight: isSettledPending(item.status) ? 500 : 400 },
            children: item.title || '内容待核' }),
          jsx('div', { className: 'cb-reading-meta',
            children: `${item.item_id || '编号待补'} · ${pendingStatusLabel(item.status)}${item.due ? ` · 截止 ${item.due}` : ''}${showIssueRef && item.issue_ref ? ` · 关联争点 ${item.issue_ref}` : ''}` }),
          busy === item.item_id && jsx('div', { role: 'status', style: TINY, children: '正在更新…' }),
        ] }),
      ] });
    }

    /**
     * 事实核验复选框：勾选 → verified，取消 → unverified（用户 2026-10-09 确认的口径）。
     * 勾选态与核验状态筛选分组同口径（只有 `verified*` 前缀算已核验）。
     *
     * **带限定语的已核验事实**（属当事人陈述 / 证明范围有限 / 本次读取未见原件……）：
     * 勾选框只表达两态，覆盖它等于抹掉限定语义，所以取消前必须二次确认；
     * 原值由 Core 的 fact.py 写进该事实 history 留痕。
     */
    function FactCheck({ fact, busy, onToggleFact }) {
      const done = factVerificationChecked(fact.verification);
      const qualified = factVerificationQualified(fact.verification);
      const id = fact.fact_id || '该事实';
      const title = done
        ? (qualified ? `取消核验（当前为「${factVerificationLabel(fact.verification)}」，原状态会留存）` : '标记为未核验')
        : '标记为已核验';
      return jsx('input', { type: 'checkbox', checked: done, disabled: Boolean(busy) || !fact.fact_id,
        'aria-label': done ? `把 ${id} 标记为未核验` : `把 ${id} 标记为已核验`,
        'data-qualified': qualified ? 'true' : undefined,
        title,
        onChange: (event) => onToggleFact(fact, event.target.checked),
        style: { margin: 0, width: 16, height: 16, boxSizing: 'border-box' } });
    }

    /**
     * 事实行：复选框 + 正文 + 元信息。
     *
     * 用与待办行**同一套** `cb-todo` 网格（20px 前导列 + 12px 列距，§0.6「同类 Row 使用固定
     * slot 与 gap」）：事实与待办同属"可勾选的阅读条目"，控件槽必须一致，否则两页正文轨会差一列。
     * 正文与元信息随控件后移——这是 Row 内部布局，不是页面级缩进（§0.5）。
     */
    function FactRow({ fact, busy, onToggleFact }) {
      const done = factVerificationChecked(fact.verification);
      return jsxs('div', { className: 'cb-todo cb-reading-item cb-fact', children: [
        jsx('label', { className: 'cb-pending-hit', children: jsx(FactCheck, { fact, busy, onToggleFact }) }),
        jsxs('div', { style: { minWidth: 0 }, children: [
          // 已核验用 500、未核验 400：与待办的加粗口径一致（2.0 只有 400/500 两档）。
          jsx('div', { className: 'cb-todo-title cb-reading-text', style: { fontWeight: done ? 500 : 400 },
            children: fact.text || '内容待核' }),
          jsx('div', { className: 'cb-reading-meta',
            children: `${fact.fact_id || '编号待补'} · ${factKindLabel(fact.kind)} · 材料性质：${materialGradeLabel(fact.material_grade)} · ${factVerificationLabel(fact.verification)}` }),
          busy === fact.fact_id && jsx('div', { role: 'status', style: TINY, children: '正在更新…' }),
        ] }),
      ] });
    }

    function IssueDetail({ context, issue, onQuote, quoteNotice, busyPending, onTogglePending }) {
      const facts = (context.facts || []).filter((fact) => (issue.fact_refs || []).includes(fact.fact_id));
      const pending = (context.pending_items || []).filter((item) => item.issue_ref === issue.issue_id);
      return jsxs('div', { className: 'cb-reading-detail', children: [
        // 争点标题按 §19.2 的 15/24/500：它不撑成页面标题，但要比正文高半档。
        jsx('div', { style: { ...H3, fontSize: 15, lineHeight: LH_READING, padding: `0 ${PAD_X}`, marginBottom: 4 }, children: issue.title || '争点标题待确认' }),
        jsx('div', { style: NOTE, children: `${issue.issue_id}${issue.display_id ? ` · 展示编号 ${issue.display_id}` : ''} · 状态：${issueStatusLabel(issue.status)}` }),
        jsx('div', { style: { padding: `8px ${PAD_X}` }, children: [
          // 每个视图只有一个明显主操作：它是 40px，其它动作保持 36px（§12.2）。
          jsx('button', { type: 'button', className: 'cb-primary', style: { ...BUTTON, minHeight: PRIMARY_HEIGHT },
            onClick: () => onQuote(issue), children: '引用到对话' }),
        ] }),
        quoteNotice && jsx('div', { role: 'status', style: { ...NOTE, marginBottom: 8 }, children: quoteNotice }),
        // 立场、反对意见、证据缺口、下一步按用户要求整块删去；有内容时改由「办案备注」承载。
        // 办案备注是独立字段，不与立场混同：实测真实案件的办案记录写在这里，而 current_position 为空。
        issue.note && jsxs('section', { className: 'cb-content', style: CONTENT, children: [
          jsx('div', { style: NOTE, children: '办案备注' }),
          jsx('div', { className: 'cb-reading-text', style: { whiteSpace: 'pre-wrap', padding: `0 ${PAD_X}` }, children: issue.note }),
        ] }),
        jsxs('section', { className: 'cb-content', style: CONTENT, children: [
          jsx('div', { style: NOTE, children: `关联事实 · ${facts.length}` }),
          facts.length ? facts.map((fact) => jsxs('div', { className: 'cb-reading-item', children: [
            jsx('span', { className: 'cb-reading-text', style: { display: 'block' }, children: fact.text || '内容待核' }),
            jsx('span', { className: 'cb-reading-meta', style: { display: 'block' }, title: `原编码：${fact.kind || '—'} / ${fact.material_grade || '—'}`,
              children: `${fact.fact_id || '编号待补'} · ${factKindLabel(fact.kind)} · 材料性质：${materialGradeLabel(fact.material_grade)} · ${factVerificationLabel(fact.verification)}` }),
          ] }, fact.fact_id)) : empty('本案未登记与该争点关联的事实')] }),
        jsxs('section', { className: 'cb-content', style: CONTENT, children: [
          jsx('div', { style: NOTE, children: `关联待办 · ${pending.length}` }),
          pending.length ? pending.map((item) => jsx(PendingRow, { item, busy: busyPending,
            onTogglePending, showIssueRef: false }, item.item_id)) : empty('无关联待办')] }),
      ] });
    }

    /**
     * 案件上下文：单列列表与争点详情。
     * 页头（导航行 + 小标签 + 筛选行）合并为一个吸顶块：
     * 往下滑条目时"当前在看哪一案、哪一类、筛了什么"始终可见；一个吸顶块也避免了
     * 两个 sticky 叠同一个 top 互相遮挡的问题。
     */
    function ContextDetail({ context, sub, onSub, onQuote, onBack, onOpenMatter,
      quoteNotice, busyPending, onTogglePending, busyFact, onToggleFact }) {
      const [selectedId, setSelectedId] = useState(null);
      // 筛选状态是本组件的本地态：组件按 matter.id 挂了 key，切案件自动重置；
      // 切小标签时在 onClick 里显式重置。
      const [factFilter, setFactFilter] = useState({ verification: 'all', kind: 'all' });
      const [pendingFilter, setPendingFilter] = useState('all');
      const [issueQuery, setIssueQuery] = useState('');
      useEffect(() => { setSelectedId(null); setFactFilter({ verification: 'all', kind: 'all' }); setPendingFilter('all'); setIssueQuery(''); }, [sub, context.matter?.id]);
      const selected = (context.issues || []).find((issue) => issue.issue_id === selectedId) || null;
      const counts = context.counts || {};
      const allFacts = context.facts || [];
      const allPending = context.pending_items || [];
      const facts = allFacts.filter((fact) => factMatchesFilter(fact, factFilter));
      const pending = allPending.filter((item) => pendingMatchesFilter(item, pendingFilter));
      // 事实类别筛选项只列出本案真实出现的取值，标签复用 factKindLabel。
      const factKinds = [...new Set(allFacts.map((fact) => fact.kind || 'unknown'))];
      const rows = sub === 'facts'
        ? facts.map((fact) => ({ key: fact.fact_id, fact }))
        : sub === 'issues'
          ? (context.issues || []).filter(issue => [issue.title, issue.issue_id].filter(Boolean).join(' ').toLowerCase().includes(issueQuery.trim().toLowerCase())).map((issue) => ({ key: issue.issue_id, title: issue.title || '标题待确认',
              meta: `${issue.issue_id || '身份待确认'} · 状态：${issueStatusLabel(issue.status)} · 关联事实 ${(issue.fact_refs || []).length}`,
              issue }))
          : pending.map((item) => ({ key: item.item_id, item }));
      const totals = { facts: counts.facts || 0, issues: counts.issues || 0, pending: counts.pending_items || 0 };
      // 未完成数在本地按 isSettledPending 重算，而不是用 Core 的 counts.pending_open：
      // 同一个"已了结"判断既要驱动计数、又要驱动加粗与复选框，口径必须一致。
      const unfinished = allPending.filter((item) => !isSettledPending(item.status)).length;
      const filterNote = sub === 'facts' && (factFilter.verification !== 'all' || factFilter.kind !== 'all')
        ? `显示 ${facts.length} / 共 ${allFacts.length} 条`
        : sub === 'pending' && pendingFilter !== 'all' ? `显示 ${pending.length} / 共 ${allPending.length} 条` : '';
      const head = jsxs('div', { style: { ...HEAD_STICKY, marginBottom: 12 }, children: [
        // 两个出口各司其职、且都真实可达：回案件列表 / 打开该案件的详情视图。
        // 文案不能由"有没有详情可回"决定：进入上下文时 detail 必为 null（choose 与 goContext 都清），
        // 那样两个入口会退化成一个——只剩回列表，案件详情再也回不去（已实测到过）。
        // 「重新读取」全面板只有标题行右上角那一个：它在上下文页同样重读上下文（refresh('context')），
        // 这里不再放第二个（用户要求，2026-10-03）。
        jsxs('div', { className: 'cb-breadcrumb', children: [
          jsx('button', { type: 'button', style: QUIET_BREADCRUMB, onClick: onBack, children: '← 案件资料' }),
          onOpenMatter && jsx('button', { type: 'button', style: QUIET_BREADCRUMB, onClick: onOpenMatter, children: '律师工作底稿 ›' }),
          jsx('span', { className: 'cb-filter-note', style: TINY, 'aria-live': 'polite', children: sub === 'issues' && issueQuery.trim() ? `${rows.length}/${(context.issues || []).length}` : filterNote }),
        ] }),
        // 案件名统一由公共 Shell 的「当前案件」承载，子页直接进入业务标签。
        !context.issues?.length && !context.facts?.length && !context.pending_items?.length
          && empty('本案尚未登记事实、争点或待办。'),
        // 筛选行：事实按核验状态+类别，待办按状态；与标签行同在吸顶块内，筛选条件始终可见。
        sub === 'facts' && jsxs('div', { className: 'cb-filter', children: [
          jsx(FilterSelect, { label: '按核验状态筛选', value: factFilter.verification, options: FACT_VERIFICATION_GROUPS,
            onChange: value => setFactFilter(current => ({ ...current, verification: value })) }),
          jsx(FilterSelect, { label: '按事实类别筛选', value: factFilter.kind,
            options: [['all', '全部类别'], ...factKinds.map(kind => [kind, kind === 'unknown' ? '类别待确认' : factKindLabel(kind)])],
            onChange: value => setFactFilter(current => ({ ...current, kind: value })) }),
        ] }),
        sub === 'pending' && jsxs('div', { className: 'cb-filter', children: [
          jsx(FilterSelect, { label: '按状态筛选', value: pendingFilter, options: PENDING_FILTERS, onChange: setPendingFilter }),
        ] }),
        sub === 'issues' && jsx('div', { className: 'cb-filter', children:
          jsx('input', { 'aria-label': '搜索争点', placeholder: '搜索争点', value: issueQuery,
            style: { ...INPUT, fontSize: SECONDARY_FONT }, onChange: event => setIssueQuery(event.target.value) }) }),
      ] });
      // 只有争点行可点开详情；事实行是只读浏览；待办行带复选框（写回状态），行本身不展开详情。
      // cb-reading-list 是列表分割线的落点（事实行与待办行之间）；没有这个类名，CSS 规则就没有落脚处。
      const list = jsxs('div', { className: 'cb-reading-list', style: { paddingTop: 0 }, children: [
        rows.map((row) => (row.issue
          ? jsx(HoverRow, { reading: true, selected: selectedId === row.issue.issue_id, onClick: () => setSelectedId(row.issue.issue_id),
            children: jsxs('span', { children: [jsx('strong', { className: 'cb-object-title', children: row.title }),
              jsx('span', { style: { ...MUTED, display: 'block' }, children: row.meta })] }) }, row.key)
          : row.item
            ? jsx(PendingRow, { item: row.item, busy: busyPending, onTogglePending, showIssueRef: true }, row.key)
            : row.fact
              ? jsx(FactRow, { fact: row.fact, busy: busyFact, onToggleFact }, row.key)
              : jsx('div', { className: 'cb-reading-item',
                children: [jsx('div', { className: 'cb-reading-text', children: row.title }),
                  jsx('div', { className: 'cb-reading-meta', children: row.meta })] }, row.key))),
        !rows.length && empty((sub === 'facts' ? '暂无事实' : sub === 'issues' ? '暂无争点' : '暂无待办')
          + (filterNote ? '（当前筛选条件下）' : '')),
        (context.warnings || []).length > 0 && jsx('div', { style: NOTICE_BOX,
          children: context.warnings.map((warning) => errorLabel(warning, '案件存在待核事项。')).join('；') }),
      ] });
      // 单列详情：保留显式返回列表入口。
      const detail = selected
        ? jsxs('div', { children: [
          jsx('div', { style: { padding: `4px ${PAD_X}` }, children: jsx('button', {
            type: 'button', style: QUIET, onClick: () => setSelectedId(null), children: '← 争点列表' }) }),
          jsx(IssueDetail, { context, issue: selected, onQuote, quoteNotice, busyPending, onTogglePending }),
        ] })
        : empty(sub === 'issues' ? '选择一条争点查看详情与引用入口' : '浏览事实，勾选待办更新状态');
      return jsxs('div', { children: [head, selected ? detail : list] });
    }

    function ContextTabs({ sub, onSub, context }) {
      const counts = context?.counts || {};
      const totals = { facts: counts.facts || 0, issues: counts.issues || 0, pending: counts.pending_items || 0 };
      const unfinished = (context?.pending_items || []).filter((item) => !isSettledPending(item.status)).length;
      return jsx('div', { className: 'cb-context-tabs', role: 'tablist', 'aria-label': '案件上下文模块',
        style: { display: 'flex', gap: 12, borderBottom: `1px solid ${BORDER}`, margin: `8px ${PAD_X} 0` },
        children: subTabs.map(([id, title]) => jsx('button', { type: 'button', className: 'cb-tab', role: 'tab',
          'aria-pressed': sub === id, 'aria-selected': sub === id,
          style: { ...QUIET, lineHeight: '22px', color: sub === id ? TEXT_PRIMARY : TEXT_TERTIARY,
            fontWeight: sub === id ? 500 : 400, borderBottom: sub === id ? `2px solid ${TEXT_PRIMARY}` : '2px solid transparent',
            borderRadius: 0, padding: '6px 0' }, onClick: () => onSub(id),
          children: id === 'pending' ? `${title} ${unfinished}/${totals[id]}` : `${title} ${totals[id]}` }, id)) });
    }

    function WorkspaceShell({ tab, onChoose, onRefresh, loading, matter, follow, manual, onReset, onPick, error, workpaperActive = false, contextActive = false, materialActive = false, sub, onSub, context, onMatterPage }) {
      return jsxs('div', { className: 'cb-workspace-shell', style: { paddingTop: 8, paddingBottom: 4 }, children: [
          jsxs('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between',
            padding: `0 ${PAD_X}` }, children: [
            jsx('h3', { style: H1, children: workpaperActive ? '律师工作底稿' : contextActive ? '案件上下文' : materialActive ? '案件资料' : '案件工作台' }),
            // 「重新读取」全面板只有这一个（右上角固定）：在上下文页同样重读上下文
            // （refresh('context') → syncFollow），子页内不再放第二个（用户要求，2026-10-03）。
            jsx('button', { type: 'button', style: QUIET, disabled: loading,
              onClick: onRefresh, children: '重新读取' }),
          ] }),
          // 面板顶部这一行就是案件详情页的标题：案件名 20/28/500（§5.1 子页标题／§5.3 案件名），
          // 下面紧跟它的阶段与身份——原来这两处在详情页里又写了一遍（用户 2026-10-03：重复了）。
          // 切换与恢复跟随是次级操作（13/20），路径与来源是技术信息（12/18）；层级靠字号，不靠灰底。
          jsxs('details', { className: 'cb-context-actions', children: [
            jsxs('summary', { className: 'cb-current-summary', 'aria-label': '当前案件与更多操作', children: [
              jsxs('span', { className: 'cb-current', style: { flex: 1, minWidth: 0 }, children: [
                // 未选择案件时也用**同一套标题格式**：「当前案件：待选择」。
                // 原来这里只有一行裸文本提示：字号继承正文，又占不满 .cb-current 预留的 48px 信息槽
                // （名称 28 + 小字 18 = 46），于是它到下方搜索框之间空出一大截——用户 2026-10-04 截图
                // 指出「选择案件后间距正常，未选择时太远」。标题 + 小字两行铺满同一个信息槽，间距就一致了。
                jsx('span', { className: 'cb-current-line', title: matter?.name || '',
                  children: jsxs('span', { children: [jsx('span', { className: 'cb-current-label', children: '当前案件：' }),
                    jsx('span', { className: 'cb-current-name', children: matter?.name || '待选择' })] }) }),
                // 小字与选中后的「阶段待确认 · 上诉人」同格式同位置（12/18 次级色、紧跟名称下方）。
                matter?.name
                  ? matterMeta(matter) && jsx('span', { className: 'cb-current-meta', children: matterMeta(matter) })
                  : jsx('span', { className: 'cb-current-meta', children: '选择案件后查看详情与上下文' }),
              ] }),
              jsx('span', { className: 'cb-arrow', 'aria-hidden': true,
                style: { width: 16, textAlign: 'center', flexShrink: 0, color: TEXT_TERTIARY } }),
            ] }),
            jsxs('div', { style: { display: 'flex', gap: 12, flexWrap: 'wrap' }, children: [
              jsx('button', { type: 'button', style: QUIET_SMALL, onClick: () => onChoose('cases'), children: '切换案件' }),
              manual && jsx('button', { type: 'button', style: QUIET_SMALL,
                onClick: onReset, children: '恢复跟随会话' }),
            ] }),
            jsx('div', { className: 'cb-technical', style: NOTE, children: `工作区：${follow.cwd || '未登记'}` }),
            jsx('div', { className: 'cb-technical', style: NOTE, children: `选择来源：${manual ? '手动选择（仅当前会话）' : follow.source === 'reference' ? '最近已发送引用' : '跟随会话工作区'}` }),
          ] }),
          (workpaperActive || materialActive) && jsx('nav', { role: 'tablist', 'aria-label': '案件页面',
            style: { display: 'flex', gap: 20, padding: `0 ${PAD_X}`, flexWrap: 'wrap' },
            children: [['main','律师工作底稿'],['materials','案件资料']].map(([id,label]) => jsx('button', {
              type: 'button', role: 'tab', className: 'cb-tab', 'aria-selected': id === 'main' ? workpaperActive : materialActive,
              onClick: () => onMatterPage?.(id), style: { ...QUIET, borderRadius: 0, padding: '6px 0 8px',
                borderBottom: `2px solid ${(id === 'main' ? workpaperActive : materialActive) ? TEXT_PRIMARY : 'transparent'}`,
                fontWeight: (id === 'main' ? workpaperActive : materialActive) ? 500 : 400 }, children: label }, id)) }),
          // 页面顺序固定为：标题、案件选择、横向Tab。
          contextActive && ContextTabs({ sub, onSub, context }),
          !manual && follow.status === 'ambiguous' && jsxs('div', { style: { marginTop: 8 }, children: [
            caption('会话关联多个案件，请选择本次办理的案件。'),
            ...(follow.candidates || []).map((entry) => jsx('button', {
              type: 'button', style: BUTTON, onClick: () => onPick(entry),
              children: entry.name }, entry.id)),
          ] }),
          error && jsx('div', { role: 'alert', style: NOTICE_BOX, children: error }),
          loading && jsx('div', { role: 'status', style: NOTE, children: '正在读取…' }),
        ] });
    }

    // 六模块底稿视图；全部写入通过Core，不维护浏览器持久化事实库。
    const WORKPAPER_TABS = [['overview','案件概况'],['timeline','事实与时间线'],['progress','进度与思路'],['issues','争议焦点'],['strategy','诉讼策略'],['tasks','庭审准备']];
    const workpaperViews = new Map();
    const workpaperDrafts = new Map();
    const WPCSS = `
    .cbw{display:flex;flex-direction:column;min-height:0;height:100%;font-size:14px;line-height:24px;color:${TEXT_PRIMARY};position:relative;overflow:hidden}
    .cbw button{font:inherit;font-size:12px;line-height:22px;min-height:36px;border:0;border-radius:10px;background:transparent;color:${TEXT_SECONDARY};padding:6px 8px;cursor:pointer}
    .cbw button:not([role=tab]):not(.cbw-tab):not(.cb-quiet-nav):hover{background:${HOVER}}
    .cbw button:disabled{opacity:.45;cursor:default}
    .cbw button:focus-visible,.cbw textarea:focus-visible,.cbw input:focus-visible,.cbw select:focus-visible{outline:2px solid currentColor;outline-offset:2px}
    .cbw .cbw-primary{background:${TEXT_PRIMARY};color:${PANE_BG};min-height:40px;padding:8px 14px}
    .cbw .cbw-secondary{border:1px solid ${BORDER}}
    .cbw-toolbar{display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;padding:4px 0 8px;flex:none}
    .cbw-meta{font-size:12px;line-height:18px;color:${TEXT_TERTIARY}}
    .cbw-tabstrip{display:flex;align-items:stretch;min-width:0;flex:none;border-bottom:1px solid ${BORDER}}
    .cbw .cbw-tab-arrow{flex:none;width:28px;padding:0;min-height:38px;background:transparent!important;border-radius:0}
    .cbw-tabs{display:flex;overflow-anchor:none;min-width:0;flex:1;gap:22px;overflow-x:auto;scrollbar-width:none}
    .cbw-tabs::-webkit-scrollbar{display:none}
    .cbw .cbw-tab{font-size:14px;flex:none;white-space:nowrap;border-radius:0;padding:6px 0 8px;min-height:38px;border-bottom:2px solid transparent;background:transparent!important}
    .cbw .cbw-tab[aria-selected=true]{color:${TEXT_PRIMARY};font-weight:500;border-color:${TEXT_PRIMARY}}
    .cbw-reading{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;padding:24px 0 32px;scrollbar-gutter:stable}
    .cbw-intro{margin-bottom:24px}.cbw-intro h3{font-size:16px;line-height:24px;font-weight:500;margin:0 0 5px}
    .cbw h4{font-size:14px;line-height:24px;font-weight:500;margin:0}
    .cbw-block{margin-bottom:24px}.cbw-blockhead{display:flex;justify-content:space-between;align-items:start;gap:8px;flex-wrap:wrap;min-height:36px;margin-bottom:6px}
    .cbw-blockhead h4{padding-top:6px}.cbw-actions{display:flex;align-items:center;gap:4px;flex-wrap:wrap}.cbw-blockhead .cbw-actions{margin-left:auto}
    .cbw p{margin:0 0 10px;line-height:24px;overflow-wrap:anywhere}.cbw p:last-child{margin-bottom:0}
    /* 底稿未建立：整页空状态只占阅读轨，文字 14/22 次级色，动作是标准次级按钮。
       间距归 .cbw-empty 的 gap（16px），不靠段落默认外边距——未注入 WPCSS 时按钮会退回宿主原生边框（用户 2026-10-22 截图）。 */
    .cbw-empty{display:flex;flex-direction:column;align-items:flex-start;gap:16px;max-width:720px}
    .cbw p.cbw-emptytext{font-size:14px;line-height:22px;color:${TEXT_SECONDARY};margin:0;overflow-wrap:anywhere}
    .cbw .cbw-link{color:${TEXT_PRIMARY};font-size:inherit;line-height:inherit;min-height:0;padding:0;display:inline;text-decoration:underline;text-underline-offset:3px;background:transparent!important;border-radius:0;text-align:left}
    .cbw strong{font-weight:500}.cbw-md h4{margin:16px 0 10px}.cbw-md ul{padding-left:20px;margin:8px 0 16px}.cbw-md li{margin:6px 0}
    .cbw-table{overflow-x:auto;margin:12px 0 20px}.cbw-table table{border-collapse:collapse;min-width:100%;font-size:13px;line-height:22px}.cbw-table th,.cbw-table td{border-bottom:1px solid ${BORDER};text-align:left;vertical-align:top;padding:10px 10px 10px 0;min-width:90px;max-width:480px;overflow-wrap:anywhere}.cbw-table th{font-weight:500;color:${TEXT_SECONDARY}}
    .cbw-editor,.cbw-request{background:${SURFACE};padding:12px;border-radius:14px;margin:8px 0 16px}.cbw textarea,.cbw input,.cbw select{box-sizing:border-box;font:inherit;font-size:14px;line-height:24px;border:1px solid ${BORDER};border-radius:10px;background:${PANE_BG};color:${TEXT_PRIMARY};padding:10px 12px;max-width:100%}
    .cbw textarea{width:100%;min-height:112px;resize:vertical}.cbw input[type=text]{width:100%;min-height:40px}.cbw select{font-size:12px;padding:5px 8px;min-height:36px}
    .cbw .cbw-label{display:block;font-size:12px;color:${TEXT_SECONDARY};margin:8px 0 6px}.cbw-editor .cbw-actions,.cbw-request .cbw-actions{justify-content:flex-end;margin-top:10px}
    .cbw-note{padding:12px 14px;background:${SURFACE};border-radius:12px;font-size:12px;line-height:20px;color:${TEXT_SECONDARY};margin:12px 0 20px}
    .cbw-error{color:var(--dsw-alias-label-danger,#a34d35);font-size:12px;line-height:20px;padding:10px 0;white-space:pre-wrap}
    .cbw-candidate{border:1px solid ${BORDER};border-radius:14px;overflow:hidden;margin:12px 0 24px}.cbw-candidatehead{background:${SURFACE};padding:12px 14px;display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:13px;font-weight:500}
    .cbw-hunk{padding:14px;border-top:1px solid ${BORDER}}.cbw-diff-old,.cbw-diff-new{white-space:pre-wrap;overflow-wrap:anywhere;padding:10px 12px;border-radius:8px;margin:6px 0;line-height:24px}
    .cbw-diff-old{background:color-mix(in srgb,#b06040 10%,${PANE_BG});text-decoration:line-through;text-decoration-color:#b18c7c}.cbw-diff-new{background:color-mix(in srgb,#50845c 12%,${PANE_BG})}
    .cbw-issue{padding-bottom:8px;margin-bottom:32px;border-bottom:1px solid ${BORDER}}.cbw-issue:last-child{border-bottom:0}.cbw-issuehead{display:flex;justify-content:space-between;align-items:start;gap:8px;margin-bottom:16px;flex-wrap:wrap}.cbw-issuehead h3{font-size:15px;line-height:24px;font-weight:500;margin:6px 0 4px}
    .cbw-task{display:grid;grid-template-columns:20px minmax(0,1fr);gap:12px;margin-bottom:24px}.cbw-task input[type=checkbox]{width:17px;height:17px;margin:3px 0 0;accent-color:currentColor;padding:0}.cbw-task-editor textarea{height:64px;min-height:64px;line-height:22px;padding:8px 10px}
    .cbw-task-result{border-left:2px solid ${BORDER};padding-left:12px;margin-top:10px;font-size:13px;line-height:22px}.cbw-task.done .cbw-tasktitle{font-weight:500;color:${TEXT_SECONDARY}}
    .cbw-archived{border-top:1px solid ${BORDER};padding-top:14px;margin-top:20px}.cbw-archived summary{font-size:12px;color:${TEXT_SECONDARY};cursor:pointer}.cbw-restore{display:flex;justify-content:space-between;gap:8px;margin:10px 0}
    .cbw-footer{flex:none;font-size:11px;line-height:18px;color:${TEXT_TERTIARY};border-top:1px solid ${BORDER};padding:8px 0}
    .cbw-report{display:flex;flex-direction:column;min-height:0;height:100%}.cbw-reporthead{flex:none;display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid ${BORDER}}.cbw-reporthead > button:first-child{margin-inline-start:-8px}.cbw-reportbody{flex:1;min-height:0;overflow:auto;padding:20px 0 32px}.cbw-history{padding:12px 0;border-bottom:1px solid ${BORDER};font-size:13px;line-height:22px}

    .cbw{container-type:inline-size;min-width:0}.cbw-reading>*{min-width:0}
    .cbw-discovery{margin:16px 0;font-size:14px;line-height:24px;overflow-wrap:anywhere}
    .cbw-discovery summary,.cbw-suggestion-summary{cursor:pointer;font-size:13px;line-height:20px;color:${TEXT_SECONDARY};padding:8px 0}
    .cbw-suggestion-summary{padding:12px 14px}.cbw-discovery .cbw-meta{margin:8px 0}
    .cbw-discovery .cbw-actions{margin-top:8px}.cbw-discovery textarea{margin-top:8px}
    .cbw-discovery summary:focus-visible,.cbw-suggestion-summary:focus-visible{outline:2px solid currentColor;outline-offset:2px}
    .cbw-diff-old{background:${SURFACE};text-decoration:none}.cbw-diff-new{background:${SURFACE}}
    @container (min-width:720px){.cbw-compare{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:16px}}
    `;
    function WorkpaperTabs({ module, history, onSwitch }) {
      const rail = useRef(null), selectedModule = useRef(module), revealFrame = useRef(null), [edges, setEdges] = useState({ left: false, right: false });
      selectedModule.current = module;
      function measure() {
        const el = rail.current;
        if (!el) return;
        const next = { left: el.scrollLeft > 1, right: el.scrollWidth - el.clientWidth - el.scrollLeft > 1 };
        setEdges((old) => old.left === next.left && old.right === next.right ? old : next);
      }
      function reveal(focus = false) {
        const el = rail.current, selected = el?.querySelector(`[data-module="${selectedModule.current}"]`);
        if (!el || !selected) return;
        const bounds = el.getBoundingClientRect(), tab = selected.getBoundingClientRect();
        if (tab.left < bounds.left) el.scrollLeft -= bounds.left - tab.left;
        else if (tab.right > bounds.right) el.scrollLeft += tab.right - bounds.right;
        if (focus) selected.focus({ preventScroll: true });
        measure();
      }
      // 箭头显隐会改变轨道宽度；下一帧再校正，避免按旧宽度显露后仍被截断。
      function settleReveal() {
        reveal();
        if (!window.requestAnimationFrame) return;
        if (revealFrame.current !== null) window.cancelAnimationFrame(revealFrame.current);
        revealFrame.current = window.requestAnimationFrame(() => {
          reveal();
          revealFrame.current = window.requestAnimationFrame(() => { revealFrame.current = null; reveal(); });
        });
      }
      useEffect(() => {
        const el = rail.current;
        if (!el) return;
        const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(settleReveal);
        observer?.observe(el.parentElement); for (const child of el.children) observer?.observe(child);
        const resized = settleReveal;
        window.addEventListener('resize', resized);
        const fonts = typeof document === 'undefined' ? null : document.fonts;
        fonts?.addEventListener?.('loadingdone', resized);
        settleReveal();
        return () => { if (revealFrame.current !== null) window.cancelAnimationFrame?.(revealFrame.current); observer?.disconnect(); window.removeEventListener('resize', resized); fonts?.removeEventListener?.('loadingdone', resized); };
      }, []);
      useEffect(() => { settleReveal(); }, [module]);
      const move = (direction) => { const el = rail.current; if (el) el.scrollBy({ left: direction * Math.max(40, el.clientWidth * .8), behavior: 'smooth' }); };
      return jsxs('div', { className: 'cbw-tabstrip', children: [
        edges.left && jsx('button', { type: 'button', className: 'cbw-tab-arrow cb-quiet-nav', 'aria-label': '向左滚动底稿标签', onClick: () => move(-1), children: '‹' }),
        jsx('nav', { ref: rail, className: 'cbw-tabs', role: 'tablist', 'aria-label': '律师底稿模块', onScroll: measure,
          onKeyDown: (e) => {
            if (!['ArrowLeft','ArrowRight','Home','End'].includes(e.key)) return;
            e.preventDefault();
            const old = WORKPAPER_TABS.findIndex(([key]) => key === module);
            const index = e.key === 'Home' ? 0 : e.key === 'End' ? WORKPAPER_TABS.length - 1 : (old + (e.key === 'ArrowRight' ? 1 : WORKPAPER_TABS.length - 1)) % WORKPAPER_TABS.length;
            onSwitch(WORKPAPER_TABS[index][0]);
            rail.current?.querySelector(`[data-module="${WORKPAPER_TABS[index][0]}"]`)?.focus({ preventScroll: true });
          }, children: WORKPAPER_TABS.map(([id,title]) => jsx('button', { type: 'button', className: 'cbw-tab', role: 'tab', 'data-module': id,
            tabIndex: module === id ? 0 : -1, 'aria-selected': !history && module === id, onClick: () => onSwitch(id), children: title }, id)) }),
        edges.right && jsx('button', { type: 'button', className: 'cbw-tab-arrow cb-quiet-nav', 'aria-label': '向右滚动底稿标签', onClick: () => move(1), children: '›' }),
      ] });
    }
    const blockKey = (block) => block.id.replace(/\.(title|position|facts|law|pending|extra-\d+)$/, '');
    function workpaperDiff(base, text) {
      const old = base.split(/\n\n/), next = text.split(/\n\n/);
      return Array.from({ length: Math.max(old.length, next.length) }, (_, index) => ({ index, old: old[index] || '', next: next[index] || '' })).filter((x) => x.old !== x.next);
    }
    function WorkpaperMarkdown({ text, links = [], onOpen, onAnchor }) {
      function inline(value) {
        const clean = String(value).replace(/<a\s+id="[^"]+"\s*><\/a>/g, '');
        const regex = /(\[([^\]]+)\]\(([^)]+)\)|\[([^\]]+)\]\[([^\]]+)\]|\*\*([^*]+)\*\*)/g;
        const nodes = []; let last = 0, match;
        while ((match = regex.exec(clean))) {
          if (match.index > last) nodes.push(clean.slice(last, match.index));
          if (match[6]) nodes.push(jsx('strong', { children: match[6] }, match.index));
          else {
            const label = match[2] || match[4], target = match[3];
            const link = links.find((l) => l.label === label && (!target || l.target === target)) || { label, target, kind: target?.startsWith('#') ? 'anchor' : 'missing' };
            nodes.push(link.kind === 'external' && /^https?:\/\//.test(link.target)
              ? jsx('a', { className: 'cbw-link', href: link.target, target: '_blank', rel: 'noopener noreferrer', children: label }, match.index)
              : jsx('button', { type: 'button', className: 'cbw-link', onClick: () => link.kind === 'anchor' ? onAnchor?.(link.target.slice(1)) : onOpen?.(link), children: label }, match.index));
          }
          last = regex.lastIndex;
        }
        if (last < clean.length) nodes.push(clean.slice(last));
        return nodes;
      }
      const lines = String(text || '').split('\n'), nodes = [];
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!line.trim() || /^<!-- (?:cb|cbw):/.test(line) || /^\[[^\]]+\]:\s/.test(line)) continue;
        if (line.startsWith('|')) {
          const rows = [];
          while (i < lines.length && lines[i].startsWith('|')) { if (!/^\|\s*[-: ]+\|/.test(lines[i])) rows.push(lines[i]); i++; }
          i--;
          nodes.push(jsx('div', { className: 'cbw-table', children: jsx('table', { children: jsx('tbody', { children: rows.map((row, r) => {
            const anchor = row.match(/<a\s+id="([^"]+)"/);
            return jsx('tr', { id: anchor?.[1], children: row.replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((cell, c) => jsx(r === 0 ? 'th' : 'td', { children: inline(cell.trim()) }, c)) }, r);
          }) }) }) }, i)); continue;
        }
        const header = line.match(/^#{1,4}\s+(.+)/), anchor = line.match(/<a\s+id="([^"]+)"/);
        nodes.push(jsx(header ? 'h4' : 'p', { id: anchor?.[1], children: inline(header ? header[1] : line.replace(/^>\s?/, '')) }, i));
      }
      return jsx('div', { className: 'cbw-md', children: nodes });
    }
    /**
     * 底稿未建立时的整页空状态。
     *
     * 必须自带 WPCSS：这是唯一不经过正文视图的底稿分支，漏注入时 `.cbw button` 的
     * 透明/圆角重置与 `.cbw-reading` 的 24px 阅读轨都不生效，按钮退回宿主原生方框
     * （用户 2026-10-22 截图指出）。文字落在页面轨 P，动作是 36px 次级按钮。
     */
    function WorkpaperEmpty({ onMaterials }) {
      return jsxs('div', { className: 'cbw', children: [jsx('style', { children: WPCSS }),
        jsx('div', { className: 'cbw-reading', children: jsxs('div', { className: 'cbw-empty', children: [
          jsx('p', { className: 'cbw-emptytext', children: '本案尚未建立律师工作底稿。可在当前对话中按模板起草。' }),
          jsx('button', { type: 'button', className: 'cbw-empty-action', style: BUTTON, onClick: onMaterials, children: '查看案件资料' }),
        ] }) })] });
    }
    /** 底稿读取中 / 读取失败：与空状态共用阅读轨，避免首屏闪出一段无内边距的裸文本。 */
    function WorkpaperLoading({ error }) {
      return jsxs('div', { className: 'cbw', children: [jsx('style', { children: WPCSS }),
        jsx('div', { className: 'cbw-reading', children: error
          ? jsx('div', { className: 'cbw-error', role: 'alert', children: error })
          : jsx('div', { className: 'cbw-meta', role: 'status', children: '正在读取律师工作底稿…' }) })] });
    }
const paperIcons={
panel:'M4 4h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1M9 4v16',
size:'M5 3h14v18H5zM10 18h4',wide:'M2 4h20v13H2zM8 21h8M12 17v4',
more:'M4 12h.2m7.7 0h.2m7.7 0h.2',doc:'M5 3h9l5 5v13H5zM14 3v6h5M9 13h6M9 17h4',
clock:'M4 7a9 9 0 1 1-1 8M3 3v5h5M12 7v5l3 2',
chart:'M4 20V4M4 20h17M8 15l4-5 3 3 5-7',scale:'M12 3v17M7 21h10M3 7l9-2 9 2M5 7l-3 8h6zM19 7l-3 8h6zM2 15q3 4 6 0M16 15q3 4 6 0',
flag:'M5 21V4q4-2 8 0t7 0v10q-4 2-7 0t-8 0',check:'M5 5h3M16 5h3v16H5V5M9 3h6v4H9zM8 14l3 3 5-6',
md:'M3 5h18v14H3zM6 15V9l3 3 3-3v6M17 9v6m-2-2 2 2 2-2',
edit:'M14 5l5 5M4 20l1-5L17 3q1-1 2 0l2 2q1 1 0 2L9 19z',ai:'M11 3q0 9 9 9-9 0-9 9 0-9-9-9 9 0 9-9M19 2v5M16.5 4.5h5',
right:'M9 6l6 6-6 6',down:'M6 9l6 6 6-6',x:'M6 6l12 12M18 6L6 18',link:'M10 14l4-4M8 10l-3 3a4 4 0 0 0 6 6l3-3M10 8l3-3a4 4 0 0 1 6 6l-3 3',
quote:'M4 6h6v7l-4 5H4l3-5H4zM14 6h6v7l-4 5h-2l3-5h-3z',list:'M4 6h1M4 12h1M4 18h1M9 6h11M9 12h11M9 18h11',
chat:'M3 4h18v13H9l-5 4V17H3zM7 9h10M7 13h5',calendar:'M4 5h16v16H4zM4 10h16M8 3v4M16 3v4'};
    // 融合页沿用底稿编辑器和 Core 数据，目录仅改变浏览位置。
    const verticalCSS = `
    .cb-book{display:flex;flex:1;min-height:0;min-width:0;container:book / inline-size;color:${TEXT_PRIMARY}}
    .cb-book *{box-sizing:border-box}
    .cb-book svg{flex:none;width:17px;height:17px}
    .cb-book .cb-catalog{display:flex;flex-direction:column;flex:none;width:clamp(196px,21cqw,247px);overflow-y:scroll;overflow-x:hidden;scrollbar-gutter:stable;scrollbar-width:thin;scrollbar-color:var(--dsw-alias-border-l2,#9996) transparent;padding:22px 19px 16px 0;border-right:1px solid ${BORDER}}
    .cb-book .cb-catalog::-webkit-scrollbar,.cb-book .cbw-reading::-webkit-scrollbar{width:7px}
    .cb-book .cb-catalog::-webkit-scrollbar-thumb,.cb-book .cbw-reading::-webkit-scrollbar-thumb{background:color-mix(in srgb,currentColor 16%,transparent);border-radius:6px}
    .cb-catalog button{display:flex;align-items:center;gap:11px;min-height:39px;flex:none;width:100%;padding:6px 11px;margin:0 0 3px;border:0;border-radius:8px;background:transparent;color:${TEXT_SECONDARY};font:inherit;font-size:14px;cursor:pointer;text-align:left}
    .cb-catalog button:hover{background:${HOVER}}
    .cb-catalog button[aria-current]{color:${TEXT_PRIMARY};background:color-mix(in srgb,currentColor 7%,transparent);font-weight:500}
    .cb-catalog .cb-short{display:none}
    .cb-catalog .cb-children{border-left:1px solid ${BORDER};margin:6px 0 10px 19px;padding-left:12px}
    .cb-children button{position:relative;min-height:32px;gap:9px;font-size:13px;padding:6px 6px;margin:1px 0;line-height:20px}
    .cb-children button span:first-child{flex:none;white-space:nowrap;font-variant-numeric:tabular-nums}
    .cb-children button span:last-child{min-width:0;overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow-wrap:anywhere}
    .cb-children button[aria-current]{color:var(--dsw-alias-state-business-primary,#4674cd);background:transparent}
    .cb-children button[aria-current]:before{content:"";position:absolute;left:-14px;top:7px;bottom:7px;width:2px;background:currentColor;border-radius:2px}
    .cb-catalog .cb-extras{margin-top:12px;border-top:1px solid ${BORDER};padding-top:10px}
    .cb-extras button{font-size:13px;min-height:34px}
    .cb-book .cbw{height:auto;flex:1;min-width:0;max-width:930px;margin-inline:auto}
    .cb-book:not(.cb-folded) .cbw{padding-left:clamp(24px,4cqw,52px)}
    .cb-book .cbw-reading{padding:22px 3px 36px;scrollbar-width:thin;scrollbar-gutter:stable;scrollbar-color:var(--dsw-alias-border-l2,#9996) transparent;overflow-wrap:anywhere}
    .cb-book .cbw-reading p{font-size:14px;line-height:1.85}
    .cb-book .cbw-issue{border:0;margin:0;padding:0}
    .cb-book .cbw-blockhead{min-height:28px;margin-bottom:6px;align-items:center}
    .cb-book .cbw h4{padding-top:0;font-size:15px;line-height:22px;font-weight:500}
    .cb-book .cbw-block{margin-bottom:24px}
    .cb-book .cbw-actions button,.cb-book .cbw .cb-inline button{font-size:13px;padding:4px 6px;min-height:30px;display:inline-flex;align-items:center;gap:6px}
    .cb-book .cbw .cb-inline{display:flex;gap:4px 8px;align-items:center;flex-wrap:wrap;min-width:0;font-size:13px;color:${TEXT_TERTIARY}}
    .cb-book .cb-inline svg{width:15px;height:15px}
    .cb-book .cb-inline select{font:inherit;width:auto;max-width:100%;background:transparent;color:${TEXT_SECONDARY};border:0;padding:3px}
    .cb-book .cbw .cb-title{font-size:20px;font-weight:500;line-height:1.5;margin:12px 0}
    .cb-book .cbw .cb-links{margin:0 0 18px;padding:0 0 14px;border-bottom:1px solid ${BORDER}}
    .cb-book .cbw .cb-links button{padding-inline:0;margin-right:10px}
    .cb-book .cbw .cb-links button.cb-link-muted{color:${TEXT_TERTIARY}}
    .cb-book .cbw .cb-links button.cb-link-muted:hover{color:${TEXT_SECONDARY}}
    .cb-book .cbw button.cb-rail-toggle{width:28px;height:28px;min-height:28px;padding:0;justify-content:center;border-radius:7px;color:${TEXT_SECONDARY}}
    .cb-book .cb-issue-code{display:inline-flex;align-items:center;height:19px;padding:0 6px;border-radius:5px;background:color-mix(in srgb,currentColor 6%,transparent);color:${TEXT_SECONDARY};font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;line-height:16px;white-space:nowrap}
    .cb-book .cbw button.cb-quote-btn{height:28px;min-height:28px;padding:0 10px;border-radius:7px;border:1px solid ${BORDER};color:${TEXT_PRIMARY};font-size:12px;line-height:18px;font-weight:500}
    .cb-book .cbw .cb-end{justify-content:space-between;margin-top:24px;border-top:1px solid ${BORDER};padding-top:10px}
    .cb-book .cbw .cb-end button{max-width:100%;text-align:left;white-space:normal}
    .cb-book .cbw > .cbw-candidate{max-height:55%;overflow:auto}
    .cb-book .cb-long~svg{margin-left:auto}
    .cb-book .cbw button.cb-paper-count{height:26px;min-height:26px;padding:0 8px;border-radius:6px;background:color-mix(in srgb,currentColor 6%,transparent);color:${TEXT_PRIMARY};font-variant-numeric:tabular-nums;border:0;flex:none}
    .cb-book .cbw button.cb-paper-count[aria-expanded=true]{color:${TEXT_PRIMARY};background:${HOVER}}
    .cb-book .cbw button.cb-document-select{width:100%;max-width:100%;flex:none}
    .cb-book .cb-evidence{padding:6px 0 16px;display:flex;flex-wrap:wrap;gap:8px}
    .cb-book .cb-evidence button,.cb-book .cbw button.cbw-link{border-radius:5px;background:color-mix(in srgb,#547fe3 10%,transparent)!important;text-decoration:none;font-size:12px;color:var(--dsw-alias-state-business-primary,#4674cd);margin:0 2px 0 0;padding:0 5px;line-height:18px;min-height:19px}
    @media (hover:hover) and (pointer:fine){
      .cb-book .cbw-block:not(:hover):not(:focus-within)>.cbw-blockhead .cbw-actions{opacity:0.55}
    }
    .cb-drawer-backdrop,.cb-picker-backdrop{position:fixed;inset:0;z-index:2147483050;display:flex}
    .cb-drawer-backdrop{justify-content:flex-end;background:rgba(15,23,42,.12)}
    .cb-picker-backdrop{align-items:center;justify-content:center;padding:20px;background:rgba(15,23,42,.2)}
    .cb-drawer{width:min(440px,calc(100vw - 24px));height:100%;display:flex;flex-direction:column;background:var(--dsw-alias-bg-layer-1,#fff);color:${TEXT_PRIMARY};border-left:1px solid var(--dsw-alias-border-l2,#e5e7eb);box-shadow:0 16px 40px rgba(0,0,0,.14)}
    .cb-picker-modal{width:min(480px,calc(100vw - 32px));max-height:min(560px,calc(100dvh - 48px));display:flex;flex-direction:column;border-radius:12px;border:1px solid var(--dsw-alias-border-l2,#e5e7eb);background:var(--dsw-alias-bg-layer-1,#fff);color:${TEXT_PRIMARY};box-shadow:0 16px 40px rgba(0,0,0,.16);overflow:hidden}
    .cb-overlay-head{flex:none;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:14px 16px;border-bottom:1px solid var(--dsw-alias-border-l2,#e5e7eb)}
    .cb-overlay-head h4{margin:0;font-size:14px;line-height:20px;font-weight:500;color:${TEXT_PRIMARY}}
    .cb-overlay-close{flex:none;width:28px;height:28px;min-height:28px;padding:0;border:0;border-radius:7px;background:transparent;color:${TEXT_SECONDARY};display:inline-flex;align-items:center;justify-content:center;cursor:pointer}
    .cb-overlay-close:hover{background:${HOVER};color:${TEXT_PRIMARY}}
    .cb-overlay-search{padding:12px 16px 8px;flex:none}
    .cb-overlay-search input{width:100%;height:32px;min-height:32px;padding:0 10px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2,#e5e7eb);background:var(--dsw-alias-bg-layer-1,#fff);color:${TEXT_PRIMARY};font-size:13px;line-height:18px;box-sizing:border-box}
    .cb-overlay-body{flex:1;min-height:0;overflow-y:auto;padding:12px 16px 20px;display:grid;align-content:start;gap:12px}
    .cb-mini-section{display:grid;gap:6px}
    .cb-mini-label{font-size:12px;line-height:18px;font-weight:500;color:${TEXT_SECONDARY}}
    .cb-mini-note{margin:0;padding:10px 12px;border-radius:10px;background:${SURFACE};font-size:13px;line-height:20px;color:${TEXT_PRIMARY};white-space:pre-wrap;overflow-wrap:anywhere}
    .cb-mini-list{display:grid;gap:0;border:1px solid var(--dsw-alias-border-l2,#e5e7eb);border-radius:10px;padding:0 12px;background:var(--dsw-alias-bg-layer-1,#fff)}
    .cb-mini-row{display:flex;align-items:flex-start;gap:10px;padding:10px 0;min-width:0}
    .cb-mini-row + .cb-mini-row{border-top:1px solid var(--dsw-alias-border-l2,#e5e7eb)}
    .cb-mini-row input[type=checkbox]{flex:none;width:15px;height:15px;margin:2.5px 0 0;accent-color:var(--dsw-alias-state-business-primary,#4D6BFE);cursor:pointer}
    .cb-mini-copy{flex:1;min-width:0;display:grid;gap:3px}
    .cb-mini-title{font-size:13px;line-height:20px;font-weight:400;color:${TEXT_PRIMARY};overflow-wrap:anywhere}
    .cb-mini-title[data-done=true]{color:${TEXT_SECONDARY};text-decoration:line-through}
    .cb-mini-meta{font-size:12px;line-height:17px;color:${TEXT_SECONDARY};overflow-wrap:anywhere}
    .cb-mini-action{flex:none;height:26px;min-height:26px;padding:0 9px;border-radius:6px;border:1px solid var(--dsw-alias-border-l2,#e5e7eb);background:transparent;color:${TEXT_PRIMARY};font-size:12px;line-height:18px;font-weight:500;cursor:pointer;white-space:nowrap}
    .cb-mini-action:hover:not(:disabled){background:${HOVER}}
    .cb-mini-empty{margin:0;padding:8px 0;font-size:13px;line-height:20px;color:${TEXT_SECONDARY}}
    @container book (max-width:710px){
      .cb-book .cb-catalog{width:137px;padding:15px 9px 10px 0}
      .cb-catalog button{font-size:13px;padding:4px;gap:6px}
      .cb-catalog .cb-children{margin-left:5px;padding-left:7px}
      .cb-children button[aria-current]:before{left:-9px}
      .cb-book:not(.cb-folded) .cbw{padding-left:14px}
      .cb-book .cbw .cb-title{font-size:18px}
      .cb-book .cbw-reading p{font-size:14px}
      .cb-book .cbw-reading{padding-top:12px}
      .cb-catalog .cb-short+svg{display:none}
    }
    @container book (max-width:450px){
      .cb-book .cb-catalog{width:55px;padding-right:6px}
      .cb-catalog button{flex-direction:column;gap:3px;justify-content:center;font-size:11px;min-height:50px}
      .cb-catalog .cb-long,.cb-catalog .cb-children{display:none}
      .cb-catalog .cb-short{display:inline}
      .cb-book:not(.cb-folded) .cbw{padding-left:10px}
      .cb-book .cbw .cb-inline{gap:2px 6px}
      .cb-book .cbw .cb-inline .cb-icon-text{display:none}
      .cb-book .cbw .cb-inline button:has(.cb-icon-text){padding:3px 5px}
      .cb-book .cbw .cb-inline button{font-size:12px;margin:0}
    }`;
    function glyph(name) {
      return jsx('svg', {viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:1.6,
        strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true,children:jsx('path',{d:paperIcons[name]})});
    }
    // 仅移除可明确辨识的标题编号，保留金额、日期、小数和案号。
    function navigationTitle(text) {
      return text.replace(/^\s*(?:(?:\d{1,3}[.．](?!\d)|\d{1,3}[、)]|[一二三四五六七八九十百]+、|[（(][一二三四五六七八九十百\d]+[）)])\s*)/u,'') || text;
    }
    // 融合大标题展示：在 navigationTitle 基础上剥离尾部 (ISS-0001) 等内部编号，编号改放面包屑胶囊。
    function cleanIssueTitle(text) {
      const stripped = navigationTitle(String(text || '')).replace(/\s*[（(]\s*ISS-\d+\s*[)）]\s*$/i, '').trim();
      return stripped || text;
    }
    function issueGroups(blocks) {
      const groups=new Map();
      for(const b of blocks) {
        if(b.module!=='issues') continue;
        const key=blockKey(b);
        if(!groups.has(key)) groups.set(key,{key,blocks:[],ids:new Set()});
        const group=groups.get(key);
        group.blocks.push(b);
        if(b.kind==='issue_title') group.title=b;
        for(const id of b.issue_refs||[]) group.ids.add(id);
      }
      return [...groups.values()].map((g,i)=>({...g,index:i,
        label:g.title?.heading?.trim() || [...g.ids].join('、') || '争点 '+(i+1)}));
    }
    function PaperRail({module,history,groups,current,choose,switchModule,toggleHistory,openMD}) {
      const [collapsed,setCollapsed]=useState(false);
      const expanded=module==='issues'&&!history&&!collapsed;
      function entry(id,text,short,symbol,active,run) {
        return jsxs('button',{type:'button',title:text,'aria-label':text,'aria-current':active?'page':undefined,
          'aria-expanded':id==='issues'&&groups.length>0?expanded:undefined,
          onClick:run,children:[glyph(symbol),jsx('span',{className:'cb-long',children:text}),jsx('span',{className:'cb-short',children:short}),
            id==='issues' && groups.length>0 && glyph(expanded?'down':'right')]},id);
      }
      return jsxs('nav',{className:'cb-catalog','aria-label':'底稿目录',children:[
        ...WORKPAPER_TABS.flatMap(([id,name],i)=>{
          const selected=id===module&&!history;
          const button=entry(id,name,['概况','事实','进度','争点','策略','庭审'][i],
            ['doc','clock','chart','scale','flag','check'][i],selected,()=>{
              if(id==='issues' && selected && groups.length) {setCollapsed(x=>!x);return;}
              setCollapsed(false);switchModule(id);
            });
          if(id!=='issues'||!expanded||!groups.length) return [button];
          return [button,jsx('div',{className:'cb-children',children:groups.map(g=>jsxs('button',{
            type:'button',title:g.label,'aria-current':current===g?'location':undefined,onClick:()=>choose(g.key),
            children:[jsx('span',{children:String(g.index+1).padStart(2,'0')}),jsx('span',{children:navigationTitle(g.label)})]},g.key))},'children')];
        }),
        jsxs('div',{className:'cb-extras',children:[
          entry('history',history?'返回底稿':'修改记录','记录','clock',history,toggleHistory),
          entry('md','查看 Markdown','原文','md',false,openMD)]})
      ]});
    }
    function WorkpaperView({ integrated, remote, sessionId, matterPath, inputActions, openFile, onMaterials, scope }) {
      const [view, setView] = useState(null), [module, setModule] = useState(workpaperViews.get(scope)?.module || 'issues');
      const [materialKey,setMaterialKey]=useState(null);
      const [railFolded,setRailFolded]=useState(false);
      const [drawer,setDrawer]=useState(null);
      const railHidden=Boolean(integrated?.hidden || railFolded);
      useEffect(()=>{
        if(!drawer || !globalThis.document?.addEventListener) return;
        const onKey=e=>{ if(e.key==='Escape') setDrawer(null); };
        globalThis.document.addEventListener('keydown',onKey);
        return ()=>globalThis.document.removeEventListener('keydown',onKey);
      },[!!drawer]);
      const [selection,setSelection]=useState(()=>({path:workpaperViews.get(scope)?.path,key:workpaperViews.get(scope)?.issue}));
      const groups=integrated&&view?.blocks?issueGroups(view.blocks):[];
      const selectedKey=(selection.path===view?.path && groups.some(g=>g.key===selection.key)) ? selection.key : groups[0]?.key;
      const positionKey=integrated ? JSON.stringify([view?.path,module,module==='issues'?selectedKey:null]) : module;
      const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState('');
      const [drafts, setDrafts] = useState(workpaperDrafts.get(scope)?.drafts || {}), [requests, setRequests] = useState(workpaperDrafts.get(scope)?.requests || {}), [taskDrafts, setTaskDrafts] = useState(workpaperDrafts.get(scope)?.taskDrafts || {});
      const [report, setReport] = useState(null), [history, setHistory] = useState(false), [comparison, setComparison] = useState(null);
      const [hunkDrafts, setHunkDrafts] = useState(workpaperDrafts.get(scope)?.hunkDrafts || {});
      const draftSnapshot = useRef(null), sourceImpacts = useRef([]);
      draftSnapshot.current = { drafts, requests, taskDrafts, hunkDrafts };
      useEffect(() => () => { workpaperDrafts.set(scope, draftSnapshot.current); }, [scope]);
      const viewRef = useRef(null), alive = useRef(true), reading = useRef(null), positions = useRef(workpaperDrafts.get(scope)?.positions || {}), requestedPath = useRef(workpaperViews.get(scope)?.path);
      const loading = useRef(false), generation = useRef(0), currentModule = useRef(module);
      currentModule.current = positionKey;
      function keep(value) {
        if (!alive.current) return;
        viewRef.current = value;
        setView((old) => JSON.stringify(old) === JSON.stringify(value) ? old : value);
      }
      async function load({ reconcile = true, inspectSources = false } = {}) {
        if (loading.current) return; loading.current = true; const ticket = ++generation.current;
        try {
          let next = unwrap(await remote.workpaperRead({ sessionId, matterPath, path: requestedPath.current, inspectSources }));
          if (!alive.current || ticket !== generation.current) return;
          if (next.external_changed && reconcile) {
            const response = unwrap(await remote.workpaperSync({ sessionId, matterPath, payload: { path: next.path, matter_id: next.matter_id, document_hash: next.document_hash } }));
            if (response.status === 'saved') next = response.current;
            else if (response.status === 'structure_conflict') setNotice(response.message);
          }
          if (inspectSources) sourceImpacts.current = (next.impacts || []).filter((i) => i.external);
          else next.impacts = [...(next.impacts || []), ...sourceImpacts.current.filter((i) => !(next.impacts || []).some((v) => v.candidate_id === i.candidate_id))];
          keep(next);
        } catch (failure) { if (alive.current) setError(errorLabel(failure, '底稿读取失败：' + String(failure?.message || failure).replace(/(?:token|api[_-]?key)=[^\s]+/gi, '凭据已隐藏').slice(0, 240))); }
        finally { loading.current = false; }
      }
      useEffect(() => {
        alive.current = true; void load({ inspectSources: true });
        const timer = setInterval(() => { if (typeof document === 'undefined' || !document.hidden) void load(); }, 2000);
        const focus = () => void load({ inspectSources: true });
        if (typeof window !== 'undefined') window.addEventListener('focus', focus);
        return () => { if (reading.current) positions.current[currentModule.current] = reading.current.scrollTop; draftSnapshot.current.positions = positions.current; alive.current = false; generation.current++; clearInterval(timer); if (typeof window !== 'undefined') window.removeEventListener('focus', focus); };
      }, [matterPath, sessionId]);
      function switchModule(next) {
        if (!history && reading.current) positions.current[currentModule.current] = reading.current.scrollTop;
        setHistory(false); setModule(next); workpaperViews.set(scope, { module: next, path: view?.path, issue:selectedKey });
      }
      function toggleHistory() {
        if (!history && reading.current) positions.current[currentModule.current] = reading.current.scrollTop;
        setHistory(!history);
      }
      useEffect(() => { if (reading.current) reading.current.scrollTop = history ? 0 : positions.current[positionKey] || 0; }, [positionKey, report, history, view?.status]);
      const base = (value = viewRef.current) => ({ path: value.path, matter_id: value.matter_id, document_hash: value.document_hash, state_hash: value.state_hash });
      async function write(payload, after, method = 'workpaperEdit') {
        setBusy(payload.block_id || payload.task_id || 'save'); setError('');
        try {
          let result = unwrap(await remote[method]({ sessionId, matterPath, payload: { ...base(), ...payload } }));
          if (!alive.current) return;
          if (result.status === 'stale') { setNotice(result.message); if (result.current) keep(result.current); return; }
          if (result.status === 'conflict') {
            if (result.current) keep(result.current);
            if (payload.operation === 'edit' || method === 'workpaperDecide' && !payload.action) {
              const b = result.current?.blocks.find((x) => x.id === payload.block_id);
              setComparison({ payload, method, after, current: b?.text || b?.heading || '', incoming: payload.text || result.incoming || '', message: result.message });
            } else setNotice(result.message || '记录已变化，请核对后重试。');
            return;
          }
          if (result.current) keep(result.current); after?.();
          await load({ inspectSources: true });
          setNotice(method === 'workpaperDecide' ? '候选已处理，底稿与文件已同步。' : '已保存到共同案件底稿。');
        } catch (failure) { if (alive.current) setError(errorLabel(failure, '保存失败，编辑内容已保留')); }
        finally { if (alive.current) setBusy(''); }
      }
      function editBlock(b) { setDrafts((all) => ({ ...all, [b.id]: all[b.id] || { text: b.kind === 'issue_title' ? b.heading : b.text, base: base(), original: b.text } })); }
      function cancelEdit(id) { setDrafts((all) => { const copy = { ...all }; delete copy[id]; return copy; }); }
      async function askAI(b, options = {}) {
        const instruction = options.instruction || requests[b.id]?.trim(); if (!instruction) { setNotice('请先说明希望怎么修改。'); return; }
        setBusy(b.id); setError('');
        try {
          if (!inputActions?.captureInsertion || !inputActions?.insertText) throw new Error('当前会话输入框不可用。');
          const span = inputActions.captureInsertion();
          const value = unwrap(await remote.workpaperRequest({ sessionId, matterPath, payload: { ...base(), block_id: b.id, instruction, ...options } }));
          if (!alive.current) return;
          if (!inputActions.insertText(value.prompt + '\n', span)) throw new Error('输入框已有变化，未覆盖草稿。请重新发起。');
          setNotice('修改请求已插入当前对话；确认输入框内容并发送后，候选将回到本段。');
          setRequests((all) => { const next = { ...all }; delete next[b.id]; return next; });
          await load();
        } catch (failure) { setError(errorLabel(failure, 'AI请求未发送')); }
        finally { setBusy(''); }
      }
      async function openLink(link) {
        setError('');
        if (link.kind === 'external') { setNotice('该链接为外部网页，请在原文中通过宿主打开：' + link.target); return; }
        if (link.kind !== 'file') { setError(link.reason || '关联文件不存在，请核对来源链接。'); return; }
        try {
          const resource = unwrap(await remote.workpaperResource({ sessionId, matterPath, path: link.path }));
          if (reading.current) positions.current[currentModule.current] = reading.current.scrollTop;
          if (resource.kind === 'native') { openFile(resource.path); return; }
          if (reading.current) positions.current[currentModule.current] = reading.current.scrollTop;
          setReport({ ...resource, parent: report });
        } catch (failure) { setError(errorLabel(failure, '报告打开失败')); }
      }
      const md = (text, links = view?.links || []) => jsx(WorkpaperMarkdown, { text, links, onOpen: openLink, onAnchor: (id) => {
        switchModule('timeline'); setTimeout(() => { reading.current?.querySelector(`[id="${String(id).replace(/["\\]/g,'')}"]`)?.scrollIntoView({ block: 'center' }); }, 0);
      } });
      function findingNode(b, c) {
        const key = 'finding:' + c.candidate_id;
        return jsxs('details', { className: 'cbw-discovery', children: [
          jsx('summary', { children: (c.kind === 'impact' ? '影响提示：' : 'AI 发现：') + String(c.text).split(/\n\s*\n/)[0] }),
          jsx('div', { className: 'cbw-meta', children: [...(c.fact_refs || []), ...(c.issue_refs || [])].join(' · ') }),
          md(c.text, c.source_links || []),
          jsx('div', { className: 'cbw-meta', children: '候选待审阅；来源核对不等于事实真实性确认。' }),
          jsx('textarea', { 'aria-label': '要登记的核实事项', placeholder: '采纳为待办前，填写或粘贴具体核实问题。', value: hunkDrafts[key] || '', onChange: (e) => setHunkDrafts((all) => ({ ...all, [key]: e.target.value })) }),
          jsxs('div', { className: 'cbw-actions', children: [
            jsx('button', { disabled: !!busy, onClick: () => askAI(b, { instruction: '继续研究以下疑点，先核对关联上下文及必要原件，再提出本段修改候选：\n' + c.text, issue_refs: c.issue_refs || b.issue_refs, fact_refs: c.fact_refs || [] }), children: '继续研究' }),
            jsx('button', { disabled: !!busy || !hunkDrafts[key]?.trim(), onClick: () => write({ candidate_id: c.candidate_id, action: 'accept', text: hunkDrafts[key] }, () => setHunkDrafts((all) => { const next = { ...all }; delete next[key]; return next; }), 'workpaperDecide'), children: '采纳为待办' }),
            jsx('button', { disabled: !!busy, onClick: () => write({ candidate_id: c.candidate_id, action: 'discard' }, null, 'workpaperDecide'), children: '忽略' }),
          ] }),
        ] }, c.candidate_id);
      }

      function candidateNode(b, c) {
        const hunks = workpaperDiff(c.base_text, c.text);
        const draftKey = (i) => c.candidate_id + ':' + c.base_text + ':' + i;
        function accept(indices, complete = false) {
          if (drafts[b.id]) { setNotice('请先保存或取消本段人工编辑，再采用候选。'); return; }
          let value = b.text; const candidateParagraphs = c.text.split(/\n\n/);
          for (const i of indices) {
            const h = hunks[i], next = hunkDrafts[draftKey(i)] ?? h.next;
            candidateParagraphs[h.index] = next;
            if (h.old && value.includes(h.old)) value = value.replace(h.old, next);
            else if (!h.old) value += '\n\n' + next;
            else { setComparison({ payload: { ...base(), candidate_id: c.candidate_id, block_id: b.id, text: c.text, resolved: true, complete: true }, method: 'workpaperDecide', current: b.text, incoming: c.text, message: '这段候选的原文已变化，请比较后采用。' }); return; }
          }
          void write({ candidate_id: c.candidate_id, block_id: b.id, text: value, candidate_text: candidateParagraphs.join('\n\n'), complete, resolved: false }, () => {
            setHunkDrafts({});
          }, 'workpaperDecide');
        }
        return jsxs('details', { className: 'cbw-candidate', children: [
          jsx('summary', { className: 'cbw-suggestion-summary', children: '有修改建议' }),
          jsxs('div', { className: 'cbw-candidatehead', children: [jsx('span', { children: '✧ AI 修改候选' }), jsx('button', { disabled: !!busy, onClick: () => write({ candidate_id: c.candidate_id, action: 'discard' }, null, 'workpaperDecide'), children: '放弃候选' })] }),
          jsx('p', { className: 'cbw-meta', style: { padding: '10px 14px 0' }, children: c.instruction }),
          ...hunks.map((h, i) => jsxs('div', { className: 'cbw-hunk', children: [
            jsxs('div', { className: 'cbw-compare', children: [
              jsxs('div', { children: [jsx('div', { className: 'cbw-meta', children: '原文' }), jsx('div', { className: 'cbw-diff-old', children: h.old || '（新增段落）' })] }),
              jsxs('div', { children: [jsx('div', { className: 'cbw-meta', children: '建议修改 · 可直接手改' }), jsx('textarea', { 'aria-label': '手改候选第' + (i+1) + '段', value: hunkDrafts[draftKey(i)] ?? h.next, onChange: (event) => setHunkDrafts((all) => ({ ...all, [draftKey(i)]: event.target.value })) })] }),
            ] }),
            jsx('div', { className: 'cbw-actions', style: { justifyContent: 'flex-end', marginTop: 8 }, children: jsx('button', { className: 'cbw-secondary', disabled: !!busy, onClick: () => accept([i], hunks.length === 1), children: '采用此段' }) }),
          ] }, i)),
          jsx('div', { className: 'cbw-actions', style: { padding: 14, justifyContent: 'flex-end' }, children: jsx('button', { className: 'cbw-primary', disabled: !!busy, onClick: () => accept(hunks.map((_, i) => i), true), children: '采用剩余段落' }) }),
        ] }, c.candidate_id);
      }
      function blockNode(b, primary=false) {
        const draft = drafts[b.id], candidate = (view.candidates || []).filter((c) => c.block_id === b.id);
        const impacts = (view.impacts || []).filter((c) => c.block_id === b.id);
        return jsxs('section', { className: 'cbw-block', 'data-block-id': b.id, children: [
          jsxs('div', { className: 'cbw-blockhead', children: [jsx('h4', { children: b.label }), jsxs('div', { className: 'cbw-actions', children: [!primary && jsx('button', { onClick: () => editBlock(b), children: '编辑' }), !primary && jsx('button', { onClick: () => setRequests((all) => ({ ...all, [b.id]: all[b.id] || '' })), children: '✧ 请 AI 修改' }), (b.module === 'timeline' || b.id.endsWith('.facts')) && jsx('button', { disabled: !!busy, onClick: () => askAI(b, { kind: 'finding', instruction: '检查本段明确关联事实的主体、金额、时间、陈述差异及证据缺口；保留普通差异的可能解释。' }), children: '检查疑点' })] })] }),
          draft ? jsxs('div', { className: 'cbw-editor', children: [
            jsx('textarea', { 'aria-label': '编辑' + b.label, value: draft.text, onChange: (event) => setDrafts((all) => ({ ...all, [b.id]: { ...draft, text: event.target.value } })) }),
            jsx('div', { className: 'cbw-meta', children: '修改当前底稿口径；完整研究另行保留并提示同步。' }),
            jsxs('div', { className: 'cbw-actions', children: [jsx('button', { onClick: () => cancelEdit(b.id), children: '取消' }), jsx('button', { className: 'cbw-primary', disabled: !!busy, onClick: () => write({ ...draft.base, operation: 'edit', block_id: b.id, text: draft.text }, () => cancelEdit(b.id)), children: busy === b.id ? '正在保存…' : '保存修改' })] }),
          ] }) : md(b.text),
          Object.hasOwn(requests, b.id) && jsxs('div', { className: 'cbw-request', children: [
            jsx('label', { className: 'cbw-label', children: '针对这一段提出修改要求' }), jsx('textarea', { 'aria-label': 'AI修改要求', placeholder: '例如：保留不利材料，补充判断条件，并链接已有检索报告。', value: requests[b.id], onChange: (event) => setRequests((all) => ({ ...all, [b.id]: event.target.value })) }),
            jsxs('div', { className: 'cbw-actions', children: [jsx('button', { onClick: () => setRequests((all) => { const next = { ...all }; delete next[b.id]; return next; }), children: '取消' }), jsx('button', { className: 'cbw-primary', disabled: !!busy, onClick: () => askAI(b), children: '交给当前 AI' })] }),
          ] }),
          (view.requests || []).some((r) => r.block_id === b.id) && jsx('div', { className: 'cbw-meta', children: '修改请求已登记，等待当前对话生成候选。' }),
          ...impacts.map((c) => findingNode(b,c)),
          ...candidate.map((c) => c.kind === 'finding' ? findingNode(b,c) : candidateNode(b,c)),
        ] }, b.id);
      }
      function taskNode(t) {
        const draft = taskDrafts[t.id];
        return jsxs('article', { className: 'cbw-task' + (t.done ? ' done' : ''), children: [
          jsx('input', { type: 'checkbox', checked: t.done, disabled: !!busy, 'aria-label': t.title, onChange: () => write({ operation: 'task', task_id: t.id, status: t.done ? 'open' : 'completed' }) }),
          jsxs('div', { children: [jsx('div', { className: 'cbw-tasktitle', children: t.title }), jsx('div', { className: 'cbw-meta', children: [t.id,t.issue_ref,t.due ? '期限 ' + t.due : ''].filter(Boolean).join(' · ') }),
            t.done && jsxs('div', { className: 'cbw-task-result', children: [jsx('div', { children: t.result || '已完成，未填写核实结果' }), jsx('div', { className: 'cbw-meta', children: '来源：' + (t.source || '未登记') + '；事项完成不自动证明事实真实。' }), jsx('button', { onClick: () => setTaskDrafts((all) => ({ ...all, [t.id]: { result: t.result || '', source: t.source || '' } })), children: '补充结果' })] }),
            draft && jsxs('div', { className: 'cbw-editor cbw-task-editor', children: [
              jsx('label', { className: 'cbw-label', children: '核实结果与仍存在的限制（可选）' }), jsx('textarea', { 'aria-label': '核实结果', value: draft.result, onChange: (e) => setTaskDrafts((all) => ({ ...all, [t.id]: { ...draft, result: e.target.value } })) }),
              jsx('label', { className: 'cbw-label', children: '来源或材料位置（可选）' }), jsx('input', { type: 'text', 'aria-label': '核实来源', value: draft.source, onChange: (e) => setTaskDrafts((all) => ({ ...all, [t.id]: { ...draft, source: e.target.value } })) }),
              jsxs('div', { className: 'cbw-actions', children: [jsx('button', { onClick: () => setTaskDrafts((all) => { const copy = { ...all }; delete copy[t.id]; return copy; }), children: '取消' }), jsx('button', { className: 'cbw-primary', disabled: !!busy, onClick: () => write({ operation: 'task', task_id: t.id, status: 'completed', ...draft }, () => setTaskDrafts((all) => { const copy = { ...all }; delete copy[t.id]; return copy; })), children: '保存结果' })] }),
            ] }),
          ] }),
        ] }, t.id);
      }
      if (!view) return WorkpaperLoading({ error });
      if (view.status === 'missing') return WorkpaperEmpty({ onMaterials });
      const currentGroup = groups.find(g=>g.key===selectedKey) || groups[0];
      function chooseIssue(key) {
        if (reading.current && !history) positions.current[positionKey] = reading.current.scrollTop;
        setSelection({path:view.path,key});
        setHistory(false);
        workpaperViews.set(scope,{module:'issues',path:view.path,issue:key});
      }
      function action(text,run,symbol,disabled=false) {
        const compact=symbol==='edit'||symbol==='ai';
        return jsxs('button',{type:'button',disabled,onClick:run,'aria-label':text,title:text,children:[symbol&&glyph(symbol),compact?jsx('span',{className:'cb-icon-text',children:text}):text]},text);
      }
      function integratedIssue(g) {
        const title=g.title, body=g.blocks.filter(b=>b.kind!=='issue_title');
        const ids=[...g.ids], context=integrated.context;
        const matching=ids.length===1 ? (context?.issues||[]).filter(x=>x.issue_id===ids[0]) : [];
        const issue=matching.length===1?matching[0]:null;
        const facts=issue?(context.facts||[]).filter(f=>issue.fact_refs?.includes(f.fact_id)):[];
        const pending=issue?(context.pending_items||[]).filter(t=>t.issue_ref===issue.issue_id):[];
        const pendingOpen=pending.filter(t=>!isSettledPending(t.status)).length;
        const tasks=issue?view.tasks.filter(t=>t.issue_ref===issue.issue_id):[];
        // 仅展示在此争点正文明确引用且经 Core 判定为案内文件的材料。
        const linkedFiles=new Map();
        for(const {text} of g.blocks) {
          for(const m of (text||'').matchAll(/\[([^\]\n]+)\]\(([^)\n]+)\)/g)) {
            const link=view.links?.find(l=>l.kind==='file' && l.label===m[1] && l.target===m[2].trim().replace(/^<|>$/g,''));
            if(link) linkedFiles.set(link.path,link);
          }
        }
        const hasInlineFacts=g.blocks.some(b=>/\[事实\s*\d+[^\]]*\]\([^)]+\)|#fact/i.test(b.text||''));
        const issueCode=ids.length===1?ids[0]:'';
        const hasTitleContent=title && (drafts[title.id] || Object.hasOwn(requests,title.id) ||
          (title.text||'').replace(/ISS-\d+/g,'').trim() || [...view.candidates||[],...view.impacts||[],...view.requests||[]].some(c=>c.block_id===title.id));
        const foldBtn=!integrated?.hidden && jsx('button',{type:'button',className:'cb-rail-toggle',
          'aria-label':railFolded?'展开目录':'收起目录',title:railFolded?'展开目录':'收起目录',
          onClick:()=>setRailFolded(x=>!x),children:glyph('panel')});
        return jsxs('article',{className:'cbw-issue',children:[
          jsxs('div',{className:'cb-inline',children:[
            foldBtn,
            '争议焦点',glyph('right'),
            jsx(integrated.picker||'select',{'aria-label':'切换争点',value:g.key,onChange:e=>chooseIssue(e.target.value),
              ...(integrated.picker?{triggerLabel:String(g.index+1).padStart(2,'0')+' / '+String(groups.length).padStart(2,'0'),
                wrapOptions:true,className:'cb-paper-count',listClassName:'dsh-wp-board-options',style:{height:26,padding:'0 8px',borderRadius:6}}:{}),
              children:groups.map(row=>jsx('option',{value:row.key,title:row.label,children:(row.index+1)+' · '+navigationTitle(row.label)},row.key))}),
            issueCode && jsx('span',{className:'cb-issue-code',children:issueCode}),
            jsx('span',{style:{flex:1}}),
            issue && jsxs('button',{type:'button',className:'cb-quote-btn',disabled:!!busy,
              onClick:()=>integrated.quote(issue,context),children:[glyph('quote'),'引用到对话']})
          ]}),
          jsx('h3',{className:'cb-title',children:cleanIssueTitle(g.label)}),
          jsxs('div',{className:'cb-inline cb-links',children:[
            issue
              ? (facts.length > 0
                  ? jsx('button',{type:'button',onClick:()=>setDrawer({kind:'facts',issueId:issue.issue_id}),children:[glyph('list'),'关联事实 '+facts.length]})
                  : jsx('button',{type:'button',className:'cb-link-muted',onClick:()=>switchModule('timeline'),children:[glyph('list'),hasInlineFacts?'事实与时间线':'关联事实 0']}))
              : action('事实与时间线',()=>switchModule('timeline'),'list'),
            linkedFiles.size > 0
              ? action('相关材料 '+linkedFiles.size,()=>setMaterialKey(materialKey===g.key?null:g.key),'link')
              : null,
            issue && pending.length > 0
              ? jsxs('button',{type:'button',className:pendingOpen===0?'cb-link-muted':undefined,
                  onClick:()=>setDrawer({kind:'pending',issueId:issue.issue_id}),
                  children:[glyph('check'),'待核事项 '+pendingOpen]})
              : null,
            issue && jsx('button',{type:'button',onClick:()=>setDrawer({kind:'issue',issueId:issue.issue_id}),children:[glyph('scale'),'争点详情']})
          ]}),
          materialKey===g.key && linkedFiles.size>0 && jsxs('div',{className:'cb-evidence',children:[
            ...[...linkedFiles.values()].map(link=>jsx('button',{onClick:()=>openLink(link),title:link.path,children:link.label},link.path))]}),
          hasTitleContent && blockNode(title),
          ...body.map(b=>blockNode(b,false)),
          tasks.length>0 && jsxs('section',{children:[jsx('h4',{children:'关联庭审准备'}),...tasks.map(taskNode)]}),
          jsxs('div',{className:'cb-inline cb-end',children:[
            jsxs('div',{children:[title&&action('改标题',()=>editBlock(title)),action('移出',()=>write({operation:'hide',issue_key:g.key}),null,!!busy)]}),
            groups[g.index+1]?action('下一节　'+cleanIssueTitle(groups[g.index+1].label),()=>chooseIssue(groups[g.index+1].key)):
              action('下一节　诉讼策略',()=>switchModule('strategy'))
          ]})
        ]},g.key);
      }
      const groupKeys = [...new Set(view.blocks.filter((b) => b.module === 'issues').map(blockKey))];
      const visibleBlocks = view.blocks.filter((b) => b.module === module);
      const toolbar = jsxs('div', { className: 'cbw-toolbar', children: [
        jsx('span', { className: 'cbw-meta', children: Object.keys(drafts).length ? `${Object.keys(drafts).length}处未保存` : busy ? '正在保存…' : '共同底稿 · 已读取' }),
        jsxs('div', { className: 'cbw-actions', children: [jsx('button', { className: 'cb-quiet-nav', onClick: () => openFile(view.path), children: '打开 MD' }), jsx('button', { className: 'cb-quiet-nav', onClick: toggleHistory, children: history ? '返回底稿' : '修改记录' })] }),
      ] });
      const reader = jsxs('div', { className: 'cbw', children: [jsx('style', { children: WPCSS }),
        error && jsx('div', { className: 'cbw-error', role: 'alert', children: error }),
        report ? jsxs('div', { className: 'cbw-report', children: [jsxs('div', { className: 'cbw-reporthead', children: [jsx('button', { style: QUIET, onClick: () => setReport(report.parent || null), children: '← 返回' }), jsx('button', { onClick: () => openFile(report.path), children: '打开原文' })] }), jsx('div', { className: 'cbw-reportbody', children: md(report.text, report.links) })] }) : jsxs(React.Fragment, { children: [
          !integrated ? toolbar : (busy || Object.keys(drafts).length>0) && jsx('div',{className:'cbw-meta',children:busy?'正在保存…':Object.keys(drafts).length+' 处未保存'}),
          view.documents.length > 1 && jsx(integrated?.picker||'select', {
            ...(integrated?.picker?{className:'cb-document-select',listClassName:'dsh-wp-board-options',wrapOptions:true}:{}), 'aria-label': '选择子案底稿', value: view.path, onChange: (e) => { if ([drafts, requests, taskDrafts, hunkDrafts].some((value) => Object.keys(value).length)) { setNotice('请先保存或取消当前编辑，再切换底稿。'); return; } requestedPath.current = e.target.value; workpaperViews.set(scope, { module, path: e.target.value }); void load(); }, children: view.documents.map((d) => jsx('option', { value: d.path, children: d.title }, d.path)) }),
          !integrated && jsx(WorkpaperTabs, { module, history, onSwitch: switchModule }),
          notice && jsxs('div', { className: 'cbw-note', role: 'status', children: [notice, notice.includes('确认输入框') && inputActions?.submit && jsx('button', { className: 'cbw-secondary', onClick: () => { inputActions.submit(); setNotice('已交给当前对话；模型完成后候选将在对应段落显示。'); }, children: '发送当前对话' }), jsx('button', { onClick: () => setNotice(''), children: '收起' })] }),
          comparison && jsxs('section', { className: 'cbw-candidate', children: [jsx('div', { className: 'cbw-candidatehead', children: comparison.message || '现稿已有另一份修改' }), jsx('div', { className: 'cbw-hunk', children: jsxs(React.Fragment, { children: [jsx('div', { className: 'cbw-meta', children: '页面现稿' }), jsx('div', { className: 'cbw-diff-old', children: comparison.current }), jsx('div', { className: 'cbw-meta', children: '本次修改 · 可手改' }), jsx('textarea', { value: comparison.incoming, 'aria-label': '合并后的内容', onChange: (e) => setComparison({ ...comparison, incoming: e.target.value }) }), jsxs('div', { className: 'cbw-actions', children: [jsx('button', { onClick: () => setComparison(null), children: '保留现稿，暂不合并' }), jsx('button', { className: 'cbw-primary', disabled: !!busy, onClick: () => write({ ...comparison.payload, ...base(), text: comparison.incoming, resolved: true }, () => { comparison.after?.(); setComparison(null); }, comparison.method), children: '采用比较后的内容' })] })] }) })] }),
          jsx('div', { className: 'cbw-reading', ref: reading, onScroll: (event) => { if (!history) positions.current[currentModule.current] = event.currentTarget.scrollTop; }, role: integrated?'region':'tabpanel', 'aria-label':integrated?'底稿正文':undefined, children: history ? jsxs(React.Fragment, { children: [integrated && !integrated.hidden && jsx('div',{className:'cb-inline',children:jsx('button',{type:'button',className:'cb-rail-toggle','aria-label':railFolded?'展开目录':'收起目录',title:railFolded?'展开目录':'收起目录',onClick:()=>setRailFolded(x=>!x),children:glyph('panel')})}),integrated?.hidden && action('返回底稿',toggleHistory),jsx('div', { className: 'cbw-intro', children: jsx('h3', { children: '修改记录' }) }), ...(view.history.length ? view.history.map((h,i) => jsxs('div', { className: 'cbw-history', children: [jsx('div', { children: ({edit:'修改底稿',external_md:'外部MD同步',hide:'移出当前争点',restore:'恢复争点',task:'办理事项',finding_accept:'采纳核实事项',finding_discard:'忽略发现'})[h.kind] || '底稿更新' }), jsx('div', { className: 'cbw-meta', children: h.at })] }, i)) : [jsx('p', { className: 'cbw-meta', children: '尚无页面修改记录，原有案件历史仍在共同目录中保留。' })])] }) : jsxs(React.Fragment, { children: [
            integrated && (integrated.hidden || module!=='issues' || !currentGroup) && jsxs('div',{className:'cb-inline cb-links',children:[
              !integrated.hidden && jsx('button',{type:'button',className:'cb-rail-toggle','aria-label':railFolded?'展开目录':'收起目录',title:railFolded?'展开目录':'收起目录',onClick:()=>setRailFolded(x=>!x),children:glyph('panel')}),
              integrated.hidden && jsx('select',{'aria-label':'选择底稿模块',value:module,onChange:e=>switchModule(e.target.value),children:WORKPAPER_TABS.map(([id,label])=>jsx('option',{value:id,children:label},id))}),
              module==='timeline'&&(integrated.context?.facts?.length>0)&&action(`事实核验清单 ${integrated.context.facts.length}`,()=>setDrawer({kind:'facts'}),'list'),
              module==='tasks'&&action('工作区任务',integrated.openTasks,'calendar'),
              integrated.hidden&&action('修改记录',toggleHistory,'clock'),
              integrated.hidden&&action('查看 Markdown',()=>openFile(view.path),'md')
            ]}),
            !integrated && jsxs('div', { className: 'cbw-intro', children: [jsx('h3', { children: WORKPAPER_TABS.find(([id]) => id === module)?.[1] }), jsx('div', { className: 'cbw-meta', children: module === 'timeline' ? '已有材料支持的事实按时间排列，待确定事实随后' : module === 'issues' ? '直接修改当前口径，或逐段采用AI候选' : module === 'tasks' ? '核实结果与事实真实性分别记录' : '共同案件工作底稿' })] }),
            view.needs_research_sync && module === 'issues' && jsx('div', { className: 'cbw-note', children: '底稿当前口径已有修改，相关完整研究需同步；历史论证和确认记录仍保留。' }),
            integrated && module==='tasks' && jsx('h3',{className:'cb-title',children:'庭审准备'}),
            module === 'tasks' ? (view.tasks.length ? view.tasks.map(taskNode) : jsx('p', { className: 'cbw-meta', children: '本底稿尚未关联当前待办。' })) : module === 'issues' ? integrated ? (currentGroup ? integratedIssue(currentGroup) : empty('暂无争点')) : groupKeys.map((key,index) => {
              const group = view.blocks.filter((b) => blockKey(b) === key), title = group.find((b) => b.kind === 'issue_title');
              return jsxs('article', { className: 'cbw-issue', children: [jsxs('div', { className: 'cbw-issuehead', children: [jsxs('div', { children: [jsx('h3', { children: title?.heading || `争点${index+1}` }), jsx('div', { className: 'cbw-meta', children: title?.issue_refs?.join('、') || '本底稿研究议题' })] }), jsxs('div', { className: 'cbw-actions', children: [title && jsx('button', { onClick: () => editBlock(title), children: '改标题' }), jsx('button', { disabled: !!busy, onClick: () => write({ operation: 'hide', issue_key: key }), children: '移出' })] })] }), title && drafts[title.id] && blockNode(title), ...group.filter((b) => b.kind !== 'issue_title').map(b=>blockNode(b))] }, key);
            }) : visibleBlocks.length ? visibleBlocks.map(b=>blockNode(b)) : jsx('p', { className: 'cbw-meta', children: '本底稿暂无此模块内容，原文保持。' }),
            module === 'issues' && view.hidden.length > 0 && jsxs('details', { className: 'cbw-archived', children: [jsx('summary', { children: `已移出的争点 · ${view.hidden.length}` }), ...view.hidden.map((item) => jsxs('div', { className: 'cbw-restore', children: [jsx('span', { children: item.title }), jsx('button', { disabled: !!busy, onClick: () => write({ operation: 'restore', issue_key: item.key }), children: '恢复' })] }, item.key)), jsx('div', { className: 'cbw-meta', children: '完整研究、来源和关联待办仍保留。' })] }),
          ] }) }),
          !integrated && jsx('div', { className: 'cbw-footer', children: '页面与MD双向同步 · 修改有记录 · AI候选采用前不改现稿' }),
        ] }),
      ] });
      if(!integrated) return reader;
      const drawerCtx=integrated.context;
      const drawerIssue=drawer?.issueId ? (drawerCtx?.issues||[]).find(x=>x.issue_id===drawer.issueId) : null;
      const drawerFacts=drawerIssue ? (drawerCtx?.facts||[]).filter(f=>(drawerIssue.fact_refs||[]).includes(f.fact_id)) : (drawerCtx?.facts||[]);
      const drawerPending=drawerIssue ? (drawerCtx?.pending_items||[]).filter(t=>t.issue_ref===drawerIssue.issue_id) : (drawerCtx?.pending_items||[]);
      const drawerTitle=drawer?.kind==='issue' ? '争点详情' : drawer?.kind==='facts' ? (drawerIssue ? '关联事实' : '事实核验清单') : '待核事项';
      const drawerNode=drawer && jsx('div',{className:'cb-drawer-backdrop',onClick:e=>{if(e.target===e.currentTarget)setDrawer(null);},children:jsxs('aside',{className:'cb-drawer',role:'dialog','aria-modal':'true','aria-label':drawerTitle,children:[
        jsxs('header',{className:'cb-overlay-head',children:[
          jsx('h4',{children:drawerIssue ? `${drawerTitle} · ${drawerIssue.issue_id}` : drawerTitle}),
          jsx('button',{type:'button',className:'cb-overlay-close','aria-label':'关闭',onClick:()=>setDrawer(null),children:glyph('x')})
        ]}),
        jsxs('div',{className:'cb-overlay-body',children:[
          drawer.kind==='issue' && drawerIssue && jsxs(React.Fragment,{children:[
            jsxs('div',{className:'cb-mini-section',children:[
              jsx('div',{className:'cb-mini-title',style:{fontWeight:500,fontSize:'14px'},children:cleanIssueTitle(drawerIssue.title || drawerIssue.issue_id)}),
              jsx('div',{className:'cb-mini-meta',children:`${drawerIssue.issue_id} · 状态：${issueStatusLabel(drawerIssue.status)}`})
            ]}),
            drawerIssue.note && jsxs('div',{className:'cb-mini-section',children:[
              jsx('div',{className:'cb-mini-label',children:'办案备注'}),
              jsx('p',{className:'cb-mini-note',children:drawerIssue.note})
            ]}),
            jsxs('div',{className:'cb-mini-section',children:[
              jsx('div',{className:'cb-mini-label',children:`关联事实 · ${drawerFacts.length}`}),
              drawerFacts.length ? jsx('div',{className:'cb-mini-list',children:drawerFacts.map(f=>{
                const done=factVerificationChecked(f.verification);
                return jsxs('div',{className:'cb-mini-row',children:[
                  integrated.toggleFact && jsx('input',{type:'checkbox',checked:done,disabled:!!busy,'aria-label':done?`取消核验 ${f.fact_id}`:`标记已核验 ${f.fact_id}`,onChange:e=>void integrated.toggleFact(f,e.target.checked)}),
                  jsxs('div',{className:'cb-mini-copy',children:[
                    jsx('span',{className:'cb-mini-title',children:f.text || '内容待核'}),
                    jsx('span',{className:'cb-mini-meta',children:`${f.fact_id} · ${factKindLabel(f.kind)} · ${factVerificationLabel(f.verification)}`})
                  ]})
                ]},f.fact_id);
              })}) : jsx('p',{className:'cb-mini-empty',children:'本争点暂无已登记关联事实'})
            ]}),
            jsxs('div',{className:'cb-mini-section',children:[
              jsx('div',{className:'cb-mini-label',children:`待核事项 · ${drawerPending.length}`}),
              drawerPending.length ? jsx('div',{className:'cb-mini-list',children:drawerPending.map(t=>{
                const done=isSettledPending(t.status);
                return jsxs('div',{className:'cb-mini-row',children:[
                  integrated.togglePending && jsx('input',{type:'checkbox',checked:done,disabled:!!busy,'aria-label':done?`恢复待核 ${t.item_id}`:`完成待核 ${t.item_id}`,onChange:e=>void integrated.togglePending(t,e.target.checked)}),
                  jsxs('div',{className:'cb-mini-copy',children:[
                    jsx('span',{className:'cb-mini-title','data-done':done?'true':undefined,children:t.title || '待核事项'}),
                    jsx('span',{className:'cb-mini-meta',children:`${t.item_id} · ${pendingStatusLabel(t.status)}${t.due?' · 截止 '+t.due:''}`})
                  ]})
                ]},t.item_id);
              })}) : jsx('p',{className:'cb-mini-empty',children:'本争点无待核事项'})
            ]})
          ]}),
          drawer.kind==='facts' && (drawerFacts.length ? jsx('div',{className:'cb-mini-list',children:drawerFacts.map(f=>{
            const done=factVerificationChecked(f.verification);
            return jsxs('div',{className:'cb-mini-row',children:[
              integrated.toggleFact && jsx('input',{type:'checkbox',checked:done,disabled:!!busy,'aria-label':done?`取消核验 ${f.fact_id}`:`标记已核验 ${f.fact_id}`,onChange:e=>void integrated.toggleFact(f,e.target.checked)}),
              jsxs('div',{className:'cb-mini-copy',children:[
                jsx('span',{className:'cb-mini-title',children:f.text || '内容待核'}),
                jsx('span',{className:'cb-mini-meta',children:`${f.fact_id} · ${factKindLabel(f.kind)} · ${factVerificationLabel(f.verification)}`})
              ]})
            ]},f.fact_id);
          })}) : jsx('p',{className:'cb-mini-empty',children:'暂无关联事实'})),
          drawer.kind==='pending' && (drawerPending.length ? jsx('div',{className:'cb-mini-list',children:drawerPending.map(t=>{
            const done=isSettledPending(t.status);
            return jsxs('div',{className:'cb-mini-row',children:[
              integrated.togglePending && jsx('input',{type:'checkbox',checked:done,disabled:!!busy,'aria-label':done?`恢复待核 ${t.item_id}`:`完成待核 ${t.item_id}`,onChange:e=>void integrated.togglePending(t,e.target.checked)}),
              jsxs('div',{className:'cb-mini-copy',children:[
                jsx('span',{className:'cb-mini-title','data-done':done?'true':undefined,children:t.title || '待核事项'}),
                jsx('span',{className:'cb-mini-meta',children:`${t.item_id} · ${pendingStatusLabel(t.status)}${t.due?' · 截止 '+t.due:''}`})
              ]})
            ]},t.item_id);
          })}) : jsx('p',{className:'cb-mini-empty',children:'暂无待核事项'})),
        ]})
      ]})});
      return jsxs('div',{className:'cb-book'+(railHidden?' cb-folded':''),children:[
        jsx('style',{children:verticalCSS}),
        !railHidden && jsx(PaperRail,{module,history,groups,current:currentGroup,
          choose:key=>{setReport(null);chooseIssue(key);},switchModule:id=>{setReport(null);switchModule(id);},
          toggleHistory:()=>{setReport(null);toggleHistory();},openMD:()=>openFile(view.path)}),
        reader,
        drawerNode
      ]});
    }

    // 独立标签仍在使用时延后交接，避免突然卸载正在编辑的底稿。
    let standaloneReaders = 0;
    function CaseBenchBody(props) {
      useEffect(() => {
        standaloneReaders++;
        return () => { standaloneReaders--; };
      }, []);
      const remote = props.remote;
      const { tab: currentTab } = props.useTabInfo();
      const holder = useRef(null);
      const [tab, setTab] = useState('cases');
      const [query, setQuery] = useState('');
      const [workspace, setWorkspace] = useState(null);
      const [notes, setNotes] = useState(null);
      const [detail, setDetailState] = useState(null);
      function setDetail(value, page = 'main') {
        setDetailState(value);
        persistSelection({ detail: value?.kind === 'matter'
          ? { kind: 'matter', path: value.data.matter.path, page }
          : value?.kind === 'practice' ? { kind: 'practice', id: value.data.metadata.id } : null });
      }
      const [error, setError] = useState('');
      const [loading, setLoading] = useState(false);
      const [matter, setMatter] = useState(null);
      const [context, setContext] = useState(null);
      const [sub, setSub] = useState('issues');
      const [quoteNotice, setQuoteNotice] = useState('');
      /** 正在写回状态的待办编号（空串表示无写入进行中）。 */
      const [busyPending, setBusyPending] = useState('');
      /** 正在写回核验状态的事实编号（空串表示无写入进行中）。 */
      const [busyFact, setBusyFact] = useState('');
      const [follow, setFollow] = useState({ source: 'workspace', status: 'missing', cwd: null });
      const gateRef = useRef(null);
      if (!gateRef.current) gateRef.current = createRequestGate();
      const gate = gateRef.current;
      gate.session(props.sessionId);
      const initialized = useRef(false);
      const tabRef = useRef(tab); tabRef.current = tab;
      const manualRef = useRef(sessionSelections.get(props.sessionId)?.matter || null);
      const modeSession = useRef(props.sessionId);
      if (modeSession.current !== props.sessionId) {
        modeSession.current = props.sessionId; manualRef.current = sessionSelections.get(props.sessionId)?.matter || null;
      }
      const summary = props.useSessions ? props.useSessions((sessions) => sessions.byId[props.sessionId]) : null;
      /** 案件详情的二级页（main/final/statute/case）：跟随 detail 一起做会话级记忆。 */
      const [matterPage, setMatterPage] = useState(sessionSelections.get(props.sessionId)?.detail?.page || 'main');
      /**
       * 会话级面板记忆：除案件指针与标签外，还要记住停在哪个详情页——
       * 面板被侧栏标签切换卸载后重挂载，应停在离开时的页面（用户 2026-10-03 报告：
       * 打开成果文件后回来，详情页与二级页都丢了）。
       * 记忆只是指针（kind + path/id + page），不缓存详情数据本身。
       */
      function persistSelection(patch) {
        sessionSelections.set(props.sessionId, { ...sessionSelections.get(props.sessionId), ...patch });
      }
      function selectTab(value) {
        setTab(value); tabRef.current = value;
        persistSelection({ matter: manualRef.current, tab: value });
      }
      function remember(entry) {
        manualRef.current = entry;
        persistSelection({ matter: entry, tab: tabRef.current });
      }
      function visible(ticket) { return gate.current(ticket); }

      usePaneTheme(holder);
      async function displayMatter(snapshot) {
        const base = snapshot?.matter;
        if (!base || (base.stage && base.role) || !remote.matter) return base;
        const view = unwrap(await remote.matter({ path: base.path, sessionId: props.sessionId }));
        if (view.matter?.path !== base.path || (view.matter.id && base.id && view.matter.id !== base.id)) return base;
        return { ...base, stage: base.stage ?? view.matter.stage, role: base.role ?? view.matter.role, type: base.type ?? view.matter.type };
      }

      async function syncFollow(initial = false, ticket = gate.begin()) {
        setLoading(true); setError('');
        try {
          const manual = manualRef.current;
          const association = unwrap(await remote.followSession({ sessionId: props.sessionId,
            ...(manual ? { matterPath: manual.path, matterId: manual.matter_id } : {}) }));
          if (!visible(ticket)) return;
          // 只读结果深度相同就不落库：远程只读视图是纯 JSON，值没变就没有"新的真相"，
          // 不必重绘（这也是切断"重读→写状态→通知→再重读"回环的第二道保险）。
          setFollow((current) => sameJson(current, association) ? current : association);
          const nextContext = association.context;
          if (!visible(ticket)) return;
          const display = await displayMatter(nextContext);
          if (!visible(ticket)) return;
          const entry = display ? { ...display, matter_id: display.id } : null;
          setMatter((current) => sameJson(current, entry) ? current : entry);
          setContext((current) => sameJson(current, nextContext ?? null) ? current : (nextContext ?? null));
          setQuoteNotice('');
          // 会话关联到了别的案件时，清掉不属于它的详情页；但没有关联（entry 为 null）
          // 不得清——重挂载恢复详情页时 syncFollow 与 openMatter 并发，恢复完成的详情
          // 不能被晚到的"无关联"结果清掉（2026-10-03 恢复功能引入）。
          if (entry && detail?.kind === 'matter' && detail.data.matter.path !== entry.path) setDetail(null);
          if (initial) {
            const saved = sessionSelections.get(props.sessionId);
            const hasContent = nextContext && Object.values(nextContext.counts || {}).some((value) => value > 0);
            if (((!saved && hasContent) || saved?.tab === 'context') && remote.workpaperRead && nextContext?.matter?.path) {
              const data = unwrap(await remote.matter({ path: nextContext.matter.path, sessionId: props.sessionId }));
              if (!visible(ticket)) return;
              setMatterPage('main'); setDetail({ kind: 'matter', data }); selectTab('cases');
            } else selectTab(saved?.tab || (hasContent ? 'context' : 'cases'));
          }
          if (association.status === 'ambiguous' && !manual) setError('当前会话关联多个案件，请选择一个案件。');
        } catch (failure) { if (visible(ticket)) { setContext(null); setMatter(null); setError(errorLabel(failure)); } }
        finally { if (visible(ticket)) setLoading(false); }
      }
      async function refresh(which = tab) {
        if (which === 'context') return syncFollow();
        const ticket = gate.begin();
        setLoading(true); setError('');
        try {
          const result = unwrap(await (which === 'cases' ? remote.workspace() : remote.practiceList()));
          if (!visible(ticket)) return;
          if (which === 'cases') setWorkspace(result); else setNotes(result);
        } catch (failure) { if (visible(ticket)) setError(errorLabel(failure)); }
        finally { if (visible(ticket)) setLoading(false); }
      }
      useEffect(() => {
        initialized.current = false;
        setDetailState(null); setMatter(null); setContext(null); setError('');
        const saved = sessionSelections.get(props.sessionId);
        manualRef.current = saved?.matter || null;
        setMatterPage(saved?.detail?.kind === 'matter' ? saved.detail.page || 'main' : 'main');
        // 工作区列表只在打开/切换会话时读取；焦点和回合结束只读当前关联。
        let active = true;
        void remote.workspace().then((value) => { if (active) setWorkspace(unwrap(value)); })
          .catch((error) => { if (active) setError(errorLabel(error)); });
        // 按顺序跟随、恢复，避免两个 gate.begin() 互相废弃请求。
        // 用户在恢复期间主动导航，或会话切换后，旧存档不得再覆盖新页面。
        const ticket = gate.begin();
        void (async () => {
          try {
            await syncFollow(true, ticket);
            if (!active || !visible(ticket)) return;
            const savedDetail = saved?.detail;
            if (savedDetail?.kind === 'matter' && savedDetail.path) await openMatter({ path: savedDetail.path, page: saved?.tab === 'context' ? 'main' : savedDetail.page });
            else if (savedDetail?.kind === 'practice' && savedDetail.id) await openNote({ id: savedDetail.id });
          } finally { if (active) initialized.current = true; }
        })();
        return () => { active = false; gate.begin(); };
      }, [remote, props.sessionId]);
      /**
       * 回合结束后只读当前关联。依赖必须是**原始值**：`summary` 是 sessions store 里的对象，
       * 宿主在会话状态变化时会给出新引用，若直接依赖它，就会出现
       * 「重读关联 → 宿主写会话状态 → summary 换引用 → 再重读」的空转回环——
       * 空闲时也会每 250ms 重绘一次（实测症状：面板持续闪烁）。
       * 这里只关心"回合是否结束"，所以只依赖 running 这个布尔值。
       */
      useEffect(() => {
        if (!initialized.current || summary?.running) return;
        const timer = setTimeout(() => void syncFollow(), 250);
        return () => clearTimeout(timer);
      }, [summary?.running]);
      useEffect(() => {
        const focus = () => { if (initialized.current) void syncFollow(); };
        window.addEventListener?.('focus', focus);
        return () => window.removeEventListener?.('focus', focus);
      }, [remote, props.sessionId, matter?.path]);
      async function openMatter(entry, ticket = gate.begin()) {
        setLoading(true); setError('');
        try {
          const data = unwrap(await remote.matter({ path: entry.path, sessionId: props.sessionId }));
          if (visible(ticket)) { setMatter({ ...data.matter, matter_id: data.matter.id }); setMatterPage(entry.page || 'main'); setDetail({ kind: 'matter', data }, entry.page || 'main'); }
        } catch (failure) { if (visible(ticket)) setError(errorLabel(failure)); }
        finally { if (visible(ticket)) setLoading(false); }
      }
      async function openNote(entry) {
        const ticket = gate.begin(); setLoading(true); setError('');
        try {
          const data = unwrap(await remote.practiceShow({ id: entry.id }));
          if (visible(ticket)) setDetail({ kind: 'practice', data });
        } catch (failure) { if (visible(ticket)) setError(errorLabel(failure)); }
        finally { if (visible(ticket)) setLoading(false); }
      }
      function openFile(path) {
        try {
          if (!detail || detail.kind !== 'matter') throw new Error('请先选择案件。');
          const root = detail.data.matter.path;
          if (typeof path !== 'string' || path.split('/').includes('..')) throw new Error('成果文件路径无效。');
          if (path.startsWith('/') && !path.startsWith(`${root}/`)) throw new Error('成果文件路径越过案件目录。');
          const absolute = path.startsWith('/') ? path : `${root}/${path}`;
          currentTab.actions.openResource(fileAddress(props.sessionId, absolute));
        } catch (failure) { setError(errorLabel(failure, '文件打开失败，请刷新页面后重试。')); }
      }
      function openSource() {
        const sourceId = detail?.data?.metadata?.origin?.matter_id;
        const entry = workspace?.matters?.find((item) => item.matter_id === sourceId && item.status === 'ok');
        if (entry) { selectTab('cases'); void chooseMatter(entry); }
        else setError('来源案件当前未在工作区列表中找到。');
      }
      /** 把指定案件读成当前案件上下文（面板的案件指针只影响面板，不动 Agent 工作区）。 */
      async function loadContext(entry, ticket = gate.begin()) {
        setMatter(entry); setContext(null); setQuoteNotice('');
        setLoading(true); setError('');
        try {
          const data = unwrap(await remote.context({ sessionId: props.sessionId, matterPath: entry.path, matterId: entry.matter_id }));
          const display = await displayMatter(data);
          if (visible(ticket)) { setContext(data); setMatter({ ...display, matter_id: display.id }); }
        } catch (failure) { if (visible(ticket)) setError(errorLabel(failure)); }
        finally { if (visible(ticket)) setLoading(false); }
      }
      async function goContext(entry = matter) {
        setSub('issues'); selectTab('context'); setError(''); setQuoteNotice(''); setDetail(null);
        if (entry) await loadContext(entry);
        else await syncFollow();
      }
      function choose(value) {
        // 切标签即清掉上一个标签留下的提示：否则"请先选择案件"会一直挂在案件列表上方。
        gate.begin();
        setError(''); setDetail(null); setQuery(''); setQuoteNotice('');
        tabRef.current = value;
        sessionSelections.set(props.sessionId, { matter: manualRef.current, tab: value });
        if (value === 'context') { void goContext(); return; }
        selectTab(value);
        if (value === 'practice' && notes === null) void refresh('practice');
      }
      /**
       * 在上下文页里打开该案件的详情视图（渲染 MatterDetail）。
       * 详情由 detail 状态承载，它自己的「← 返回」把 detail 清空即回到上下文，
       * 于是"回案件列表"和"看案件详情"两个目的地都真实可达。
       */
      async function openContextMatter() {
        const path = context?.matter?.path || matter?.path;
        if (!path) { setError('未找到该案件的目录，无法打开详情。'); return; }
        await openMatter({ path });
      }
      /**
       * 选择案件：保持「案件」标签原有的案件详情，不自动切标签。
       * 顺带把案件上下文读好放在后台，用户切到「案件上下文」时即可直接用；
       * 只写面板的案件指针，不改变 Agent 的工作区或 Profile。
       */
      async function chooseMatter(entry) {
        const ticket = gate.begin(); remember(entry);
        setMatter(entry); setContext(null); setDetail(null); setQuoteNotice('');
        setMatterPage('main');
        await Promise.all([openMatter(entry, ticket), loadContext(entry, ticket)]);
      }
      /** 插入前重新核对身份与语义哈希；异步期间的草稿与会话变更同样受守卫。 */
      async function quoteIssue(issue) {
        setQuoteNotice('');
        const ticket = gate.begin();
        try {
          const actions = props.inputActions;
          if (!actions || typeof actions.insertText !== 'function' || typeof actions.captureInsertion !== 'function') {
            throw new Error('当前会话的输入框不可用，请先在会话中聚焦输入框后重试。');
          }
          if (!context) throw new Error('请先读取案件上下文。');
          const span = actions.captureInsertion();
          const snapshot = unwrap(await remote.quoteIssue({ sessionId: props.sessionId, matterPath: context.matter.path,
            matterId: context.matter.id, issueId: issue.issue_id, expectedHash: context.state_hash }));
          if (!visible(ticket)) return;
          const applied = actions.insertText(`${quoteText(snapshot, snapshot.issue)}\n`, span);
          if (!applied) throw new Error('输入框内容已改变或正在发送，未插入引用；请重试。');
          setQuoteNotice('已插入引用标识；补上你的要求后再发送。');
        } catch (failure) { if (visible(ticket)) setError(errorLabel(failure, '引用插入失败，请重试。')); }
      }
      /**
       * 待办状态写回。写完后重读上下文（计数、加粗、筛选一并刷新）；
       * 失败同样重读，让勾选态回到真实状态，再显示原因。
       */
      async function togglePending(item, done) {
        if (!context?.matter?.path || !item.item_id) { setError('待办编号缺失，无法写回状态。'); return; }
        setBusyPending(item.item_id); setError('');
        const ticket = gate.begin();
        try {
          unwrap(await remote.setPendingStatus({ sessionId: props.sessionId,
            matterPath: context.matter.path, itemId: item.item_id, status: done ? 'completed' : 'open' }));
          if (!visible(ticket)) return;
        } catch (failure) {
          if (visible(ticket)) setError(errorLabel(failure, '待办状态写回失败，请重试。'));
        } finally {
          if (visible(ticket)) { setBusyPending(''); await syncFollow(); }
        }
      }
      /**
       * 事实核验状态写回：勾选 → verified，取消 → unverified（用户 2026-10-09 口径）。
       *
       * 只改核验状态，不改事实正文——事实内容的修正仍走 Agent 侧新增事实 + supersedes。
       * **带限定语的已核验事实**（属当事人陈述 / 证明范围有限 / 本次读取未见原件……）取消时
       * 先二次确认：勾选框表达不了这些限定语义，一旦覆盖就成了"未核验"，
       * 原值虽由 Core 写进 history，但仍应让用户明确知道自己在推翻什么。
       * 与待办同样：无论成败都重读上下文，让勾选态回到磁盘上的真实状态。
       */
      async function toggleFact(fact, done) {
        if (!context?.matter?.path || !fact.fact_id) { setError('事实编号缺失，无法写回核验状态。'); return; }
        const qualified = factVerificationQualified(fact.verification);
        if (done === false && qualified) {
          const confirmed = globalThis.confirm?.(
            `这条事实当前是「${factVerificationLabel(fact.verification)}」。\n\n`
            + `勾选框只能表达"已核验 / 未核验"两态，取消会把它登记为「未核验」，`
            + `原有状态会作为变更记录留在该事实的历史里。\n\n确定要取消核验吗？`);
          if (!confirmed) return;
        }
        setBusyFact(fact.fact_id); setError('');
        const ticket = gate.begin();
        try {
          unwrap(await remote.setFactVerification({ sessionId: props.sessionId,
            matterPath: context.matter.path, factId: fact.fact_id,
            status: done ? 'verified' : 'unverified' }));
          if (!visible(ticket)) return;
        } catch (failure) {
          if (visible(ticket)) setError(errorLabel(failure, '事实核验状态写回失败，请重试。'));
        } finally {
          if (visible(ticket)) { setBusyFact(''); await syncFollow(); }
        }
      }
      // 上下文拥有自己的对象列表。
      const listTab = tab === 'practice' ? 'practice' : 'cases';
      const items = listTab === 'cases' ? workspace?.matters || [] : notes?.notes || [];
      const filtered = items.filter((item) => [item.name, item.title, item.matter_name, item.search_text]
        .filter(Boolean).join(' ').toLowerCase().includes(query.trim().toLowerCase()));
      // 公共 Shell 底部 8px 接搜索；Search → 首行 12px（8px + 行外边距4px），水平轨不变。
      const list = jsxs('div', { className: 'cb-list', children: [
        jsx('input', { id: `cb-search-${props.sessionId}`, 'aria-label': listTab === 'cases' ? '搜索案件' : '搜索办案经验',
          placeholder: listTab === 'cases' ? '搜索案件' : '搜索办案经验', value: query,
          onChange: (event) => setQuery(event.target.value),
          style: { ...INPUT, marginBottom: 8 } }),
        filtered.map((item, index) => jsx(HoverRow, {
          disabled: item.status === 'error', kind: listTab === 'cases' ? 'case' : 'practice',
          selected: listTab === 'cases' && (matter?.path === item.path || detail?.data?.matter?.path === item.path),
          onClick: () => listTab === 'cases' ? chooseMatter(item) : openNote(item),
          children: jsxs('span', { children: [jsx('strong', { children: item.name || item.title }),
            // 案件列表的小字统一为两段：**案件类型 · 我方立场**（用户 2026-10-04）。
            // 不再逐案显示关联案件数／阶段／开庭日，也不显示最近成果——同一次扫描里每一行的这两个词
            // 含义完全一致，读者不必逐行判断这是什么信息。类型取 matter.type（诉讼/破产/非诉），
            // 立场取 engagement.role（原告/上诉人/管理人/债务人…），缺失时各自给中文提示，不留空段。
            // 读取失败的行改显示故障原因（那不是状态描述，去掉只剩一个点不动的死行）。
            listTab === 'cases'
              ? jsx('span', { style: { ...MUTED, display: 'block' },
                  children: item.status === 'error'
                    ? `状态异常：${errorLabel(item.error)}`
                    : `${caseTypeLabel(item.type)} · ${roleLabel(item.role, item.type)}` })
              : jsxs('span', { children: [
                  jsx('span', { style: { ...MUTED, display: 'block' }, children: `来源：${item.matter_name || '待核'}` }),
                  item.recent_artifact && jsx('span', { style: { ...MUTED, display: 'block' },
                    children: `最近：${item.recent_artifact.title || '成果'}` }),
                ] }),
          ] }),
        }, rowKey(listTab, item, index))),
        !filtered.length && empty(query ? '没有匹配结果' : '暂无内容'),
      ] }, listTab);
      /**
       * 上下文页的两个出口各司其职，文案与目标一致，且都不依赖"有没有详情可回"：
       *  入口一「← 案件列表」恒可用；入口二「案件详情 ›」由 ContextDetail 打开该案件的详情。
       * 旧的写法用 hasMatterDetail 决定文案与第二个入口是否存在——进入上下文时 detail 必为 null，
       * 于是恒显示「← 案件列表」、第二个入口恒不渲染，案件详情再也回不去（已实测复现）。
       */
      const backFromContext = () => { const path = context?.matter?.path || matter?.path; if (path) void openMatter({ path, page: 'materials' }); else choose('cases'); };
      const workpaperActive = detail?.kind === 'matter' && matterPage === 'main';
      const detailNode = workpaperActive ? jsx(WorkpaperView, { remote, sessionId: props.sessionId, matterPath: detail.data.matter.path, inputActions: props.inputActions, openFile, scope: props.sessionId + ':' + detail.data.matter.id, onMaterials: () => { setMatterPage('materials'); persistSelection({ detail: { kind: 'matter', path: detail.data.matter.path, page: 'materials' } }); } }, props.sessionId + ':' + detail.data.matter.id) : detail?.kind === 'matter' ? jsx(MatterDetail, { data: detail.data, onBack: () => { setDetail(null); selectTab('cases'); }, openFile,
        // 二级页随 detail 一起做会话级记忆：面板重挂载时停在离开时的那一页。
        viewScope: `${props.sessionId}:${detail.data.matter.path}`,
        initialPage: matterPage === 'materials' ? 'main' : matterPage, onPageChange: (page) => {
          const materialPage = page === 'main' ? 'materials' : page;
          setMatterPage(materialPage);
          persistSelection({ detail: { kind: 'matter', path: detail.data.matter.path, page: materialPage } });
        },
        // 案件详情里的上下文入口：以该案件为当前案件读上下文。
        onContext: () => { const entry = { path: detail.data.matter.path, matter_id: detail.data.matter.id }; remember(entry); void goContext(entry); } }, detail.data.matter.id)
        : detail?.kind === 'practice' ? jsx(PracticeDetail, { data: detail.data, onBack: () => setDetail(null), onSource: openSource }, detail.data.metadata.id)
          : tab === 'context' && context
            ? jsx(ContextDetail, { context, sub, onSub: setSub, onQuote: quoteIssue,
              // 上下文里也能打开案件详情：detail 一经设置，上面第一个分支即渲染 MatterDetail，
              // 它自己的「← 返回」清空 detail 就回到上下文。
              onBack: backFromContext, onOpenMatter: matter ? openContextMatter : null,
              quoteNotice, busyPending, onTogglePending: togglePending,
              busyFact, onToggleFact: toggleFact }, context.matter?.id || 'context')
            : null;
      const contextHint = tab === 'context' && !context
        ? empty(loading ? '正在读取案件上下文…' : follow.status === 'ambiguous' ? '会话关联多个案件，请选择。' : '当前会话未解析到案件，请先在「案件」中选择。')
        : null;
      // 上下文直接显示当前案件视图。
      const rightPane = detailNode || contextHint;
      return jsxs('div', { ref: holder, className: 'cb-panel cb-workspace', 'aria-busy': loading,
        style: { ...PANEL_STYLE, flex: '1 1 auto', minHeight: 0, height: '100%', overflow: 'hidden' }, children: [
        jsx(PanelStyles, {}),
        WorkspaceShell({ tab, onChoose: choose, onRefresh: () => refresh(tab === 'context' ? 'context' : listTab),
          loading, workpaperActive, onMatterPage: (page) => { setMatterPage(page); persistSelection({ detail: { kind: 'matter', path: detail.data.matter.path, page } }); }, contextActive: tab === 'context' && !detail, materialActive: detail?.kind === 'matter' && !workpaperActive, sub, onSub: setSub, context, matter: detail?.kind === 'matter' ? detail.data.matter : tab === 'context' ? matter || context?.matter : matter,
          follow, manual: manualRef.current, error,
          onReset: () => { remember(null); setDetail(null); void syncFollow(true); },
          onPick: (entry) => { const selected = { path: entry.path, matter_id: entry.id }; remember(selected); void openMatter({ path: selected.path }); } }),
        jsx('div', { className: 'cb-scroll-body', style: workpaperActive ? { display: 'flex', flexDirection: 'column', overflow: 'hidden', paddingBottom: 0 } : undefined, children: tab === 'context' ? rightPane : detailNode || list }),
      ] });
    }

    /**
     * 状态只挂在「插件」页的本组合包详情下，不占设置界面。
     *
     * 用户 2026-10-17 明确要求：CaseBench 不要在 DSH 设置里新增设置入口，状态入口放到插件页面。
     * 因此撤掉 `settings.section`，改用宿主为本场景声明的 `plugins.detail.section`——
     * 它在组合包页（`subject.kind === 'bundle'`）与其行配置页（`subject.kind === 'row'`）
     * 的页面正文之后渲染；条目对无话可说的 subject 返回 null。
     */
    const PLUGIN_SECTION_ID = 'casebench-status';
    const STATUS_SECTION = { display: 'flex', flexDirection: 'column', gap: '12px' };
    const STATUS_TITLE = { margin: 0, fontSize: H3_FONT, lineHeight: '20px', fontWeight: 500, color: TEXT_PRIMARY };
    const STATUS_FACTS = { margin: 0 };
    const STATUS_FACT = { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '16px',
      minHeight: 44, padding: '8px 0', borderBottom: `1px solid ${BORDER}` };
    const STATUS_LABEL = { flex: 'none', color: TEXT_SECONDARY, fontSize: SECONDARY_FONT, lineHeight: LH_SECONDARY };
    const STATUS_VALUE = { margin: 0, minWidth: 0, textAlign: 'end', overflowWrap: 'anywhere',
      color: TEXT_PRIMARY, fontSize: SECONDARY_FONT, lineHeight: LH_SECONDARY };
    function PluginStatusSection({ subject, remote }) {
      const kind = subject?.kind;
      // 只认本组合包：其它组合包、行或官方插件页一律不渲染（宿主约定：无话可说返回 null）。
      if ((kind !== 'bundle' && kind !== 'row') || subject?.pkg?.name !== PACKAGE) return null;
      return jsx(PluginStatusBody, { remote });
    }
    function PluginStatusBody({ remote }) {
      const [status, setStatus] = useState(null);
      const [count, setCount] = useState(null);
      const [error, setError] = useState('');
      const [loading, setLoading] = useState(true);
      async function refresh() {
        setError(''); setLoading(true);
        try {
          const [settings, workspace] = await Promise.all([remote.status(), remote.workspace()]);
          setStatus(unwrap(settings)); setCount(unwrap(workspace).matter_count);
        } catch (failure) { setError(errorLabel(failure)); } finally { setLoading(false); }
      }
      useEffect(() => { void refresh(); }, [remote]);
      const facts = [
        ['工作区路径', status?.root],
        ['核心版本', versionLabel(status?.coreVersion)],
        ['已发现案件', count],
      ].filter(([, value]) => value !== null && value !== undefined && value !== '');
      return jsxs('section', { className: 'cb-plugin-status', 'data-plugin-section': PLUGIN_SECTION_ID, style: STATUS_SECTION, children: [
        jsx('h4', { style: STATUS_TITLE, children: '案件工作台状态' }),
        loading && !status && jsx('div', { role: 'status', style: MUTED, children: '正在读取…' }),
        facts.length > 0 && jsx('dl', { style: STATUS_FACTS, children: facts.map(([label, value]) =>
          jsxs('div', { style: STATUS_FACT, children: [
            jsx('dt', { style: STATUS_LABEL, children: label }),
            jsx('dd', { style: STATUS_VALUE, children: String(value) }),
          ] }, label)) }),
        jsxs('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }, children: [
          jsx('span', { style: MUTED, children: '工作区路径在当前配置方案的案件工作台插件配置中修改。' }),
          jsx('button', { type: 'button', style: QUIET_SMALL, disabled: loading, onClick: refresh, children: '重新读取' }),
        ] }),
        error && jsx('div', { role: 'alert', style: { ...NOTICE_BOX, margin: 0 }, children: error }),
      ] });
    }

    /**
     * 侧栏入口图标：一只公文包（案件工作台）。
     *
     * 16 viewBox、currentColor 描边，规格与宿主入口的占位图标一致；
     * 颜色由入口胶囊的文字颜色决定，图标不设自己的颜色。
     * @param {{ size?: number, className?: string }} props - 宿主传入的尺寸与类名。
     */
    function CaseWorkbenchGlyph({ size = 16, className }) {
      return jsxs('svg', {
        width: size, height: size, viewBox: '0 0 16 16', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round', strokeLinejoin: 'round',
        'aria-hidden': 'true', className,
        children: [
          jsx('rect', { x: 2.6, y: 4.9, width: 10.8, height: 8.2, rx: 1.6 }),
          jsx('path', { d: 'M5.9 4.9V4a1.6 1.6 0 0 1 1.6-1.6h1A1.6 1.6 0 0 1 10.1 4v.9' }),
          jsx('path', { d: 'M2.6 8.35h10.8' }),
          jsx('rect', { x: 7, y: 7.7, width: 2, height: 1.3, rx: 0.45 }),
        ],
      });
    }

    // 融合模式只渲染专业内容，项目标题、会话与导航仍由 Workplace 持有。
    function ProjectCase(props) {
      const { remote, workspaceId, projectId, sessionId, page, children } = props;
      const holder=useRef(null), generation=useRef(0), live=useRef(true);
      const [state,setState]=useState(null), [screen,setScreen]=useState(''), [data,setData]=useState(null);
      const [query,setQuery]=useState(''), [notice,setNotice]=useState(''), [busy,setBusy]=useState('');
      const [again,setAgain]=useState(0);
      const [visible,setVisible]=useState(()=>!document.hidden);
      const [resource,setResource]=useState(null);
      const matter=state?.matter, version=state?.version ?? null;
      const navigatePaper=()=>{setScreen('');props.navigate('workpaper');};
      const scope=JSON.stringify([workspaceId,projectId,sessionId,version,matter?.matterId,props.panel]);
      const call=async(action,fields={})=>unwrap(await remote.project({workspaceId,projectId,sessionId,expected:version,action,...fields}));
      const act=(title,fn,primary=false)=>jsx('button',{type:'button',disabled:!!busy,
        onClick:fn,style:primary?BUTTON:QUIET_SMALL,children:title},title);
      const row=(...items)=>jsxs('div',{style:{display:'flex',flexWrap:'wrap',gap:'4px 16px',alignItems:'center'},children:items});
      usePaneTheme(holder);
      useEffect(()=>{
        live.current=true;
        const update=()=>{
          const shown=!document.hidden && !!holder.current?.getClientRects().length;
          setVisible(shown);
          if (!shown && projectId) { setState(null);setScreen('');setData(null);setResource(null);generation.current++; }
        };
        const observer=typeof ResizeObserver==='function'?new ResizeObserver(update):null;
        if (holder.current) observer?.observe(holder.current);
        document.addEventListener('visibilitychange',update);
        return ()=>{ live.current=false; generation.current++; observer?.disconnect(); document.removeEventListener('visibilitychange',update); };
      },[]);
      useEffect(()=>{
        if (!projectId || !visible) return;
        let active=true,reading=false;
        async function refresh(){
          if(reading) return;
          reading=true;
          try {
            const next=await call('state');
            if(active) {
              setState(old=>sameJson(old,next)?old:next);
              props.onLinked(!!next.matter,next.matter && {binding:next.version,name:next.matter.name,role:roleLabel(next.matter.role),stage:stageLabel(next.matter.stage)});
            }
          } catch {
            if(active) {setState(null); setData(null); setScreen(''); setResource(null); props.onLinked(false);setNotice('关联状态不可用，请刷新或检查工作区。');}
          } finally { reading=false; }
        }
        void refresh();
        const timer=setInterval(refresh,5000);
        return ()=>{active=false;clearInterval(timer);};
      },[again,visible,projectId]);
      useEffect(()=>{ setScreen('');setResource(null);setNotice('');setData(null);generation.current++;setBusy(''); },[page,version,state?.paused]);
      async function work(label,fn,apply){
        const ticket=++generation.current;
        setBusy(label);setNotice('');
        try { const result=await fn(); if(live.current && ticket===generation.current) apply(result); }
        catch(e){ if(live.current && ticket===generation.current) setNotice(e?.message || '操作失败，请刷新重试'); }
        finally { if(live.current && ticket===generation.current) setBusy(''); }
      }
      const load=(view,fn)=>work('读取中',fn,result=>{setData(result);setScreen(view);});
      const pick=(term='')=>{
        setQuery(term);
        load('list',async()=>projectId?call('list',{query:term}):{
          rows:unwrap(await remote.workspace()).matters.filter(x=>x.status==='ok' && x.name.includes(term))});
      };
      const preview=entry=>load('preview',async()=>unwrap(await remote.matter({path:entry.path})));
      const change=action=>{
        const saved=workpaperDrafts.get(scope);
        if(saved && ['drafts','requests','taskDrafts','hunkDrafts'].some(k=>Object.keys(saved[k]||{}).length)){
          setNotice('请先返回底稿保存或取消未完成的编辑。');return;
        }

        void work('更新中',()=>call(action,{ticket:data?.ticket}),()=>{
          setData(null);setScreen('');setState(null);props.onLinked(false);setAgain(x=>x+1);props.navigate('command');
        });
      };
      const business=(action,input={})=>call(action,{input});
      // 底稿是事项的唯一存储位置。工作台只持有当前关联、当前子案的展示行。
      const unlinkSeen=useRef(props.unlinkRequest);
      useEffect(()=>{
        if(props.unlinkRequest===unlinkSeen.current) return;
        unlinkSeen.current=props.unlinkRequest;
        if(version && props.unlinkRequest) {
          generation.current++;
          setBusy('');setNotice('');setResource(null);setData(null);setScreen('unlink');
        }
      },[props.unlinkRequest,version]);
      useEffect(()=>{
        if(!props.onHearing || !matter || !visible || screen || !['schedule-tasks','command'].includes(page)) return;
        let active=true,loading=false,writing=false;
        const documentPath=workpaperViews.get(scope)?.path;
        const refresh=async()=>{
          if(!active || loading || writing) return;
          loading=true;
          try {
            const view=await business('workpaperRead',{path:documentPath});
            if(!active) return;
            if(view.status!=='ready'){ props.onHearing();return; }
            if(view.external_changed) throw new Error('底稿有外部修改，请先在底稿页核对后再处理庭审准备。');
            const rows=view.tasks||[];
            if(rows.some(t=>!t.id)||new Set(rows.map(t=>t.id)).size!==rows.length)
              throw new Error('庭审准备编号缺失或重复，请核对底稿。');
            props.onHearing({binding:version,items:rows.map(({id,title,done,due})=>({id,title,done,due})),
              visit:()=>{
                if(!active) return;
                workpaperViews.set(scope,{...workpaperViews.get(scope),path:view.path,module:'tasks'});
                props.navigate('workpaper');
              },
              update:async(id,done)=>{
                if(!active || writing || !rows.some(t=>t.id===id)) throw new Error('事项已变化，请刷新后重试。');
                writing=true;
                try {
                  const result=await business('workpaperEdit',{payload:{operation:'task',task_id:id,
                    status:done?'completed':'open',path:view.path,matter_id:view.matter_id,
                    document_hash:view.document_hash,state_hash:view.state_hash}});
                  if(result.status!=='saved') throw new Error(result.message||'底稿有更新，请确认后重试。');
                  if(active) setAgain(x=>x+1);
                }finally{
                  writing=false;
                  if(active) await refresh();
                }
              }});
          } catch(e) {
            if(active){props.onHearing();setNotice(e?.message||'庭审准备事项暂时无法读取。');}
          } finally {loading=false;}
        };
        void refresh();
        const timer=setInterval(refresh,10000);
        return ()=>{active=false;clearInterval(timer);props.onHearing();};
      },[scope,visible,screen,page,!!matter]);
      const goContext=sub=>load(sub,()=>business('context'));
      const materials=()=>load('materials',()=>business('matter'));
      const back=()=>{setScreen('');setData(null);setNotice('');};
      const [brief,setBrief]=useState(null);
      const onDashboardRef=useRef(props.onDashboard);
      onDashboardRef.current=props.onDashboard;
      const hasDashboard=Boolean(props.onDashboard);
      const summary=Boolean(matter && version && !state?.paused && !screen && visible && (page==='command' || (hasDashboard && brief?.version!==version)));
      useEffect(()=>{
        let current=true;
        if(!matter || !version || state?.paused) { setBrief(null); return; }
        if(summary) business('summary').then(x=>{if(current)setBrief({...x,version});},()=>{if(current)setNotice('暂无法读取案件进展');});
        return ()=>{current=false;};
      },[summary,version,again,!!matter,state?.paused]);
      const actions=state?.sessionId && props.insert ? {
        captureInsertion:()=>scope,
        insertText:(text,target)=>live.current && target===scope && props.insert(state.sessionId,text),
      }:undefined;
      const openFile=path=>{
        if(!matter || !path || path.split('/').includes('..') || (path.startsWith('/') && !path.startsWith(matter.path+'/'))){
          setNotice('请在原案件资料中核对文件路径。');return;
        }
        const relative=path.startsWith('/')?path.slice(matter.path.length+1):path;
        void work('打开材料',()=>business('workpaperResource',{path:relative}),result=>{
          if (result.kind==='text') setResource(result);
          else props.openFile(result.path);
        });
      };
      const [quoteModal,setQuoteModal]=useState(null);
      const [quoteQuery,setQuoteQuery]=useState('');
      useEffect(()=>{
        if(!quoteModal || !globalThis.document?.addEventListener) return;
        const onKey=e=>{ if(e.key==='Escape') setQuoteModal(null); };
        globalThis.document.addEventListener('keydown',onKey);
        return ()=>globalThis.document.removeEventListener('keydown',onKey);
      },[!!quoteModal]);
      const openQuotePicker=()=>work('读取争点',()=>business('context'),ctx=>{
        setQuoteQuery('');
        setQuoteModal(ctx);
      });
      useEffect(()=>{
        if(!hasDashboard) return;
        if(!matter || !version || state?.paused || !visible) { onDashboardRef.current?.(undefined); return; }
        const data=brief?.version===version ? brief : null;
        onDashboardRef.current?.({
          binding:version,
          pendingOpenCount:data?.pending_open ?? 0,
          pendingItems:data?.pending_items ?? [],
          nextEvent:data?.next_event ?? null,
          recentArtifacts:(data?.recent_artifacts ?? []).map(item=>({...item,kind:item.kind?kindLabel(item.kind):undefined})),
          togglePending:async(id,done)=>{
            await business('setPendingStatus',{itemId:id,status:done?'completed':'open'});
            if(live.current) { setAgain(x=>x+1); refreshPaper(x=>x+1); }
          },
          openPending:()=>props.navigate('schedule-tasks'),
          openArtifact:openFile,
          openIssues:openQuotePicker,
          openSwitchCase:()=>pick(),
        });
        return ()=>onDashboardRef.current?.(undefined);
      },[hasDashboard,matter?.matterId,version,state?.paused,visible,brief,scope]);
      const [paperData,setPaperData]=useState(null);
      const [paperRevision,refreshPaper]=useState(0);
      useEffect(()=>{
        let active=true;
        if(page==='workpaper' && matter && visible && !screen) {
          business('context').then(value=>{if(active)setPaperData({version,value});},
            ()=>{if(active)setPaperData(null);});
        } else setPaperData(null);
        return ()=>{active=false;};
      },[version,!!matter,visible,page,screen,paperRevision]);
      function selectRelated(context,id){
        if(!id) return context;
        const issues=context.issues.filter(i=>i.issue_id===id);
        if(issues.length!==1) throw new Error('争点已变化，请重新读取。');
        const facts=context.facts.filter(f=>issues[0].fact_refs?.includes(f.fact_id));
        const pending_items=context.pending_items.filter(t=>t.issue_ref===id);
        return {...context,filterId:id,issues,facts,pending_items,counts:{facts:facts.length,issues:1,pending_items:pending_items.length,
          pending_open:pending_items.filter(t=>!isSettledPending(t.status)).length}};
      }
      function related(sub,id){ load(sub,async()=>selectRelated(await business('context'),id)); }
      function quote(issue,context){
        return work('核对引用',async()=>{
          if(!actions) throw new Error('请先切换至本案会话。');
          const snapshot=await business('quoteIssue',{issueId:issue.issue_id,expectedHash:context.state_hash});
          return quoteText(snapshot,snapshot.issue);
        },text=>setNotice(actions.insertText(text+'\n',scope)?'已放入当前会话草稿。':'未覆盖已有草稿，请检查输入框。'));
      }
      const associate=()=>work('核对目录',async()=>{
        const result=await call('list',{query:''});
        const exact=result.rows.filter(x=>x.exact);
        if(exact.length!==1) return {screen:'list',data:result};
        const ticket=exact[0].ticket;
        return {screen:'check',data:{...await call('check',{ticket}),ticket}};
      },result=>{setQuery('');setScreen(result.screen);setData(result.data);});
      const linkLabel=state?.exact?'关联本案':'关联案件';
      const startLink=state?.exact?associate:()=>pick();
      const headerLink=projectId && state && !version && props.renderAssociation
        ? props.renderAssociation(linkLabel,startLink,!!busy || !!screen) : null;
      const tools=version?jsxs('details',{children:[jsx('summary',{style:QUIET_SMALL,children:'案件管理'}),
        row(act('更换案件',()=>pick()),!matter || !props.embeddedHeader ? act('解除关联',()=>setScreen('unlink')) : null)]}):
        props.renderAssociation ? null : act(linkLabel,startLink);
      const integratedShell=Boolean(props.onDashboard && props.embeddedHeader && matter && version && !state?.paused);
      let body=null;
      if(screen==='unlink') body=jsxs('section',{role:'group','aria-label':'确认解除案件关联',style:{padding:'18px 0'},children:[
        jsx('strong',{children:matter?'解除与「'+matter.name+'」的关联？':'解除当前项目的案件关联？'}),
        caption('保留案件、底稿、庭审准备和工作区原有任务。关联事项将从工作区任务列表移除。'),
        row(act('取消',back),act('确认解除',()=>change('unlink'),true))]});
      else if(screen==='list') body=jsxs('div',{children:[
        jsx('form',{onSubmit:e=>{e.preventDefault();pick(query);},children:row(
          jsx('input',{value:query,style:{...INPUT,flex:1},placeholder:'案名或案件编号',onChange:e=>setQuery(e.target.value)}),
          act('搜索',()=>pick(query)))}),
        data.total>80 && empty('仅显示前 80 项，请缩小搜索范围。'),
        ...data.rows.map(entry=>jsx(HoverRow,{onClick:()=>projectId
          ?load('check',async()=>({...await call('check',{ticket:entry.ticket}),ticket:entry.ticket})):preview(entry),
          children:jsxs('span',{children:[entry.exact?'当前目录 · ':'',entry.name,jsx('small',{style:{...TINY,display:'block',overflowWrap:'anywhere'},children:entry.path})]})},entry.path)),
        !data.rows.length && empty('没有匹配案件。请核对案件库或当前会话环境。')]});
      else if(screen==='check') body=jsxs('div',{style:{overflowWrap:'anywhere'},children:[
        jsx('strong',{children:data.matter.name}),caption(roleLabel(data.matter.role)+' · '+stageLabel(data.matter.stage)),
        caption(data.matter.path),caption(data.matter.matterId),
        caption('仅关联当前项目，不修改文件权限或向模型发送内容。'),
        row(act('重新选择',()=>pick(query)),act('确认关联',()=>change('bind'),true))]});
      else if(screen==='preview' || (screen==='materials' && matter)) body=jsx(MatterDetail,{data,onBack:back,
        openFile:screen==='preview'?()=>setNotice('临时查看不打开源文件，请先关联项目。'):openFile,viewScope:scope+screen,initialPage:'main'});
      else if(['facts','issues','pending'].includes(screen) && matter) {
        const update=(method,input)=>work('保存中',async()=>{
          await business(method,input);return selectRelated(await business('context'),data.filterId);
        },setData);
        body=jsx(ContextDetail,{context:data,sub:screen,onSub:goContext,onBack:materials,onOpenMatter:navigatePaper,
          busyPending:busy,busyFact:busy,
          onTogglePending:(item,done)=>update('setPendingStatus',{itemId:item.item_id,status:done?'completed':'open'}),
          onToggleFact:(fact,done)=>{
            if (!done && factVerificationQualified(fact.verification) && !globalThis.confirm('此事实有限定核验记录，确定取消核验吗？')) return;
            update('setFactVerification',{factId:fact.fact_id,status:done?'verified':'unverified'});
          },
          onQuote:issue=>quote(issue,data)});
      } else if (!projectId) body=act('查找案件',()=>pick());
      else if(page==='command' && !integratedShell && (version || !props.renderAssociation || !state)) body=jsxs('div',{children:[
        state?.paused && empty('案件关联已暂停，请核对目录、权限或案件身份。'),

        brief?.version===version && row(act('程序 '+brief.proceedings,materials),act('事实 '+brief.facts,()=>goContext('facts')),
          act('争点 '+brief.issues,()=>goContext('issues')),act('待核 '+brief.pending_open,()=>goContext('pending')),act('最近成果',materials)),
        state ? tools : act('重新读取关联',()=>setAgain(x=>x+1))]});
      else if(matter && page==='workpaper' && visible) {
        const adapter={};
        for(const op of ['workpaperRead','workpaperEdit','workpaperSync','workpaperDecide','workpaperRequest','workpaperResource'])
          adapter[op]=async input=>{
            const result=await business(op,input);
            if(live.current && result.status==='saved') refreshPaper(x=>x+1);
            return result;
          };
        const integrated={
          picker:props.picker,
          openTasks:()=>props.navigate('schedule-tasks'),
          context:paperData?.version===version?paperData.value:null,
          related,
          quote,
          togglePending:async(item,done)=>{
            await business('setPendingStatus',{itemId:item.item_id,status:done?'completed':'open'});
            if(live.current) { refreshPaper(x=>x+1); setAgain(x=>x+1); }
          },
          toggleFact:async(fact,done)=>{
            if(!done && factVerificationQualified(fact.verification) && !globalThis.confirm('此事实有限定核验记录，确定取消核验吗？')) return;
            await business('setFactVerification',{factId:fact.fact_id,status:done?'verified':'unverified'});
            if(live.current) { refreshPaper(x=>x+1); setAgain(x=>x+1); }
          },
        };
        body=jsx(WorkpaperView,{integrated,remote:adapter,sessionId:state.sessionId,matterPath:matter.path,inputActions:actions,openFile,onMaterials:materials,scope},scope);
      } else if(matter && page==='files' && !integratedShell) body=row(act('案件资料',materials));
      else if(matter && page==='schedule-tasks' && !integratedShell) body=row(act('案件待核事项',()=>goContext('pending')));
      else if(matter && page==='sessions' && !integratedShell) body=row(act('引用当前案件争点',()=>goContext('issues')));
      const quoteRows=quoteModal ? (quoteModal.issues||[]).filter(it=>[it.title,it.issue_id].filter(Boolean).join(' ').toLowerCase().includes(quoteQuery.trim().toLowerCase())) : [];
      const quoteModalNode=quoteModal && jsx('div',{className:'cb-picker-backdrop',onClick:e=>{if(e.target===e.currentTarget)setQuoteModal(null);},children:jsxs('div',{className:'cb-picker-modal',role:'dialog','aria-modal':'true','aria-label':'引用争点到对话',children:[
        jsx('style',{children:verticalCSS}),
        jsxs('header',{className:'cb-overlay-head',children:[
          jsx('h4',{children:'引用当前争点'}),
          jsx('button',{type:'button',className:'cb-overlay-close','aria-label':'关闭',onClick:()=>setQuoteModal(null),children:glyph('x')})
        ]}),
        jsx('div',{className:'cb-overlay-search',children:jsx('input',{type:'search',autoFocus:true,'aria-label':'搜索争点',placeholder:'搜索争点标题或编号…',value:quoteQuery,onChange:e=>setQuoteQuery(e.target.value)})}),
        jsx('div',{className:'cb-overlay-body',children:quoteRows.length ? jsx('div',{className:'cb-mini-list',children:quoteRows.map(it=>jsxs('div',{className:'cb-mini-row',children:[
          jsxs('div',{className:'cb-mini-copy',children:[
            jsx('span',{className:'cb-mini-title',children:cleanIssueTitle(it.title || it.issue_id)}),
            jsx('span',{className:'cb-mini-meta',children:`${it.issue_id} · 状态：${issueStatusLabel(it.status)}`})
          ]}),
          jsx('button',{type:'button',className:'cb-mini-action',disabled:!!busy,onClick:()=>{void quote(it,quoteModal);setQuoteModal(null);},children:'引用'})
        ]},it.issue_id))}) : jsx('p',{className:'cb-mini-empty',children:'没有匹配的争点'})})
      ]})});
      return jsxs(React.Fragment,{children:[
        headerLink,
        jsxs('section',{ref:holder,className:'cb-panel',style:{...PANEL_STYLE,padding:0,overflowWrap:'anywhere',
          ...(!body && !notice && !busy && !matter && !resource ? {position:'absolute',height:0,width:0} : {})},children:[
          jsx(PanelStyles,{}),
          !props.embeddedHeader && matter && row(jsx('strong',{children:matter.name}),roleLabel(matter.role)+' · '+stageLabel(matter.stage)),
          state?.conflict && caption('当前会话引用了其他案件，请切换至本案会话后再引用。'),
          resource ? act('‹ 返回资料',()=>setResource(null)) : screen && screen!=='unlink' && act('‹ 返回',back),busy && caption(busy),notice && jsx('p',{role:'status',children:notice}),
          resource ? jsx('pre',{style:{whiteSpace:'pre-wrap',overflowWrap:'anywhere'},children:resource.text}) : body]}),
        quoteModalNode,
        !screen && !resource && children]});
    }

    exports.apply = async function apply(ctx) {
      ctx.effect(async () => {
        const dispose = await ctx.remote.$mount(TYPERT_REMOTE);
        return () => dispose();
      }, 'casebench: mount Remote');
      ctx.inject(['remote.casebench'], (scoped) => {
        const remote = scoped.remote.casebench;
        let closed = false, standalone;
        const restore = () => {
          if (closed || standalone) return;
          standalone = scoped.inject([], owner => {
            owner.effect(() => ctx.sidebarRightTabs.register({ id: ID, kind: KIND,
              title: () => '案件工作台',
              guide: [{ order: 45, title: () => '案件工作台', description: () => '浏览案件与办案经验', icon: CaseWorkbenchGlyph }],
            }), 'casebench: tab type');
            owner.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
              name: 'sidebar.right.pane.tab', key: ID, inject: () => ({ remote: scoped.remote.casebench }),
            }, guarded(CaseBenchBody))), 'casebench: tab body');
            owner.effect(() => ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
              name: 'sidebar.right.pane.tab.title', key: ID,
            }, () => jsx('span', { children: '案件工作台' }))), 'casebench: tab title');
          });
        };
        restore();
        scoped.effect(() => () => { closed = true; }, 'casebench: stop');
        scoped.inject(['workplaceCaseViews'], host => {
          host.effect(() => {
            let disposed = false, detach, timer;
            const connect = async () => {
              if (disposed || closed) return;
              try {
                const bridge = host.workplaceCaseViews;
                if (bridge.version !== 1) return;
                const available = unwrap(await remote.project({action:'capabilities'})).version === 1;
                if (disposed || closed) return;
                const savedDraft = [...workpaperDrafts].some(([key,draft]) =>
                  !key.startsWith('[') && ['drafts','requests','taskDrafts','hunkDrafts'].some(k=>Object.keys(draft?.[k]||{}).length));
                if (!available || standaloneReaders || savedDraft) { timer=setTimeout(connect,1500); return; }
                const View = guarded(ProjectCase);
                detach = bridge.attach(props => jsx(View,{...props,remote}));
                const old = standalone;
                standalone = undefined;
                if (old) await old.dispose();
              } catch {
                if (disposed || closed) return;
                detach?.(); detach=undefined; restore();
                timer=setTimeout(connect,3000);
              }
            };
            void connect();
            return () => { disposed=true; clearTimeout(timer); detach?.(); restore(); };
          }, 'casebench: workplace views');
        });
        // 状态入口在「插件」页的本组合包详情，不再占设置分区（用户 2026-10-17）。
        scoped.effect(() => ctx.slots.inject('plugins.detail.section', () => ctx.slots.register({
          name: 'plugins.detail.section', id: PLUGIN_SECTION_ID,
          inject: () => ({ remote: scoped.remote.casebench }),
        }, guarded(PluginStatusSection))), 'casebench: plugin status');
      });
    };
    /**
     * 选择案件后应当停留在哪个标签。**保持「案件」**：案件详情（关联案件、最近工作、
     * 已定稿/法条/案例入口）原本就挂在案件列表的点击上，自动切到「案件上下文」会把它整个吃掉。
     * 只读上下文在后台读好即可。抽成纯函数是为了让测试能钉住这条不变量。
     */
    function matterSelectionTab() {
      return 'cases';
    }

    exports.INVOCATIONS = INVOCATIONS;
    exports.uiHelpers = { navigationTitle, cleanIssueTitle, issueGroups, ProjectCase, fileAddress, stageLabel, roleLabel, statusLabel, kindLabel, authorityLabel, caseTypeLabel,
      verificationLabel, errorLabel, versionLabel, dateLabel, rowKey, matterSelectionTab,
      quoteText, createRequestGate, WorkpaperView, WorkpaperTabs, WorkpaperMarkdown, WorkpaperEmpty, WorkpaperLoading, WORKPAPER_TABS, workpaperDiff, CaseBenchBody, MatterDetail, ContextDetail, factVerificationLabel, issueStatusLabel, confidenceLabel, factKindLabel, materialGradeLabel, pendingStatusLabel, subTabs,
      PracticeDetail, PluginStatusSection, HoverRow, PendingRow, FactRow, FactCheck, FilterSelect, WorkspaceShell, PanelStyles, PANEL_STYLE, INPUT, SELECT, CONTENT, pageGutter,
      factVerificationGroup, factVerificationChecked, factVerificationQualified, factMatchesFilter, pendingMatchesFilter, isSettledPending,
      FACT_VERIFICATION_GROUPS, PENDING_FILTERS,
      ContextTabs, outerTabs: [] };
    return module.exports;
  },
});
