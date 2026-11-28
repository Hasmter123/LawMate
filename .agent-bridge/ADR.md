# ADR — Hermes ⇄ Antigravity 多 Agent 异步协作（LawMate）

> 供 Antigravity 后台任务读取的架构决策记录。只追加，不改历史条目。编号 ADR-00N。
> 项目：LawMate / 法研（React + TS + Vite + Dexie，本地优先，分阶段开发）。

## ADR-001 派发通道：daak-duffy 队列 + 本地补丁（2026-11-28）

**背景**：daak-duffy 0.3.0（目录名 `antigravity-duet` 已改名）原样运行时，worker 调 agy 的命令行是
`agy --model … --disable-slash-commands --print-timeout 180s --no-tools -p <prompt>`。

**实测结论**（agy v1.5.19，Windows 10）：
- `--no-tools` **不存在** → `flags provided but not defined: -no-tools`，每条任务必然失败
- `--disable-slash-commands` 存在，但会阻止 `/swarm`、`/teamwork` 前缀展开
- worker 的 cwd 原本是 `plugin-data/daak-duffy/workspaces/task_<id>`，与项目仓库无关

**决策**：给插件打本地补丁 `local-patches/windows-project-dispatch.patch`（插件目录内）：
1. `resolve_agy_bin()` 增加 Windows 路径 `%LOCALAPPDATA%\agy\bin\agy.exe`
2. 去掉 `--no-tools` 与 `--disable-slash-commands`；非 confined 时追加 `--mode accept-edits --dangerously-skip-permissions`
3. 任务 cwd 改为环境变量 `DUET_PROJECT_ROOT`（缺省回落到任务工作区）

**后果 / 风险**：Worker 在仓库内改文件、执行命令不再逐条询问，唯一安全闸是队列的人工审批 + Hermes 的 diff 审核。插件升级会覆盖补丁，需 `git apply` 重打。

## ADR-002 派发前缀用 `/swarm`，不用 `/teamwork`（2026-11-28）

| | `/swarm` | `/teamwork` |
|---|---|---|
| 角色 | Explorer / Worker / `@verifier`（与我们的分工一致） | Sentinel / Project Orchestrator / Critic / Challenger / Auditor |
| 启动方式 | `/swarm <task>` 立即开跑，可 headless | `/teamwork <goal>` 后先做交互式 scoping interview |
| 工作区 | 当前工作区 | 固定 `~/teamwork_projects/{项目名}`，**不在本仓** |
| 计划 | 所有计划 | 需付费计划 |

**决策**：队列派发一律 `/swarm`。需要跨天里程碑迁移时，人工在 `agy` TUI 内跑 `/teamwork`，不走队列。
**已验证**：headless `/swarm` 会实际派生 worker / verifier / monitor 角色，改文件并跑测试并回报 DoD 结果。

## ADR-003 任务 cwd = 项目根（2026-11-28）

**决策**：worker 以 `DUET_PROJECT_ROOT=H:\办公\LawMate` 启动；任务产物与日志留在 `plugin-data/daak-duffy/workspaces/task_<id>`，prompt 中同时告知两者。

## ADR-004 审批与验收分离（2026-11-28）

**决策**：队列 `awaiting_approval` 是"是否允许动手"的闸；Hermes 的 `git diff` + `npm run check` 是"做得对不对"的闸。两者都过才算完成，摘要报告不作为验收依据。

## ADR-005 agy 必须走本地代理，否则静默卡死（2026-11-28）

**证据**：本机直连 `antigravity.google` / `oauth2.googleapis.com` / `accounts.google.com` 全部 `000`；经 `http://127.0.0.1:7897` 则 200/302。症状有欺骗性：`agy -p ...` 不报错、不打日志、静默挂到被杀；`agy models` 提示 `timed out waiting for available models`。

**决策**：worker 启动器显式设 `HTTP_PROXY` / `HTTPS_PROXY` / `ALL_PROXY`，并 `NO_PROXY=127.0.0.1,localhost,::1`。agy 是 Go 二进制，直接读这些变量；worker 子进程继承，无需改插件。
**运维含义**：代理端口变了要改启动器；代理没起时 worker "在跑但任务是哑的"。

## ADR-006 模型池、库自锁与超时（2026-11-28）

**模型池**：`agy models` 实测 28 个可用模型，插件写死的 `gemini-3.1-pro-high` 已不存在 → 改为 `gemini-4-carbon-high`，别名 `pro` 同步。

**库锁**：任务成功写回时报 `database is locked`。根因**不是并发**：`process_next_task()` 在 UPDATE 事务未提交时调 `store.add_log()`，而 `add_log` 另开一条连接 → 同进程自锁。修法：日志改到提交并关闭连接之后（`log_note` 延迟落盘）；`_connect()` 另加退避重试与 `busy_timeout=60000`。

**任务超时**：`/swarm` 实测远超插件写死的 180 秒 → 读 `DUET_TASK_TIMEOUT`，默认 900 秒。

## ADR-007 常驻方式：Windows 计划任务（2026-11-28）

**决策**：用 `schtasks /SC ONLOGON /RL LIMITED` 注册 `DAAK Duffy Worker`，由 `daak-duffy-worker-service.cmd` 包一层把输出追加到 `plugin-data/daak-duffy/worker.log`（便于事后核对挂载的项目根与看板 token）。
**理由**：不引入 NSSM 之类额外服务管理器；计划任务随登录自动起，日志可查，失败可见。

## ADR-008 多角色任务：超时必须中止，不得进入模型 fallback（2026-11-28）

**事故**：首单 `/swarm` 引擎任务（queue #5）在 `agy` 侧跑到 900s 打印超时后**没有退出**；daak-duffy 把"超时"当成"额度耗尽"，自动切到下一个模型**把整个任务从头重跑**——抓到时已经跑到第 4 个候选（`gemini-4-carbon-high`）。后果是同一份仓库可能被两个 agent 反复改写，且单任务实际耗时可达 `候选数 × 超时`。

**决策**：
1. 插件补丁：`subprocess.TimeoutExpired` 直接抛错中止，**不再触发 fallback**（fallback 只留给 `RESOURCE_EXHAUSTED` / 配额类失败）。
2. **多角色任务（`/swarm`）一律把 `DUET_TASK_TIMEOUT` 设为 1800s**（单角色小任务可留 900s）；该变量在启动器环境里设置，worker 继承。
3. 超时中止后由 Hermes 接管验收：产物在盘上就自己跑 `npm run check`、逐行审 diff，再把队列行如实收尾（不假装 agy 正常返回）。

**代价**：长任务会更长时间占用 worker（串行）；需要时手动重启 worker 或提高超时，而不是靠 fallback 兜。
