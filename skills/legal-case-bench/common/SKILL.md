---
name: legal-case-bench
description: 管理具体法律案件的共同工作台，负责建案、跨会话研判、律师底稿、方法论审核与复用、材料读取、检索成果落盘、事实与争点状态、复核、版本和定稿。用户提到某案材料、案件简介、材料通读、法律或类案检索、继续研究、更新案件判断、起草本案文书、复核或定稿时使用。
---

# 法律案件工作台

本技能在 WorkBuddy、myagents、Codex、DSH 使用同一套入口、法律规则、目录协议和状态脚本，不根据平台或模型自动改变案件强度与质量标准。

每次先读取：

1. `references/core-workflow.md`
2. `references/runtime.md`
3. `references/state-contract.md`

按任务渐进读取：

- 建案或首次了解案件：`references/case-init.md`、`references/material-reading.md`。
- 设置或核对案件分类属性（`type` / `role` 等）：`references/matter-vocabulary.md`。
- 具体案件问答、继续研究、更新判断、用户指示或策略讨论：先读 `references/case-memory.md`；历史追溯或未启用新记忆时读 `references/case-notes.md`。
- 法律或类案检索：`references/legal-research-ladder.md`、`references/yuandian-mcp.md`、`references/research-artifacts.md`。
- Word、PDF 或正式文件交付：`references/doc-generation-workflow.md`。
- 多程序案件、开庭节点：`references/proceedings.md`。
- 登记本案法条、案例：`references/authority-references.md`。
- 登记 `02-定稿/` 的正式文件：`references/final-artifacts.md`。
- 提出／审核方法论或按需复用分析框架：`references/methodology.md`；先搜索少量已审核方法，无匹配时正常继续本案研究。
- 用户明确要求查阅或保存旧办案经验：`references/practice-library.md`。新研判默认不跨案加载旧经验；纯方法论按新库协议执行。
- 破产资产负债、清偿或财务测算：`references/bankruptcy-data-rules.md`。
- 用户明确要求独立复核，或需要定稿自查：`references/quality-gates.md`、`references/finalize.md`。
- 重要结论交付前完整自查：`references/standing-questions.md`。

平台聊天、任务记录和模型缓存不是共同事实源。需要跨平台复用的内容必须写入共同案件工作区。

明确案件后，先用 `memory.py context` 读取概览及相关 ISS。已显式启用新记忆的案件，在授权范围内将实质增量 capture → reconcile → commit，回读律师底稿；遇到冲突或缺少确认时保留候选并报告。未启用的案件沿用历史笔记流程，不自动迁移。案件不明确或没有新增价值时不写。历史笔记追加成功不等于研判底稿更新成功。

独立复核完全由用户手动触发。不得因为案件复杂、`case_tier`、质量门、存在其他代理产物或准备定稿而自动派遣复核代理；起草、自查和独立复核必须分开标识。

Matter v1、State v4、Registry v2 和既有程序、依据、定稿登记保持兼容。新记忆 v1 是显式启用的开发能力，详细论证放在 `03-法律问题/ISS-xxxx.md`，`00-律师工作底稿.md` 为当前研判入口；来源、事实核验与律师确认分别记录。AI 不得自行认定实体事实真实、确认律师立场或策略，不得覆盖人工修改；内部策略不自动进入外部成品。

旧 `_practice/` 只保留兼容，不自动作为新案件上下文，也不自动迁入 `_methods/`。跨案只可传经审核的抽象方法，不能传事实、当事人信息、立场或结果；纯方法库通过 `methodology.py` 管理候选、逐项审核和正式版本；只有明确获批的方法可调用，无相关方法时照常继续本案研究。


## 5.1 来源核对与办案底稿

读取 `references/fact-source-5.1.md`。 旧 verification 不升级来源核对；AI 可实际核对原件记载并自动登记，但不确认实体真实性或律师立场。新记忆使用五部分，旧稿先 preview/diff；人工编辑冲突保留原文并待合并。起草或重写底稿须读 `references/workpaper-5.1-template.md`（暂定冻结版）：按来源编辑时间顺序事实，待确定事实随后，争点短引事实；法律适用同时概括法律依据和链接类案检索报告。

## 5.2 底稿协作

收到前端段落修改请求、采用候选、处理外部 MD 修改或当前底稿口径与详细研究不同步时，先读 `references/workpaper-collaboration.md`。六个页面模块映射既有五部分模板，事实与时间线独立显示。以当前律师底稿及已登记的 workpaper_amendments 读取最新调整，不把旧 ISS 结论冒充当前口径；详细研究及原有律师确认保留。
