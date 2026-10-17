# Fact 来源与五部分底稿 5.1

## 边界与兼容

Fact 是有出处的事实性信息，不是司法认定。来源检查仅说明提取与原文一致；真实性、完整性、证明力、法律适用与律师采纳分别判断。AI 不必取得逐项律师点击才能登记和继续内部研究。不得自动把 `verification`、包括任何旧 `verified_*` 转为来源已核对。

State 仍为 v4，Matter 身份与旧 `id/F-`、`fact_id/FACT-`、ISS 身份原样保留。旧 kinds、单数 source、非结构化 sources 和 verification 不重写；旧模型推断仅兼容展示。新推论、法律评价或策略去 ISS，不作为 material_record。输入契约见 `../schemas/fact-source.schema.json`，脚本的检查为最终运行约束。

新 Fact：`entry_id` 是幂等键；`kind=material_record/party_statement/user_statement`，`source_party` 必须写明记录者或主张者；`issue_refs` 必须归属本 Matter；可选 `date` 只接受明示年/月/日，`importance=low` 的记录不进入主时间线。`dispute_status` 为 not_assessed（默认）/uncontested_in_current_record/disputed/conflicting_sources；未发现争议不等于事实成立。重要纠正新编号并 `supersedes`；冲突双方均保留。

来源逐项保存 `relative_path`（或 `external_ref`）、`origin_role=original/derived_excerpt`、`document_type`、`extraction_method`、`locator`、`quote`；原件可访问时保存 SHA256。PDF 必须定位具体页；文本按行或段落定位。混合 PDF 按页/区域区分，包含影像的页保守转影像核对。摘录和原件关系可写 `original_pointer`；它不会赋予核对资格。跨 Matter 外部指针只作待核线索，不借此读取其他案目录。

`source_check.status`：checked（直接核对原件的记载）、pending（尚未完成）、blocked（原件缺失/不可辨认/不一致）。用户口头陈述保存 `statement_ref`、user_input，不伪造文件。多来源互不升级。checked 记录 checked_against、checked_at（带时区）、checker、limitations；金额/日期/主体等写 `high_impact_fields`，检查记录保存对应 field_checks。旧来源读侧默认 pending。

## CLI / API

所有写命令默认只作用指定 Matter，先身份预检，再共享锁、CAS 和可恢复事务。入口为 common/scripts，参数中的案件路径由调用者明确提供。

```sh
python fact_source.py register --case-dir "$CASE" --input fact.json --actor codex
python fact_source.py batch --case-dir "$CASE" --input facts.json --actor codex
python fact_source.py inspect --case-dir "$CASE" --fact-id FACT-0001
python fact_source.py prepare-image --case-dir "$CASE" --input source.json
python fact_source.py recheck --case-dir "$CASE" --fact-id FACT-0001 --source-index 0 --input observation.json --actor codex
python fact_source.py recheck --case-dir "$CASE" --fact-id FACT-0001 --actor codex
```

register 输入是一条 Fact，禁止直接传 source_check。返回 stable fact_id、每个 source_checks 与事务ID；重复 entry_id 相同内容零写入，不同内容报冲突。批处理逐条事务、逐项状态与错误；任一失败总状态 partial_failure 且退出码2，已成功条目不撤销，未完成事务须 recover 后继续。API 对应 `register/recheck/prepare_image/check_source/effective_source`。

原生 PDF 使用 Poppler `pdftotext` 实际读取指定页，精确匹配 quote；含图页用 `pdfimages` 识别并保守待核。原始 TXT/Markdown 精确匹配指定行/段落。引文一致性可以自动检查；归纳的 Fact 命题是否超出引文仍由 Agent 自查，程序不作语义真实性裁断。原件不可访问可先登记 blocked；只有 external_ref 时为 pending。文件 hash 不匹配报错，不悄悄采信替换文件。缺依赖/解析失败报错，不伪造检查成功。

扫描页仅 OCR 不得 checked。`prepare-image` 用 pdftoppm 渲染实际原页，返回绑定 Matter、定位、原件hash与影像hash的 receipt；**prepare 不算核对**。Agent 必须实际查看返回图，随后提交：

```json
{"receipt":"64位hash","quote":"与来源quote相同","legible":true,"ambiguities":[],"observation":"实际看到的表头、所在行与上下文","field_checks":{"金额":"逐位、符号、币种和应付/实付口径","期间":"对应期间及日期精度","主体":"表头雇主与付款人区别"}}
```

这是受信 Agent 的观察记录接口，不能密码学证明模型观看行为，也不自带OCR/视觉模型。调用者不得凭OCR文字或其他AI摘要伪造 observation。模糊内容 legible=false 或 ambiguities 非空，结果 blocked。扫描件高影响字段缺复核记录拒绝提交。影像/原件变化或旧 receipt 跨材料/跨案件不能复用。图像原件目前支持 PNG；其他格式通过原PDF核对。

## 失效、联动和来源补正

inspect、Core只读视图与5.1渲染动态比较原件hash，变化后有效状态降 pending；recheck 将失效及原检查历史持久化。**不能直接覆盖失效来源的hash后继续称已核对**，取得新原件后新建 Fact 并 supersedes 旧ID，保留旧表达和依据。Fact新增、检查变化通过 Issue.source_review 提示重评；律师确认不变。快照语义hash包括逐源有效状态、原件hash、核对方式、风险、争议状态，忽略检查时间/执行者的格式变化。

未完成来源核对生成同一个source_task_key对应的TASK，核对完成自动结项并留痕，原件再次失效则重新打开该自动结项任务。

Fact与底稿同事务提交，不改写ISS判断。ISS正文与来源指针仍为分析权威；仅来源核验不改 current_position。`memory.py context` 恢复各会话的当前状态；来源警告不阻断研究，但人工内容冲突须先处理。

## 五部分底稿及人工改稿

可阅读骨架见 `workpaper-5.1-template.md`，实际内容由 workpaper_render 从ISS与State投影。

新启用记忆默认 renderer_version=5.1。旧案继续原渲染版本；先运行 `workpaper.py --case-dir "$CASE"`，默认生成 preview/diff，审核后 `--apply` 才切换，保留原受管区外的全部内容。

1. 案件概况：基本案情和事实/程序时间线；Fact来源和性质逐项可见，不从散文猜具体日期。
2. 当前进度与思路：`workpaper.progress`（若已有）及ISS当前研究摘要/阻碍，不以计数替代思路。
3. 争议焦点：当前判断、利弊事实依据、法律、调查和发问。读取完整ISS权威正文，避免320字摘要截掉必要问题。
4. 诉讼策略：按主攻/防范/备位组织全案，附ISS指针，逐段标明确认等级；strategy作者可用“主要突破方向/需要防范的问题/备位考虑”三级Markdown标题明确分段。没有依据不自动编造备位。
5. 庭审待准备事项：只从pending_items选当前阶段、高优先或有期限的未完成项。可用 workpaper.current_task_refs 显式选入仍适用于当前阶段的旧任务，任务正文、状态和优先级均不改变。5.1 pending正文增量按问题＋正文哈希登记统一TASK；相同行动不重复，旧调查段仍留第三部分。新文字属于新候选任务，旧条目状态不被自动删除或重置。

主稿是内部办案汇编。完整法律检索、证据与修订历史在ISS；正式成品不在自动写白名单。未知法律核验状态不得自动显示已核验。原始材料及 `_methods` 不写入本流程。

律师可直接改所在位置：现有受管区/ISS章节hash发现人工改变时停止覆盖，保留原文。运行 workpaper.py 形成独立预览及diff，明确“本地人工改动待合并”；人工修改不自动成为权威ISS结论。受管区外文字保留。当前采用整受管区保守阻断，未实现逐段自动三方合并；需按律师指示将改变转为对应ISS的受控capture/confirm/commit，再人工合并主稿并校验基线，不可直接抹掉hash保护。

事务中断先 `memory.py recover --case-dir "$CASE"`；恢复仅在目标为旧hash或事务新hash时前滚，人工/身份改变停止。迁移回滚：`workpaper.py --case-dir "$CASE" --rollback TRANSACTION_ID`，只有迁移后相关文件仍完全等于该事务输出、快照校验通过时才恢复旧主稿及State；有后续人工编辑或研究增量时拒绝回滚，保留当前数据供人工合并。每个事务备份和journal保留在 `_memory`。
