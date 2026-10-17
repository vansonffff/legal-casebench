# 当前案件研判与跨会话恢复（Memory v1）

目标是持续维护同一 ISS 的当前律师研判。详细论证以 `03-法律问题/ISS-xxxx.md` 为权威正文，总入口为 `00-律师工作底稿.md`，State 保存事实、依据、索引和确认记录；`00-案件笔记.md` 保留历史。自动化不等于律师确认，确认不等于原件核验。

## 读取与启用

先按 Matter-first 解析身份，再执行 `python scripts/memory.py context --case-dir "<案件>"`。已有正文时按任务选择 `--issue-id ISS-0001`，只读概览及有关问题，不加载全部聊天和全部案件材料。缺少身份、多个候选或未迁移旧案时不得猜测。未启用时 context 零写入，沿用原流程；不要因一次普通读取主动迁移或启用真实案。

在已授权的新记忆工作范围内显式启用：

```bash
python scripts/memory.py enable --case-dir "<案件>" --actor codex
```

`disable` 使用相同参数，只停止使用新功能，不删除底稿、记录或旧功能。此开发版仅在虚构案验证；真实案应先在独立备份副本验收。

## Read → Capture → Reconcile → Commit → Render

1. 先 context 读取现状，确定已登记的稳定 ISS；必要时用原 `issue.py add` 建问题，不依相似标题自动合并。
2. 从本轮已可见且获授权的材料提炼变化。生成符合 `schemas/memory-capture.schema.json` 的 JSON：问题、完整章节新正文、为什么变化、来源相对路径／页码或条款／SHA256。只有假设时明确未核，不把模型输出当原件或法律已核结果。不读取其他私有会话，不存完整聊天。
3. `capture` 暂存；`reconcile` 查看章节新旧内容、冲突与确认需求。每个 change 是该章节的完整新状态，必须保留仍有效的旧论据；不能仅填一句新想法而丢弃既有研究。
4. AI 候选可作为 candidate 写入；待确认策略明确标注。律师确认须有针对本候选的真实指示，才调用 confirm 并记录来源及必要原文。不能自行添加确认参数，也不能把用户要求开发功能当成对任何真实案件立场的确认。
5. `commit` 在锁内维护正文、总底稿和 State，记录修订。只有返回 committed，且重新 context 回读成功，才能报告研判更新成功；历史笔记 append 不能代替。无新增价值不 capture；重复 ID 重放不改文件，完全相同章节另键提交返回 unchanged。

```bash
python scripts/memory.py capture --case-dir "<案件>" --input "<候选.json>" --actor codex
python scripts/memory.py reconcile --case-dir "<案件>" --capture-id "<稳定键>"
# 仅存在真实律师确认时执行：
python scripts/memory.py confirm --case-dir "<案件>" --capture-id "<稳定键>" \
  --by "<律师>" --instruction-ref "<当前指示来源>" --instruction-text "<该事项指示>"
python scripts/memory.py commit --case-dir "<案件>" --capture-id "<稳定键>" --actor codex
python scripts/memory.py context --case-dir "<案件>" --issue-id ISS-0001
```

候选 kind：new_fact_lead / analysis / hypothesis / counterargument / strategy_proposal / correction。章节 section：definition / facts / law / supporting / counter / position / selection / strategy / pending / external / corrections。取舍需明确采用、保留、暂不采用或舍弃及理由；法律分析解释前提、正反论证和核验缺口，不能只写“AI 已分析”。所有候选来源 verification 固定 unverified；已核材料和依据仍需原有登记及核验工具。正文自行描述的确信程度不能替代这些核验。

## 关键事实与时间线

总底稿第二节分别展示“事件时间线”“时间待核”“按法律问题关联的事实摘要”。事件时间线按年分组、按时间升序，只保留时间／事件／来源三列；日期精度按来源保留（仅明确到月者在日期后标“仅明确到月”）。来源列显示文件名与定位，完整相对路径在链接目标里。ISS 是关联问题编号，不能代替时间轴。读到有时间意义的材料时，Agent 应按来源明确提炼事件，不由渲染器从自然语言、记录时间、文件名或 ISS 编号猜日期。

**时间线合并两个来源**，不必重复登记：

1. `proceedings[].events` —— 已结构化、带确切日期的**程序事件**（立案、开庭、裁判等），由 `proceeding.py` 维护。这些事件的 `at` 是带时区时间戳；时分若为占位 `00:00` 只显示日期，非零时分（如传票 13:45）保留。它们**没有来源字段与 SHA256**，故核验程度如实按 `status` 标注（`verified`→已核验、`claimed-by-manager-report`→仅管理人报告称未回源等），不冒充已核验的材料记载。单一程序时不逐行重复程序全称，改由节内说明一次。
2. `issues[].memory.timeline_events` —— 由 `facts` 候选附带的 `events` 提交，带来源索引、性质与律师确认。

**不从散文自动抽取日期**。实测反例：`编号“A公司2020-12-003”的劳动合同` 按正则会抽出并不存在的 `2020-12`（那是合同编号）。散文中已有确切日期的事实（如破产受理日）若要进时间线，应显式补录为事件，或直接登记程序事件。

`facts` 章节 change 可附 `events`，它是本问题的**完整事件新状态**，随正文、概览和 State 一起事务提交，正文亦展示这些事件。每个事件格式如下：

```json
{"date":"2025-05-03","text":"甲方称当日发出解除通知；是否到达待核。","kind":"party_statement","source_indices":[0],"fact_refs":["FACT-0001"]}
```

- `date` 仅接受来源明确的 `YYYY`、`YYYY-MM`、`YYYY-MM-DD`；不明填 `null`，月份或年份不补成某日。时间区间可拆成起止事件，并在事件文字注明区间性质。文书形成、申请、受理、生效、送达各自列事件；不能互换日期。
- `text` 为具体事件，保留“某方称”“材料记载”“拟开庭”等限定；`kind` 只能是 `material_record`（材料记载）或 `party_statement`（当事人陈述）。分析推断写入法律分析／立场，不冒充事件。来源有矛盾时分别保留并明确待核。
- `source_indices` 为本 change.sources 的零起始序号，至少一项。所引来源固定未核验；律师确认不升级原件核验状态。可选 `fact_refs` 仅引用本案已有事实编号，不因登记事件自动写入或改写 facts。
- 新日期必须回源。旧状态摘要只可作为二手整理输入，未回源时在事件中写明“既有记录，本轮未复核原件”，不得继承旧 verified 为本次核验结果。
- 已有时间线后再改 facts 章节，必须带完整 `events` 保留仍有效事件；明确撤回全部事件才传空数组，受原有律师确认、哈希冲突与修订保护。省略会被拒绝，以防新正文配旧事件。
- 旧 capture 仍可提交；旧底稿不会因升级或读取自动改写。需用新 capture 显式补录事件并回读，先交付独立预览或按用户授权更新原底稿。

## 总底稿版式（5.0兼容；5.1以文末专项协议为准）

总底稿是**入口**，不是论证全文，共六节。目标是把逐条重复的信息收到一处，保持可扫读：

- 第一节案件概要表只列案件、案号、法院、案件类型、我方立场、研究进度、待办；缺失字段不补造。
- 第二节事件时间线只保留时间／事件／来源三列，按年分组。核验状态、事件性质与“AI 候选”说明在节首统一说明一次，不再逐行重复。
- 第三节先给争点索引表（编号／争点／状态／更新时间），再按争点分组给出摘要。争点全称只在索引表出现一次，分组内只留 `ISS-xxxx` 链接与状态。
- 第四节合并“诉讼策略／论点取舍／主要风险”，**每个争点只出一个标题**，标题下按“策略安排／论点取舍及原因／不利观点与反驳”列小节，不重复标题。
- 第五节是**完整行动清单**：直接汇总 `_case_state.json` 的 `pending_items`，按优先级与期限排序，**不按 ISS 分组**，条目是可勾选行 `- [ ]`。已完成条目不列；`note` 作为条目备注单列。`origin` 是来源出处、不是备注，不得混入。各案字段名不统一（`title`／`item`、`item_id`／`id`），按探测读取，缺失不补造。已提出但**未登记进 `pending_items`** 的争点待核事项单列一小节，避免静默丢失。
- 第六节列重要交付成果及内部关联。
- 入口摘要由章节正文按分点或句子边界收口，超限处标“余见问题正文”；**不切割法条名与条文引用**（如“解释（一）”“第（五）项”）。完整论证、来源定位、SHA256 与律师确认记录始终在 ISS 正文。

渲染规则升级后，用 `refresh` 按现有正文重排版式（不重写章节、不改确认、不补录事件）：

```bash
python scripts/memory.py refresh --case-dir "<案件>" --actor codex
```

`refresh` 若发现某 ISS 正文已被人工作改，停止并报告，不做任何写入。

## 人工编辑与失败恢复

受管锚点之间的文字如被律师修改，不自动覆盖、恢复或接管；有旧候选时 reconcile 输出 diff，报告保留现状并请求具体合并决定。受管块外和“律师手工补充”内容随更新保留。新捕获也不接受已经被人工改变的受管区；先人工核对合并，不使用 force。

出现 `MemoryRecoveryRequired` 时停止本案新写入和成功声明，执行只针对该 Matter 的 `memory.py recover --case-dir "<案件>"`。只在全部目标还是旧版或事务新版时前滚；若发现人工修改、身份变化或损坏，保持现场，向用户说明冲突文件并交付差异。恢复后重新 context。禁止直接删除 prepared 日志来绕过保护。

## 跨案边界与当前限制

新路径不读取 `_practice/`，不跨案带入事实、立场或结果；旧库保留兼容接口，不是纯方法论库。`_methods` 的审核与按需检索见 `methodology.md`；只调用获批的抽象方法，没有匹配时直接继续本案研究。外部材料根尚未开放，新协议只接受当前 Matter 内来源；不自动复制原件。内部底稿不自动混入对外文书，`02-定稿/` 不被此流程改写。

DSH 新视图和回合完成自动捕获未接入；使用显式 Skill 命令即可完成 Core 闭环。新只读投影为 `casebench_view.py memory-overview|memory-issue`（后者加 `--issue-id`）。确认语义与性能限制详见仓库 `docs/CASEBENCH-NEXT-CONTRACTS.md`；不要依赖随包未分发的仓库文档才能执行以上操作。


## 5.1 来源核对与办案底稿

涉及 Fact 来源、扫描件风险及五部分底稿时，读取 `fact-source-5.1.md`。 旧 verification 不升级来源核对；AI 可实际核对原件记载并自动登记，但不确认实体真实性或律师立场。新记忆使用五部分，旧稿先 preview/diff；人工编辑冲突保留原文并待合并。


### 5.1 编辑式冻结模板

重写或整理底稿读取 `workpaper-5.1-template.md`。已绑定编辑稿的案件不再自动展开全量ISS；refresh保留编辑叙述、同步统一任务并对来源变化标出需重新编排。实质研究仍走capture/reconcile/commit，随后回源更新编辑稿并应用prepared；不得将刷新成功等同于摘要已合并。
