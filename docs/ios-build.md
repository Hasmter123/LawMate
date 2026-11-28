# 法研（LawMate）iOS 适配与打包说明

本项目使用 **Capacitor 8（Swift Package Manager）** 构建原生壳，已内置完整 `ios/` Xcode 工程，并同步集成以下原生能力与适配：

- **应用显示名与语言**：主屏幕显示 `法研`，系统原生弹窗（分享面板、文件选择器）默认简体中文（`zh_CN`）。
- **状态栏与安全区**：`capacitor.config.ts` 中固定 `ios.contentInset = 'never'`，避免与 CSS `env(safe-area-inset-*)` 叠加双倍留白；`@capacitor/status-bar` 随日间/夜间主题自动切换状态栏文字明暗。
- **备份与「文件」App 互通**：`Info.plist` 已开启 `UIFileSharingEnabled` 与 `LSSupportsOpeningDocumentsInPlace`，在原生壳里导出备份时会落盘至 `我的 iPhone → 法研 → fayan-backups/`，并自动调起 iOS 系统分享面板。
- **原生壳行为修正**：原生 iOS 运行时自动隐藏 Safari「添加到主屏幕」提示条，关闭长按链接预览（`allowsLinkPreview: false`），并停用 Service Worker 防止升级后命中旧缓存。

---

## 方式一：Windows 无 Mac 打包安装（推荐）

由于 Apple 限制，编译 `.ipa` 必须在 macOS + Xcode 环境下执行。没有 Mac 时可直接借助仓库内置的 GitHub Actions 工作流自动编译：

1. 将本仓库推送到 GitHub（私有或公开仓库均可）。
2. 在 GitHub 仓库页面打开 **Actions → Build iOS IPA → Run workflow**。
3. 等待约 3–5 分钟构建完成后，在 Artifacts 下载 `fayan-ios-ipa`（内含 `fayan_0.1.0_unsigned_YYYY-MM-DD.ipa`）。
4. 在 Windows 上使用以下任一工具将其自签名安装到 iPhone（无需付费开发者账号，普通 Apple ID 即可，免费签名每 7 天续签一次；若使用 SideStore 可在手机端自动续签）：
   - **Sideloadly**（最简单，拖入 `.ipa` → 输入 Apple ID → 点 Start）
   - **AltStore / SideStore**（支持 Wi-Fi 自动续签）
   - **TrollStore**（若设备系统版本支持，可永久免签安装）

## 方式二：macOS 本地 Xcode 打包 / 真机调试

在装有 Xcode（建议 16+）与 Node.js 22 的 Mac 上：

```bash
npm ci
# 直接打开 Xcode（选好 Signing Team 后即可连接 iPhone 运行或 Archive 导出）
bash scripts/build-ios.sh --open

# 或命令行一键构建未签名 .ipa（输出至 ios/build/）
bash scripts/build-ios.sh
```

> 说明：Capacitor 8 默认使用 Swift Package Manager（`ios/App/CapApp-SPM/Package.swift`），**无需安装 CocoaPods / 运行 `pod install`**。

## 方式三：零打包直接用（iOS Safari PWA）

若暂时不想侧载 `.ipa`，可直接把 `dist/` 部署到任意 HTTPS 站点（或局域网 `npm run serve:phone`），在 iPhone 的 **Safari** 打开后点「**分享 → 添加到主屏幕**」，同样具备独立全屏窗口与离线运行能力（注意定期在「我的 → 备份」导出 JSON，防止系统空间紧张时清理 Safari 存储）。
