# CaseBench DSH 插件 5.3.0-rc.1

本版为 RC / 试用，非稳定版。发布范围是 `integrations/dsh/`：

- 目标宿主：DSH Desktop 0.3.0-rc.1，兼容声明覆盖 0.3.x（含即将发布的 0.3.0-rc.2）。
- 随包技能：CaseBench Core 5.3.0-alpha.4（由共享技能源组装到 `integrations/dsh/dist/skill/`）。
- 依赖边界：`@deepseek-ai/schemastery` 为可选 peer（`^3.18.4 || ~3.20.0`），由 DSH 宿主提供；`zod 4.6.5` 为插件自身普通依赖，随安装包安装。
- 自动化证据：`node --test test/*.test.js`，69 passed / 0 failed；`pnpm-lock.yaml` frozen 校验通过。
- 未覆盖：真实 DSH 0.3.0-rc.1 / rc.2 Desktop 的新装、升级、冷启动、配置持久化与可视界面验收。不得将自动化通过表述为桌面验收通过。
- 仓库其余 `skills/`、`tests/`、`FREEZE.json` 是 5.2.0-alpha.1 的历史归档，本次不改写；使用插件请以 `integrations/dsh/` 为准。
