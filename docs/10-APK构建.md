# APK 构建（Capacitor 8 · Android）

日期：2026-11-25
定位：本地优先，不需要服务器、不需要域名；把 `dist/` 打进 WebView，装上即可离线用全部题库与法条库。

## 为什么是 Capacitor，不是 TWA / Bubblewrap

TWA 与 Bubblewrap 都要求站点常年有 HTTPS 域名（本项目在手机上正是缺这个：Tailscale 没修好），
而 Capacitor 把 web 产物直接打进 APK，**零域名依赖**，与「数据只存在这台设备」的定位一致。

## 一次性环境（不进仓库）

| 依赖 | 版本 | 位置 |
|---|---|---|
| JDK | **21**（Capacitor 8 的 Java 源级别是 21，JDK 17 会报「无效的源发行版:21」） | `%LOCALAPPDATA%\Temp\android-tools\jdk21` |
| Android SDK | platform-tools / platforms;android-36 / build-tools;36.0.0 | `%LOCALAPPDATA%\Temp\android-tools\sdk` |

```bash
# 装 SDK 组件
yes | "$SDK/cmdline-tools/latest/bin/sdkmanager.bat" --sdk_root="$SDK" \
  "platform-tools" "platforms;android-36" "build-tools;36.0.0"
```

## 构建

```bash
bash scripts/build-apk.sh
# 产物：android/app/build/outputs/apk/debug/app-debug.apk
```

脚本做三步：`npm run build` → `npx cap sync android` → `./gradlew assembleDebug`。

## 两个必踩的坑（都在这台机器上撞过）

1. **项目路径不能含中文。** Android Gradle Plugin 见到 `H:\办公\LawMate` 直接拒绝构建。
   两个解法：把项目搬到纯 ASCII 路径，或在 `android/gradle.properties` 里加
   `android.overridePathCheck=true`（本项目用后者，已知在个别任务上仍可能出问题）。
2. **JDK 必须是 21。** Capacitor 8 的 `compileOptions` 用 `VERSION_21`；JDK 17 会在
   `:capacitor-android:compileDebugJavaWithJavac` 报「无效的源发行版:21」（控制台中文还是乱码，容易误判）。

## 首次构建的额外下载

- Gradle 发行包 `gradle-8.14.3-all.zip`（约 200MB，来自 services.gradle.org）
- AGP 与依赖（dl.google.com / repo1.maven.org）
- 构建过程会顺手装 `build-tools;35.0.0`（Capacitor 的 AGP 需要）

## 状态栏

Android 默认 edge-to-edge，WebView 会铺到状态栏底下，页头被压住（真机上第一版就是这样）。
`@capacitor/status-bar` 的 `setOverlaysWebView({ overlay: false })` 在 `src/main.tsx` 的
`setupNativeShell()` 里调用，且只在原生壳里执行（`Capacitor.isNativePlatform()`）。

## 安装

手机开「开发者选项 → USB 调试」，数据线连上后：

```bash
adb devices              # 应看到设备已授权
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

REDMI 等国产 ROM 还要在「安装未知应用」里放行一次；debug 包用 debug 签名，能直接装。

## 发布版（未做）

- `./gradlew assembleRelease` 需要签名密钥（keystore），密钥不能进仓库
- `applicationId` 目前是 `com.hamster.lawmate`，上架前要确认没占用
- 图标仍用 Capacitor 默认图，`public/icons/` 里那套 PWA 图标还没映射到 `res/mipmap-*`
