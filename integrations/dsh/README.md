# CaseBench DSH Integration

CaseBench Core 的原生 DSH 只读入口。`integrations/dsh/` 承载 Cordis Host、Typert Remote、插件页状态区与右侧栏“案件工作台”；Matter、成果和 `_practice/` 仍以 CaseBench 文件为唯一事实源。

## 开发与装载

```bash
pnpm install --ignore-scripts
pnpm run assemble:skill
pnpm test
dsh plugin --profile web add "/path/to/Shared Agents Hub/Skills/legal-case-bench/integrations/dsh"
```

`assemble:skill` 从 Hub 的 `Skills/legal-case-bench/` 生成 `dist/skill/`，同时带入 vendored YAML 与检索成果引用。核心技能在该共享目录维护，插件前端和 Host 在本目录维护。不要手工编辑 `dist/skill/`。安装后须重启 DSH Host，已打开的页面须硬刷新，才能看到新 Host 与 Client。

在 DSH Profile 配置 `legal-casebench` 的案件根与 Python 3.12。默认接入 Desktop；已有本地链接继续使用同一源码目录。新增 Remote 接口需要完整重启 Host，单独停启组件只能确认组件状态，不能保证新增路由已注册。

当前前端插件为 **5.3.0-rc.1**，随包 Core 保持 **5.3.0-alpha.4**，目标宿主 **DSH 0.3.0-rc.1**（即将升级至 **0.3.0-rc.2**）。前端使用律师底稿主视图和六个横向 Tab：案件概况、事实与时间线、进度与思路、争议焦点、诉讼策略、庭审准备。窄侧栏保留横向可滚动 Tab，宽阅读使用宿主全屏。

分块保存、争点移出恢复、任务完成及重新打开均经 `workpaper_collab.py`，核对 Matter、正文与状态哈希，多文件事务留痕。完整 ISS 和来源保留；当前底稿调整同步给引用快照并提示研究待更新。已有事实、待办及案件资料入口保留。首次显式保存建立同步基线，此后外部 MD 正文与任务勾选反向协调；注释或区块结构变化停止自动合并。

AI 修改要求插入当前会话输入框，由律师发送；真实对话通过 propose 命令登记候选，页面原段展开差异，支持逐段采用、手改后采用及放弃。候选采用与主稿变更同一事务；没有模拟 AI 或自动替换主稿。同案 Markdown 报告页内打开并返回，其他格式通过宿主阅读器打开。

本次验证区分：Core 文件测试、真实 Typert Gateway 组合测试、已安装 Desktop 分发件隔离启动、实际桌面侧栏只读验收。真实模型生成尚需在当前对话发送后使用；不以模拟响应充当模型调用。公开 npm/GitHub 发布不在本轮范围。

以下为历史版本记录。

本轮 Core 变化：新增 `scripts/fact.py` —— 面板事实行勾选框的写入通道。事实核验状态在真实案件里有 `record`（dict）与 `legacy_string`（裸字符串）两种形态，且含大量带限定语的组合编码（`verified_as_party_statement`、`verified_with_limited_proposition`……）。写回规则：勾选 → `verified`，取消 → `unverified`；`record` 形态只替换 `status`，保留 `method`/`basis` 等可追溯字段；裸字符串形态升级为 `record` 并把原值完整存进 `basis`；被覆盖的原值（含限定语编码）一律追加进该事实 `history`。该入口已纳入 Matter 身份边界对抗矩阵（9 入口 × 8 异常 = 72 组）。

rc.8 的界面变化：事实行增加核验勾选框（与待办行共用同一套前导列网格；勾选态与「核验状态」筛选同口径；带限定语的已核验事实取消时先二次确认）；事实／待办条目之间加 1px 分割线（案件列表不划线）；修复 Surface Bleed 左右不对称（裸行/争点行底色左右各外扩 8px、卡内行铺满整张卡）；案件列表小字统一为「案件类型 · 我方立场」；未选择案件时标题改成「当前案件：待选择」+ 一行引导小字，与选中后同一信息槽、同一间距。

面板在同一会话内记住离开时的案件详情、二级菜单及折叠状态。打开成果文件后重新点击「案件工作台」页签，会按原案件指针重读并恢复页面；不同会话隔离，主动返回或切换案件遵循新的导航。记忆只在当前 Client 生命周期内有效，硬刷新或重启后不保留；不把案件内容写进浏览器持久存储。

历史 rc.5：面板视觉切换到已冻结的《面板设计规范 v1.0》（字级跟随用户字号设置、PAD_X/BOX_PAD_X 留白基准、QUIET/BUTTON 分工、各子页吸顶页头）；事实增加核验状态与类别筛选、待办增加状态筛选；最近工作与定稿/法条/案例子页的条目整行单击打开（取消独立「打开」按钮行）；待办行首复选框直接写回完成/未完成。视觉依据与落位记录见下文「视觉与预览」及本仓库 `docs/casebench-面板设计规范.md`。

beta.1.1 修复同一来源 Matter 的经验行标识冲突、切换标签残留、成果按钮的 DSH tab hook 与 session 文件地址；`unknown` 程序阶段显示为“阶段待确认”。

beta.1.2 将角色、阶段、程序状态、成果类型、依据类型及核验状态统一显示为中文，并检查设置页、经验复用提示、日期和错误提示。显示层翻译不改写规范字段；原始标题、正文、文件路径和来源地址保留。

rc.1 完成真实案件验证（17 程序系列 Matter 浏览器实测、真实对话沉淀两条经验）；rc.2 将默认案件根等本机绝对路径改为 `Path.home()` 表达，公开镜像不再需要发布期替换。桌面端安装走 Electron app 插件面板；其宿主 PATH 仅系统目录，`config.python` 需配绝对路径。

只读浏览器回归（需指定已有 Playwright Core 的入口，不自动安装依赖）：

```bash
CASEBENCH_PLAYWRIGHT=/absolute/path/to/playwright-core/index.mjs node scripts/probe-ui.mjs
```

脚本用本地真实工作区校对行数与标题，反复切换两标签，打开 Markdown 并比对正文，再打开 Word 验证原生 PDF 预览。认证链接不写日志，不修改案件内容。

中文界面回归使用同一环境：`node scripts/probe-localization.mjs`，逐个访问案件详情、定稿/法条/案例页面、经验详情，再到「插件」页打开本组合包核对状态区，并确认设置里没有案件工作台入口。

## 统一视觉体系的本地预览

面板采用单列 Object List + Detail，连续对象用 Row，业务分组用 Surface；路径默认折叠到关联信息。键盘焦点、选中、禁用和加载反馈统一；浅色与深色跟随宿主背景。

```bash
node scripts/preview-design.mjs /absolute/path/to/preview.html
```

预览使用实际 Client 组件与虚构样本，仅用于 320px 深浅主题样式检查。它不连接真实案件，也不代替交互或 Host 验收。默认输出位置按脚本所在仓库解析，与启动 cwd 无关。

## rc.4 会话跟随与引用保护

案件上下文先跟随最近已发送用户消息中的案件引用；没有引用时，从当前会话工作区和声明的附加目录按 Core 规则解析 Matter。多个案件时展示候选供选择。可手动切换案件，再通过“恢复跟随会话”返回自动模式。草稿、模型消息与展开快照不参与案件选择。

新引用包含 Matter ID、真实路径、争点 ID 和状态哈希；插入前和模型准备展开时均核对身份与状态。核验状态的限定语保留，核验信息和立场确信度变化会改变哈希。请求乱序或切换会话后返回的旧结果不会覆盖当前页面，异步校验期间草稿变化也不会被覆盖。超长快照优先保留争点字段和成果指针，并说明省略量。

使用已安装桌面分发件进行隔离 Host 验证（临时工作区，无模型调用）：

```bash
CASEBENCH_PYTHON=/absolute/path/to/python3.12 node scripts/probe-native-host.mjs
```

可通过 `CASEBENCH_DESKTOP_EXECUTABLE` 和 `CASEBENCH_DESKTOP_RUNTIME` 指定桌面程序与其 bundled DSH 路径。该探针核验真实 Host 激活、Remote、pre-step 展开与 Client 资源服务；浏览器挂载需要单独实测。历史引用点击回看留待后续版本。

当前视觉适配 DSH 统一设计体系 **2.0（Native Metrics）**：Page Title 20/28/500、正文 14/22、元信息 12/18、阅读正文 14/24、标准控件 36px 与主操作 40px；裸行文字落页面轨 P、Surface 内文字落 P+16、Leading 文字落 P+32，字重只用 400/500。可运行 `node scripts/preview-design.mjs` 生成 320px 深浅及 800px 阅读预览（URL 附加 `?rails=1` 显示核验轨线，`?measure=1` 输出量测 JSON）；`CASEBENCH_CHROME_HEADLESS=<headless 浏览器> node scripts/measure-rails.mjs [rails.json]` 对轨线 ±1px、字号行高与控件高度做门禁。预览使用虚构材料且不执行事件。尺寸与验证边界见仓库 `Agents/过程稿/casebench-native-metrics-20261003/验收记录.md`。

## 5.2.0-alpha.5 未建立底稿的空状态

律师工作底稿尚未建立时，整页空状态不再输出裸 `p` + 宿主默认按钮：该分支自带底稿样式（WPCSS），文字 14/22 次级色落页面轨，动作为 36px 次级按钮（12px 圆角、1px 边框、14/20），动作仍进入案件资料。读取中与读取失败共用同一条 24px 阅读轨，失败用 `role=alert`。空状态与加载态现纳入 `preview-design.mjs` 及 `measure-rails.mjs` 的量测门禁（轨线 ±1px、字号行高、按钮高度）。

## 5.2.0-alpha.4 状态入口移到插件页

按用户要求撤掉 DSH 设置里的「案件工作台」分区（`settings.section` 不再注册），状态改挂在 DSH「插件」页本组合包详情下的 `plugins.detail.section`：工作区路径、核心版本、已发现案件与「重新读取」。条目只在本组合包页（含其行配置页）渲染，其它组合包、行与官方插件页返回 null，自绘区块；不新增设置页，不复制宿主组件。核心版本按原样显示，alpha/beta/rc 后缀保留英文。

## 5.2.0-alpha.2 导航与标签修正

首页只显示案件列表，点案件进入律师工作底稿，经右上角案件资料进入资料页。首页、资料页均无外层入口Tab；上下文页仅在标题下显示事实、争点、待办。Tab与文字导航不采用灰底强调，通用hover/active规则排除旧类名、新类名及role=tab；选中使用文字、字重与下划线，保留键盘焦点。仅前端修正，不修改或重新分发Core。

## 5.2.0-alpha.3 标题顺序与修改记录

案件上下文排列固定为页面标题→案件选择→横向Tab。修改记录为临时查看页：点击任一模块Tab（含此前选中项）即退出，工具栏提供返回底稿；保留底稿各模块阅读位置，记录页从顶部打开。记录页不把任何正文Tab标成当前选中。

### 5.3.0-alpha.2：窄屏导航与快捷待办

选案后顶部并列「律师工作底稿／案件资料」；资料页保留最近工作和各类成果，撤下旧上下文入口。底稿模块按真实溢出显示滚动箭头，支持键盘选择及窄屏显露当前标签。待办勾选即可完成，核实结果与来源可选、可后补或清空；结果文本框初始64px。完成事项不提升事实核验状态。

隔离浏览器探针 `scripts/probe-workpaper-navigation.mjs <输出目录>` 使用虚构案和真实React组件，不访问日常profile。通过 `CASEBENCH_PLAYWRIGHT`、`CASEBENCH_ESBUILD` 指定现有工具模块，`CASEBENCH_REACT_ROOT` 指向含react/react-dom的node_modules，`CASEBENCH_CHROME` 可选指定Chrome可执行文件。此探针不替代真实Desktop或DSH模型验收。
