# CaseBench 5.1 源码开发验收

版本5.1.0-alpha.1，未发布。基于本地5.0增量实现：Fact逐来源核对、原件变更失效、争议与律师采纳分层；五部分律师底稿、统一行动索引；保守迁移preview/diff、人工编辑保护及有hash保护的回滚。Matter v1/State v4和旧Fact/Issue身份继续兼容，DSH前端布局未变。

协议与操作见 `skills/legal-case-bench/common/references/fact-source-5.1.md`；Schema和五部分模板位于同一common树。新增`fact_source.py`、`workpaper_render.py`、`workpaper.py`；复用memory.py、memory_transaction.py及casebench_view.py。

验证：Python396项（新增5.1业务24项）、DSH51项通过。虚构劳动争议已实际执行扫描原页OCR、pending入账、查看原图、高影响字段核对、checked及底稿更新；原生记录5000与扫描记录6000仍保留冲突，不升级真实性或律师立场。模糊页实际观察为blocked。六争点、纯法律问题、手改策略、跨会话恢复、任务幂等、原件失效、批量部分失败、路径/身份、事务中断及回滚均有测试。

边界：Core不内置OCR/视觉模型，观察提交信任受信Agent实际观看；原生引文匹配不替代命题的语义核对。人工冲突采取保守停止及差异建议，尚无自动三方合并。Windows仅做路径和CRLF用例；未测真实Windows或本轮DSH桌面Host。未写真实案件、未更新安装、未发布。完整报告、原始运行日志、快照和分阶段差异保存在 `Agents/过程稿/casebench-5.1-20261016/`。
