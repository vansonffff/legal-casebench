# P3：Methodology Contract v1

日期：2026-10-15。开发版本：Core 5.0.0-alpha.2。P0–P2 契约保持；方法库独立于每案的 State，不升级 Matter / State / Registry，不新增案件回写或 DSH Remote。

## 权威与信任边界

方法主体只含 title / purpose / scope / steps / checklist / boundaries / tags 与 schema_version。禁止来源 Matter、原案事实、立场、结果、原文段落和私有材料链接。`_methods/_index.json` 是正式发布与版本的权威索引，指向不可变候选和经审核 Markdown；正文经候选重新渲染后必须字节一致。全文及候选 hash 保护手工修改，不能仅改索引 hash 就把新文字当成已审核。

新方法需要先抽象，不能先把旧案原文放进候选等待“脱敏”。自动筛查只拒绝可识别的模式；语义遗漏风险仍需明确人工审核。候选不等于正式方法，跨案消费者只可使用 list/search/show 的批准版本。

## 命令与版本

- list/search：仅 approved 的 active_version，默认 limit=10，最大 50；返回摘要而非全部全文，未命中为空。
- show：当前正式版本全文、审核、hash、使用限制；缺批准记录或正文变化即拒绝。
- propose：严格主体 schema；operation_id 幂等；新 METHOD 高水位；`--id` 提出下一版本。相同方法已有版本时 unchanged，未变更不写。
- review：显式读取指定候选，展示筛查和逐项人工审核要求；不赋予调用权限。
- approve：指定 ID、version，审核 JSON 必须绑定 candidate_sha256；六项语义审核均为布尔 True，记录审核人、带时区时间和无个案信息的指示标识。
- legacy-preview：仅 dry-run，无 apply。输出编号、hash、风险项，不返回原案信息或原文，不创建 _methods。

主体及审核 JSON Schema 随技能发布在 `common/schemas/`；运行时除静态 schema 形状，还检查空白文本、章节重复、路径边界、实际文件 hash 与内容筛查。

审核接口不认证操作者是否为真人。调用方必须取得针对候选的真实用户批准，不能因“开发功能”自动批准方法。个案内指示原文在原任务留存，方法库只留无个案信息的短引用。已批准后不可更换审核记录；正文变更另提新版本。

## 安全发布与失败重试

整个写入使用工作区原 `.case-bench.lock` 和 workspace_io 的 SHA/CAS、atomic_write，不另造锁或改动案件事务。

本阶段利用不可变对象避免对多份既有业务文件原地覆盖：候选／正式 Markdown 先创建，最后 CAS 写单一索引；任意中断前的旧索引继续有效，不会开放未批准版本。正式版 v1 为 METHOD-0001.md，其他版本为 METHOD-0001.vN.md。候选修订不替换旧正式正文，批准新版才移动 active_version；旧对象永久保留。

索引写失败可能留下未登记对象。没有新索引指针时，消费者不会读取它。重试相同 operation 或相同审核时，核对请求、候选或正式内容逐字节相同才能补交索引；不同内容停止，保留现场。故障注入覆盖候选和正式对象写入后索引失败；不把该证据称作断电耐久性验证。

空库 list/search/legacy-preview 不创建目录。所有方法与旧库读取都拒绝符号链接文件、目录以及路径穿越；用户指定的工作区根必须已经存在。不自动扫描其他工作区／聊天，不根据方法标题推断案件或搬运材料。

## 旧库隔离与迁移边界

旧 Practice JSON/Markdown 和 authorities 的读取仍用原解析规范，但先加新入口围栏。预览不提供自动迁移资格；每项均要求人工抽象。旧 `practice.py` 和原 DSH 经验入口保持兼容，未在 P3 替换或改写。Core memory context 默认仍不加载方法；Agent 按任务关键词读取少量已审核方法，再回到当前案件核验。

本轮不创建真实工作区 `_methods`，不迁移旧数据，不批准真实方法、不发布各端、不实现 P4 新页面。虚构测试中的 True 审核均为测试夹具，不代表用户对任何实际内容的批准。
