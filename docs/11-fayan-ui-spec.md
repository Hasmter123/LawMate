# 法研（Fayan）UI 改造 · 审阅版规格

> 来源：`H:\qq\Fayan Ui Refactor Spec.md`（用户提供，下称「原任务书」）。
> 本文是 Hermes 审阅后的执行版：**改了哪些假设、哪些不派、派给 Qoder 的四单任务边界与验收口径**。
> 派发前主检出必须干净；同一项目同时只允许一个写任务。

## 一、审阅结论（先看这段）

原任务书是按**改造前**的界面写的。当前主检出（`e2c9c9b`）已经完成原任务书的 Phase 1 大部分内容：

| 原任务书 Phase 1 条目 | 现状 |
|---|---|
| 五格底栏 今日/法典/刷题/复习/我的 | **已完成**（`src/navigation.ts`、`AppShell.tsx`），`更多` 抽屉已删 |
| 移除 IndexedDB 说明、阶段验收卡片 | **已完成**（旧 `Dashboard.tsx` 已删除，`Today.tsx` 重写） |
| 记忆指标卡 `今日到期/本轮已学/卡片总数` | **已完成**（`ReviewHub.tsx`） |
| 空状态按钮重复堆叠 | **已完成**（`EmptyState` + `ImportLauncher`） |
| 宣纸白 + 法典红 token | **已完成**（`index.css`），色值与任务书一致 |
| 改名「法研」、新印章图标、备份文件名 | **未做**（见第四节，Hermes 自己做） |
| 夜间模式色值 | **部分**：现有深色是 `#0f1013/#131418`，任务书要 `#1B1917/#24211E`，需改 token + 手动切换 |

### 五处必须在执行前修正的冲突（原任务书照做会出事）

1. **改名不能连库名一起改。** `DB_NAME='lawmate'`、快照里 `app:'lawmate'` 是历史数据的锚点。只改**显示名**；
   包名 `com.hamster.lawmate` 也保留（改包名等于装一个新 app，用户数据全丢）。
2. **夜间模式不能只改色值。** 现在主题只跟系统 `prefers-color-scheme`，而 `appSettings.theme`
   字段（`system|light|dark`）已经存在却没被使用。要手动切换必须：写 `data-theme` 属性 →
   CSS 用 `[data-theme='dark']` 覆盖 → 原生壳里同步 `StatusBar.setStyle()`。
3. **「解析里点法条弹浮层」缺前提。** 解析正文是纯文本，没有结构化引用。必须先做文本匹配
   （`《…》第…条` / `《…》第X条之一`）再查 `statutes` 表；**查不到就不弹**，不能弹空抽屉。
4. **主观案例题自评是新增题型，不是交互改造。** `questionTypeSchema` 只有
   `single|multi|indefinite|tf`，没有主观题；而且采分点数据哪来、怎么判「半对」都没有定义。
   **本轮不做**，理由：动评分口径 + 数据结构，按分工四问归 Hermes，且需要先定数据来源。
5. **倒计时需要新字段。** `appSettings` 里没有考试日期，加字段要动 `schemas/settings.ts`
   （schema 变更归 Hermes，不派 Qoder）。

## 二、验收口径（所有任务共用）

- 验收命令：`npm run check`（eslint + tsc + vitest 147 用例 + vite build）。
  Qoder 的 worktree 里没有 `node_modules`，所以**以我（Hermes）在主检出复跑的结果为准**。
- 抽检：每个任务至少人眼看 1 个真实数据样例（法条条号、案号、题目）不是占位值。
- 界面任务必须附「改前 / 改后」各一张 390×844 截图（`node scripts/…` 或浏览器即可），
  不接受只有代码没有画面的交付。
- 禁止项（写进每个任务的 objective）：不新增依赖、不改 `package.json`、不动
  `src/db/migrations.ts`、`src/db/storeSchema.ts`、`src/schemas/**`、不改测试期望之外的文件、
  不自创颜色字面量（只能用 `index.css` 里的既有 token）、不改路由表。

## 三、派给 Qoder 的四单（按优先级）

### T1 · 刷题会话页：底栏、退出确认、计时、快刷（Phase 2 前半）

- **文件**：`src/pages/PracticeSession.tsx`（只此一个文件，必要时可加
  `src/components/question/QuestionTimer.tsx` 一个新文件）
- **要做**：
  1. 底栏已在 `sticky bottom-0`，改成真正贴底不随内容滚动的固定栏，并让主内容留出等高 padding
     （避免最后一道题的解析被盖住）。
  2. 左上角加 `< 退出`：有未提交作答时弹确认，两选项「暂存退出」（写会话草稿后回 `/practice`）
     与「直接交卷」（走既有 `finishSession`）。没有作答则直接返回。
  3. 顶部中间加计时徽章：本题用时，超过 90 秒变琥珀色（`text-warn`），不弹窗不打断。
  4. 单选题加 `⚡ 快刷` 开关（localStorage 记忆）：开启后点选选项即提交并展开解析；
     多选 / 不定项**永远**保持手动「提交本题」，开关对它们无效（防误触）。
  5. 题干右上角加 `标疑`（本地标记，用 `questions.disputed` 之外的新本地状态？→ 不，**只做展示用
     的本地 toggle，不写库**）与 `标争议`（走既有 `setDisputed`）。
- **禁止**：改判分逻辑（`domain/scoring.ts`）、改 `recordAnswer`/`finishSession` 的语义。

### T2 · 结算页：圆环配色、用时、转化按钮、明细分段（Phase 2 后半）

- **文件**：`src/pages/PracticeResult.tsx`
- **要做**：圆环用 good/`#2E5C34`、半对 `#D97706`、错 `accent`；补总用时与均题耗时
  （从 `sessions`/`attempts` 的时间戳算，没有就用作答时间求和，算不出来就别显示）；
  成绩卡内放「重练错题 (N)」与「错题一键制卡」；逐题明细加 `全部/错题` 分段，行内可展开解析。
- **禁止**：改错题入库规则、改制卡字段。

### T3 · 法典：限定词高亮与挖空背诵（Phase 3 前半）

- **文件**：`src/pages/Codex.tsx` + 新文件 `src/components/codex/StatuteText.tsx`
- **要做**：`应当/不得/但是/除外/无效/善意/可以/推定` 命中即高亮（`<mark>` 用 accent-soft）；
  页头加「挖空背诵」开关，开启后上述词变成等宽遮罩块，点击逐个揭晓；开关状态记忆在 localStorage。
- **禁止**：改动条文原文（逐字入库的约束）、不改 `statutes` 表的读写。

### T4 · 备份提醒与粘贴导入（Phase 4 后半）

- **文件**：`src/pages/settings/Data.tsx`、`src/pages/Profile.tsx`
- **要做**：导出成功后把时间戳写进 `localStorage['lawmate.lastBackupAt']`（键名沿用 lawmate，
  不随显示名改）；`Profile` 顶部在超过 7 天未备份时显示琥珀提醒条 + `立即备份`；
  导入区支持「粘贴 JSON 文本」与「复制标准 JSON 模板」。
- **禁止**：改快照结构与版本号、改 `app:'lawmate'` 标记。

## 四、Hermes 自己做的部分（不派）

1. 显示名改「法研」：`AppShell.tsx`、`index.html`、`main.tsx` 错误页、`Profile.tsx` 页脚、
   `shared/constants.ts` 的 `APP_NAME`、PWA `manifest`。**`DB_NAME` 与快照 `app` 标记不动。**
2. 印章图标落到 `public/icons/*` 与 `android/app/src/main/res/mipmap-*`。
3. 夜间模式：深色 token 改 `#1B1917/#24211E/#332E2A/#EDE8DF/#B4ACA2`，
   加 `[data-theme='dark']` 覆盖 + `Settings` 里的日/夜/跟随系统三态开关 + 原生壳状态栏同步。
4. `schemas/settings.ts` 新增 `examDate: string | null`（ISO 日期）与 `dailyQuestionLimit: number`，
   并在 `Today`/`Profile` 里用起来（倒计时与每日上限进度）。
5. 备份文件名 `fayan_backup_YYYYMMDD.json`（与 T4 的键名约定不同，别混）。
