#!/usr/bin/env bash
# 构建 debug APK：web 产物 → 同步进 Android 工程 → gradle 打包。
#
# 依赖（本机一次性装好，不进仓库）：
#   JDK 21      H:\tools\android-tools\jdk21（或 %LOCALAPPDATA%\Temp\android-tools\jdk21）
#   Android SDK H:\tools\android-tools\sdk  （platforms;android-36, build-tools;36.0.0）
# 换机器时把这两个路径换成自己的，或 export JAVA_HOME / ANDROID_HOME 后再跑。
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
if [ -d "/h/tools/android-tools" ]; then
  T="/h/tools/android-tools"
else
  T="${LOCALAPPDATA:-$HOME/AppData/Local}/Temp/android-tools"
fi

# Capacitor 8 的 Java 源级别是 21：优先用 jdk21，退回 jdk（17 会报「无效的源发行版:21」）
if [ -x "$T/jdk21/bin/java.exe" ]; then
  DEFAULT_JDK="$T/jdk21"
else
  DEFAULT_JDK="$T/jdk"
fi
export JAVA_HOME="${JAVA_HOME:-$DEFAULT_JDK}"
export ANDROID_HOME="${ANDROID_HOME:-$T/sdk}"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
export PATH="$JAVA_HOME/bin:$PATH"

echo "[1/3] 构建 web 产物"
cd "$ROOT" && npm run build

echo "[2/3] 同步进 Android 工程"
npx cap sync android

echo "[3/3] gradle assembleDebug"
cd "$ROOT/android" && ./gradlew assembleDebug --no-daemon -q

APK="$ROOT/android/app/build/outputs/apk/debug/app-debug.apk"
if [ -f "$APK" ]; then
  SIZE=$(du -h "$APK" | cut -f1)
  echo "APK: $APK ($SIZE)"
else
  echo "构建失败：找不到 $APK" >&2
  exit 1
fi
