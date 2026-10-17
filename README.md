# CaseBench

具体法律案件的文件工作台与律师工作底稿协作入口。

本次冻结：**Core / Skill 5.2.0-alpha.1**，**DSH 前端 5.2.0-alpha.3**。这是预发布版本。

## 律师底稿协作

- 六个横向模块：案件概况、事实与时间线、进度与思路、争议焦点、诉讼策略、庭审准备。文件保持五部分模板，时间线独立呈现。
- 分块编辑、冲突比较、争点移出与恢复，保留完整ISS研究、来源及关联事项。
- 首次显式保存建立同步基线；之后Markdown正文、任务勾选及结果可反向协调。结构变化停止自动合并。
- AI修改要求进入当前DSH对话，生成候选后回到原段落；律师逐段采用、手改后采用或放弃。
- 同案Markdown类案检索报告在页面内阅读并返回，其他格式使用宿主阅读器。
- 页面顺序为标题→案件选择→横向Tab。首页与案件资料无外层入口Tab。Tab任何鼠标状态不铺灰底，保留键盘焦点。修改记录可点击任意模块或返回底稿退出，并恢复阅读位置。

## 共用核心

Matter v1 / State v4 / Registry v2增量兼容。原始材料只读，来源核对、事实真实性和律师确认分别记录；待办完成不等于事实已证明。方法论须经过审核才可跨案复用，旧经验库仅兼容读取。

技能共同源在 `skills/legal-case-bench/common/`，Codex适配在 `skills/legal-case-bench/compat/codex/`。共同入口适用于Codex、DSH、WorkBuddy和MyAgents；按各平台技能安装方式组合共同源和相应适配。此公开仓仅包含CaseBench，不包含私有工作区、其他技能或内部发布管理器。

## DSH

目标宿主：DSH **0.2.0-rc.2**；需要Python 3.12、Node.js及pnpm。

```sh
cd integrations/dsh
pnpm install --ignore-scripts
pnpm run assemble:skill
pnpm test
```

在DSH插件管理器添加此插件目录，配置案件工作区与Python路径。新增服务接口后须完整重载Host；只看到新布局不代表新增路由已装载。具体入口见 [插件说明](integrations/dsh/README.md)。

## 验证

```sh
python3.12 -m unittest discover tests
node --test integrations/dsh/test/*.test.js
```

本机完整源仓已通过413项Core/工作流测试与59项DSH测试；公开仓提供本组件的可移植回归子集。实际桌面验证和真实模型候选生成是不同层次，完整真实模型候选回合尚未实测。

发布边界见 [本版说明](docs/RELEASE-5.2.0-alpha.3.md)。本仓库采用MIT许可。
