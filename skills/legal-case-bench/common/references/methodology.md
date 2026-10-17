# 纯方法论库 v1

`<CaseBench 工作区根>/_methods/` 跨案件仅共享抽象分析方法、步骤、清单和适用边界。没有命中时继续正常办案，不自动检索旧案内容。不创建第二套案件状态，不复制本案事实、客户信息、律师立场、结果或原法律文书段落。

## 按需读取

先按当前任务的主题搜索，最多取少量匹配；list/search 只返回已审核的当前正式版本摘要，不把候选送入办案上下文。选定后 show 读取对应全文。方法不是法律依据或核验结果；当前案件的材料、法条、案例真实性、效力和适用性仍独立核验。

```bash
python scripts/methodology.py search --root "<工作区>" --query "证据 矛盾" --limit 3
python scripts/methodology.py show --root "<工作区>" --id METHOD-0001
```

空库读取返回空结果，不创建目录；list 支持同样的 query/limit。`casebench_view.py method-list|method-search|method-show` 是对应只读投影，参数相同。DSH 新页面尚未接入。

## 提出与审核

先在当前已授权任务中抽象出纯方法，内容只有 schema_version=1、title、purpose、scope[]、steps[]、checklist[]、boundaries[]、tags[]。遵循 `schemas/methodology.schema.json`。不保存 origin、matter_id、会话原文、来源案件路径或判决结论；需要保留原案溯源时留在原案内部，不能塞进方法库。每个方法明确适用范围及失效边界。

```bash
python scripts/methodology.py propose --root "<工作区>" --input "<纯方法.json>" \
  --operation-id "<稳定幂等键>" --actor codex
python scripts/methodology.py review --root "<工作区>" --id METHOD-0001 --version 1
```

自动筛查会拒绝常见案件编号、身份／联系方式、主体或日期金额、个案裁判／法律结论、私有链接、凭据与嵌入附件等风险。错误只返回风险代码，不回显疑似隐私片段。筛查不是语义脱敏保证；没有命中仍必须由律师审核，不能当成“已经脱敏”。候选只供 review 审核，show/search/list 不开放调用。

向用户呈现具体候选及适用边界，取得针对这个版本的明确批准后，才按 `schemas/methodology-review.schema.json` 生成审核 JSON，逐项登记：

- no_case_facts：没有个案事实；
- no_identifiers：没有可识别当事人／客户及特殊个人信息；
- no_case_positions_or_results：没有个案立场、裁判结果或替代本案研究的结论；
- no_document_excerpts：没有原法律文书段落；
- abstract_method_only：只有抽象操作框架；
- scope_and_limits_checked：已核对适用条件与限制。

审核记录另含 candidate_sha256（review 返回的完整候选文件 hash）、reviewer、带时区的 reviewed_at、instruction_ref（无个案信息的短指示编号）。instruction_ref 不保存私有链接、原案编号或指示全文；真实指示留在原任务。示例中的全 True 只说明格式，不能当成律师实际决定。用户“开发 P3”不等于批准任何真实方法。机器自称、默认选项、未答复均不能批准。

```bash
python scripts/methodology.py approve --root "<工作区>" --id METHOD-0001 --version 1 \
  --review "<逐项真实审核.json>" --actor codex
python scripts/methodology.py show --root "<工作区>" --id METHOD-0001
```

approve 是调用方按真实指示登记的接口，不是人类身份认证服务；Agent 不得自行填 True 绕过决定。审核绑定候选 hash，改过正文的旧审核失效；资料或方法变化应新建候选，不能改旧审批。

## 修订与人工编辑保护

同一个方法修订：propose 加 `--id METHOD-0001`，自动分配下一整数版本。修订候选未批准时，旧正式版本继续可用；批准新版后才切换，旧正文和审核保留。旧候选不能使正式版本倒退。没有变化返回 unchanged；同幂等键异内容拒绝。

正文及候选为不可变文件。人工编辑后 show/search/review 会报 hash 冲突，不覆盖、恢复或静默接受；保留现状，将人工变更另提下一版本并获得具体审核。不要修改索引 hash 来绕过冲突。新候选成功不表示已经成为可调用方法。

文件结构：

```text
_methods/
  _index.json                     # 版本与正式发布指针；单文件 CAS 发布
  candidates/METHOD-0001.v1.json   # 不可变候选，无原案来源
  METHOD-0001.md                  # 首个正式版本（如版本 1 获批）
  METHOD-0001.v2.md               # 后续正式版本，旧版保留
```

如果首个获批的是版本 2，则首个正式文件为 METHOD-0001.v2.md；以 list/show 返回路径为准，不猜路径。索引必须存在相应 approved 记录且全文 hash 通过，磁盘上有一个 Markdown 不表示已经发布。

索引最后原子发布；中断后先回读，未发布对象不会被检索。如果保留了相同候选／审核输入，可以重试同一操作：只有内容逐字节相同时复用未登记对象，异文停止。不删除残留文件来强行分配 ID，不改写旧索引，不覆盖人工修改。现阶段没有永久删除方法或自动重建索引命令。

## 旧经验迁移预览（只读）

```bash
python scripts/methodology.py legacy-preview --root "<旧经验所在工作区>"
```

默认且仅支持 dry-run，没有 apply 参数。读取旧 `_practice` 后，仅输出旧经验编号、hash、是否有来源元数据、依据数量和风险代码；不输出正文、案件名、立场、来源 UUID 或依据全文，不写新库。预览只供当前工作区审查，不送给其他案件作为研究内容。机器未命中也一律标 manual_abstraction_required，不能自动批准迁移。

需要迁移某项时，在授权范围内于原任务人工核对旧内容，另行抽象成纯方法 JSON，再 propose → review → 用户批准 → approve。旧文件保持不变。没有自动迁移、批量批准或旧经验直接晋升方法的捷径。
