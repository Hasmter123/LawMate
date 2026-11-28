# iOS 适配：现状、已改内容与 Xcode 检查清单

日期：2026-11-26

## 一、探测结论（先看这段）

| 问题 | 结论 |
|---|---|
| 跨端封装方案 | **Capacitor 8.6.2**（`@capacitor/core` / `@capacitor/android` / `@capacitor/status-bar`）+ React 18 + Vite 6，数据层 Dexie（IndexedDB） |
| iOS 工程 | **不存在**。仓库里只有 `android/`；`npx cap add ios` 从未执行 |
| 能否在本机构建 iOS | **不能**。本机是 Windows 10，Xcode 只能在 macOS 上跑；没有 `ios/` 目录、没有 Podfile、没有签名证书 |
| 现在能做的 | 把 **Web 层**做成 iOS-ready（这次已完成），并给出在 Mac 上执行的完整步骤与真机检查清单 |

也就是说：**第 1/2 步里能改的都改了，第 3 步的原生部分（沙盒写入、Share Sheet 原生插件、AppIcon、TestFlight）必须在 Mac 上做**。
下面「已改」是这次真实落在代码里的；「待 Mac」是清单，不是已完成项。

## 二、已改（Web 层，安卓同样受益）

| 项 | 位置 | 说明 |
|---|---|---|
| `viewport-fit=cover` | `index.html` | 原本已有，本次确认未丢 |
| iOS 独立窗口元信息 | `index.html` | `apple-mobile-web-app-capable/title/status-bar-style`、`format-detection=telephone=no` |
| 顶部安全区 | `src/styles/index.css` | `body { padding-top: env(safe-area-inset-top) }`（此前已加） |
| 底部安全区 | 底栏 `AppShell`、刷题贴底栏、弹层 `.lm-sheet` | 都是 `env(safe-area-inset-bottom)`（此前已加） |
| 禁用外层回弹 | `index.css` | `body { overscroll-behavior-y: none }` |
| 软键盘不放大 | `index.css` | `@supports (-webkit-touch-callout: none) { input, textarea, select { font-size: 16px } }`——只在 WebKit 生效，桌面/安卓仍是 13px |
| 视口高度 | `index.css` | `body { min-height: 100dvh }`（替代 100vh，软键盘弹出不会算错） |
| 点击灰块 | `index.css` | 全局 `-webkit-tap-highlight-color: transparent` |
| 3D 翻面加固 | `index.css` | 正反面 `backface-visibility: hidden` + `-webkit-` 前缀 + `transform: translateZ(0)`，容器补 `-webkit-transform-style: preserve-3d` |
| 热区 ≥ 40px | `PracticeSession` 标疑/标争议 `h-10`；`Codex` 挖空背诵 `h-10` | 小图标按钮统一 40px 高 |
| 持久化存储 | `src/main.tsx` | 启动后 `navigator.storage?.persist?.()`，未授予时只在控制台提示（不打断启动） |
| 文件选择器 | `ImportPanel`、`settings/Data.tsx` | `accept` 补 `public.json`，iOS「文件」App 里 JSON 不再变灰 |
| 导出兜底 | `src/useCases/exportBank.ts` | 新增 `saveJson()`：**仅 iOS** 且支持 `canShare({files})` 时弹系统分享面板，可存进「文件」；其余平台仍走 `<a download>`；用户取消分享不写备份时间戳 |

实测（桌面 390×844）：`min-height` 由 dvh 计算、`overscroll-behavior-y: none`、`tap-highlight` 透明、WebKit 输入框规则存在、`storage.persist()` 调用无异常。

## 二·五、没有 Mac 的现实路径：走 PWA，不签原生包

没有 macOS 时的三条路，按成本排序：

| 方案 | 成本 | 结论 |
|---|---|---|
| **Safari「添加到主屏幕」跑 PWA** | 0 元、0 审核 | **推荐**。Web 层已按 iOS 适配（安全区、16px 输入、dvh、持久化提醒、分享导出），装上即用 |
| 云 Mac（MacinCloud / GitHub Actions macOS runner） | 每月数十元 + 排队 | 只有确实要上 App Store 才值得 |
| 借 Mac 打一次包 | 需要 Apple Developer 账号（$99/年）才能装真机 | 长期维护成本高，本项目无必要 |

PWA 路线的**已知代价**（都能接受，但要写清楚）：

- 没有推送、没有后台任务（本项目不需要）
- iOS 会在存储紧张时清理 Web 数据 → 靠「7 天未备份提醒」+ 系统分享面板导出兜底
- 不能上架 App Store；装机靠 Safari 手动添加（`我的` 页已有「添加到主屏幕」提示，可关闭）

`我的` 页顶部那条提示就是为这条路加的：只在 iOS Safari 且非独立窗口时出现，点「知道了」永久关闭。

## 三、待 Mac 上做（清单，没有 Mac 可跳过）

```bash
# 1. 生成 iOS 工程（必须在 macOS + Xcode 15+）
npm i @capacitor/ios
npx cap add ios
npx cap sync ios
npx cap open ios        # 打开 Xcode
```

**两个原生插件已经装好并接进代码**（`@capacitor/share@8.0.3`、`@capacitor/filesystem@8.1.6`）：

- `saveJson()` 在原生壳里先 `Filesystem.writeFile` 到 `Directory.Documents/fayan-backups/`（真兜底），
  再 `Share.share({ url })` 弹系统面板；用户取消分享时沙盒那份仍在，返回 `saved`。
- 顺带修掉一个**安卓上的真 bug**：之前用 `<a download>` 导出，在 Android WebView 里点了什么都不发生
  ——现在实测能弹出系统分享面板并看到 `fayan_backup_*.json`（2.44MB）。
- 安卓的沙盒副本在 `/storage/emulated/0/Android/data/com.hamster.lawmate/files/Documents/fayan-backups/`，
  Android 11+ 对普通文件管理器不可见，所以**导出请走分享面板**。

**AppIcon**：需要 1024×1024 单图 + Xcode 的 `AppIcon` 资产目录。本仓库已有母图：
`public/icons/icon-512.png`（1024 母图可由 `scripts/make-icons.py` 重新生成）。iOS 不做 mask，圆角由系统裁。

## 四、真机（TestFlight）检查清单

| # | 检查项 | 通过标准 |
|---|---|---|
| 1 | 刘海 / 灵动岛 | 顶栏品牌不被遮挡，状态栏区域是纸色而非白条 |
| 2 | Home Indicator | 五格底栏、刷题贴底栏不被压住；弹层底部按钮可点 |
| 3 | 软键盘 | 法典搜索、JSON 粘贴、题目输入框聚焦时页面**不放大**；收起后底栏回位 |
| 4 | 3D 翻卡 | 复习卡片翻面不出现文字穿透/闪烁；快速连点不残影 |
| 5 | 深色模式 | 跟随系统切换后，状态栏图标与底色对比清楚 |
| 6 | 离线 | 飞行模式下可刷题、可查 2925 条法条 |
| 7 | 持久化 | 杀掉 App 重进，题库与错题仍在；清一次 Safari 数据后仍能靠备份恢复 |
| 8 | 导出 | 「立即备份」能弹系统面板并成功存进「文件」App；取消分享不误报已备份 |
| 9 | 导入 | 「文件」App 里选 JSON 可选中（不变灰），导入后题量与来源正确 |
| 10 | 图标 | 桌面图标为绛红印章，无白边；深色壁纸下辨识度够 |

## 五、已知风险（不在本次范围）

- iOS 上 `navigator.storage.persist()` 经常直接返回 `false`（系统策略），所以**备份提醒才是主防线**，别指望 persist。
- 若将来仍要做「沙盒自动备份」，需要 `@capacitor/filesystem` + 启动时比对新旧快照，属于新功能，不是适配。
- Web Share API 在 WKWebView 内取决于容器版本，真机不通过就上 `@capacitor/share`。
