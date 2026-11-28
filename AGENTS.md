# AGENTS.md — 多 Agent 协作规则（Hermes 编排 ⇄ Antigravity `agy` 执行）

本项目（LawMate / 法研）采用「Hermes 决策与验收 + Antigravity 后台实施」的双 Agent 结构。本文件是双方共同遵守的契约。

## 0. 运行时事实（已实测，勿凭记忆改）

| 项 | 值 |
|---|---|
| 项目 | LawMate：React + TS + Vite + Dexie 本地优先；分阶段开发 |
| `agy` CLI | v1.5.19，`C:\Users\hamster\AppData\Local\agy\bin\agy.exe` |
| 队列插件 | `daak-duffy` 0.3.0（即 antigravity-duet）；工具 `duet_queue`、`ruflo_swarm`；斜杠 `/duffy`、`/duet` |
| 队列库 | `%LOCALAPPDATA%\hermes\plugin-data\daak-duffy\duet.db`（SQLite WAL） |
| 项目根 | `H:\办公\LawMate`（worker 通过 `DUET_PROJECT_ROOT` 挂载） |
| 本地补丁 | 插件目录 `local-patches/windows-project-dispatch.patch`：去 `--no-tools`（agy 1.5.19 无此 flag）、去 `--disable-slash-commands`（会阻断 `/swarm` 展开）、cwd=项目根、模型池替换失效的 `gemini-3.1-pro-high`、库自锁修复、超时读 `DUET_TASK_TIMEOUT`（默认 900s） |
| 网络 | agy 必须经代理 `HTTP(S)_PROXY=http://127.0.0.1:7897`，否则静默卡死；启动器已内置，`NO_PROXY` 排除本地回环 |
| 补丁重打 | `cd %LOCALAPPDATA%\hermes\plugins\daak-duffy && git apply local-patches/windows-project-dispatch.patch` |

## 1. 职责边界

**Hermes（编排方）**
- 需求拆解、架构决策；维护 `.agent-bridge/ADR.md` 与 `MEMORY.md`
- 派发任务、盯 `awaiting_approval`、向你汇报【任务目标 / 涉及模块 / 风险点】
- **最终 diff 审核**：逐段读 `git diff`，摘要报告不算验收
- 改动前必读 `docs/adr` 与 `docs/03-数据字典`；评分口径默认**法考**

**Antigravity（实施方，`agy` 后台 worker）**
- 一切涉及 **≥3 个文件**的修改、重构、新模块开发、单元测试，一律走 `duet_queue`
- 单文件/单函数的小改动不走队列，Hermes 直接改
- 只改本仓；不擅自新增依赖（需先有 ADR）；不碰 `node_modules/`、`dist/`

## 2. 任务派发标准格式

`duet_queue(action="add", title=..., prompt=...)` 的 prompt 一律用下面模板，前缀是 `/swarm`：

```
/swarm <目标，一句话>

- Explorer：先扫描依赖与影响面（读 src/、shared/、tests/ 与 docs/adr），
  列出将被改动的文件、调用链与风险；此阶段不得修改源码。
- Worker：按影响面实施代码修改，为每处改动补充或更新 vitest 测试。
- @verifier：运行 `npm run check`（lint + typecheck + test + build），
  必须零报错才算完成（DoD）。

约束：只改本仓；不新增依赖除非 ADR 已批准；评分口径维持法考。
结束时输出：改动文件清单、`npm run check` 的实际输出、遗留风险。
```

**为什么是 `/swarm` 而不是 `/teamwork`**（见 ADR-002）：`/swarm` 的原生角色正是 Explorer / Worker / `@verifier`，可 headless；`/teamwork` 的角色是 Sentinel / Orchestrator / Critic / Challenger / Auditor，开跑前有交互式访谈，且固定写入 `~/teamwork_projects/{项目名}`（不在本仓），需付费计划。

## 3. 审批闭环

1. agent 通过 `duet_queue` 创建的任务一律落在 `awaiting_approval`；工具 schema 里没有 approve —— **我不能自审**。
2. 进入 `awaiting_approval` 时，我对你按三段汇报：**任务目标 / 涉及模块 / 风险点**，等 `/duffy approve <ID>`。
3. 放行后 worker 执行；我读 `/duffy show <ID>` 后跑 `git diff` 复核，结论只写两种：
   - **通过** —— 附 diff 摘要 + `npm run check` 输出
   - **退回** —— 附具体问题 + 重派 prompt（注明上一轮哪条 DoD 未达成）

## 4. 记忆分工

| 内容 | 位置 |
|---|---|
| 架构决策（长期，供 Antigravity 读） | `.agent-bridge/ADR.md`（追加，不改历史条目） |
| 跨会话稳定事实与约定 | `MEMORY.md` |
| 单次任务过程、中间产物 | `.agent-bridge/handoff/`（已 gitignore） |
