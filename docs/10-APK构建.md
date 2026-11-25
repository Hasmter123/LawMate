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

## 状态栏与安全区（真机上量出来的，别照抄教程）

Android 15+ / targetSdk 35+ 起系统**强制 edge-to-edge**，`@capacitor/status-bar` 的
`setOverlaysWebView({ overlay: false })` **已经不起作用**——装上后页头照样被时钟压住。

可行的做法是让页面自己让出安全区：

```css
body { padding-top: env(safe-area-inset-top); }
```

真机实测（REDMI，1440×3200，DPR 3.75）：`env(safe-area-inset-top)` = **42px**、
`env(safe-area-inset-bottom)` = **20px**，`window.innerHeight` = 屏幕高度（完全叠满）。

配套的三条：

- 手机顶栏高度取 **44px**（对齐系统导航条），底色用**不透明**的 `bg-surface`；
  原来用 `bg-surface/90 + backdrop-blur`，滚动时状态栏下方会透出一条色差带。
- 状态栏图标明暗用 `StatusBar.setStyle()`：`Style.Light` = 浅底深图标，`Style.Dark` = 深底浅图标，
  跟随 `prefers-color-scheme` 并在变化时重设，否则深色主题下图标糊在底色里。
- 底部导航已经有 `pb-[env(safe-area-inset-bottom)]`，不用另加。

## 千万别在原生壳里注册 Service Worker

PWA 的 SW 会把**上一版资源**留在缓存里。改了顶栏高度、装了新包，打开还是旧界面——
这次实打实踩了：新包 `header` 应该是 44px，真机上量出来仍是 64.8px，连改三版都"没生效"。

`src/components/UpdatePrompt.tsx` 里的 `UpdatePrompt` 现在是分叉的：
浏览器里走 `PwaUpdatePrompt`（注册 + 更新提示条），原生壳里走 `NativeShellCleanup`
（不注册，并注销历史遗留的 SW、清掉 Cache Storage）。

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
