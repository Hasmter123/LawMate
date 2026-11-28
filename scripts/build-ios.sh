#!/usr/bin/env bash
# 构建 iOS 包（需在 macOS + Xcode 环境下运行）：
#   web 产物 → 同步进 iOS 工程 → xcodebuild 构建未签名 IPA（供 Sideloadly / AltStore / TrollStore 侧载，或导入 Xcode 签名）。
#
# 用法：
#   bash scripts/build-ios.sh            # 默认构建 Release 未签名 .ipa
#   bash scripts/build-ios.sh --open     # 同步后直接打开 Xcode 进行真机调试 / 签名打包
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
VERSION="$(node -p "require('$ROOT/package.json').version")"
DATE="$(date +%Y-%m-%d)"
OUT_DIR="$ROOT/ios/build"
IPA_NAME="法研_fayan_${VERSION}_unsigned_${DATE}.ipa"

echo "[1/3] 构建 web 产物"
cd "$ROOT" && npm run build

echo "[2/3] 同步进 iOS 工程"
npx cap sync ios

if [[ "${1:-}" == "--open" ]]; then
  echo "[3/3] 打开 Xcode 工程"
  npx cap open ios
  exit 0
fi

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "错误：编译 .ipa 需要 macOS + Xcode；当前系统为 $(uname -s)。" >&2
  echo "提示：Windows 用户可推送到 GitHub 后运行 Actions「Build iOS IPA」自动产出 .ipa，详见 docs/ios-build.md。" >&2
  exit 1
fi

echo "[3/3] xcodebuild 构建未签名 IPA"
rm -rf "$OUT_DIR"
mkdir -p "$OUT_DIR/Payload"

xcodebuild \
  -project "$ROOT/ios/App/App.xcodeproj" \
  -scheme App \
  -configuration Release \
  -sdk iphoneos \
  -derivedDataPath "$OUT_DIR/DerivedData" \
  MARKETING_VERSION="$VERSION" \
  CODE_SIGNING_ALLOWED=NO \
  CODE_SIGNING_REQUIRED=NO \
  CODE_SIGN_IDENTITY="" \
  build

APP_PATH="$OUT_DIR/DerivedData/Build/Products/Release-iphoneos/App.app"
if [[ ! -d "$APP_PATH" ]]; then
  echo "构建失败：找不到 $APP_PATH" >&2
  exit 1
fi

cp -R "$APP_PATH" "$OUT_DIR/Payload/"
(cd "$OUT_DIR" && zip -qr "$IPA_NAME" Payload)

IPA_PATH="$OUT_DIR/$IPA_NAME"
SIZE="$(du -h "$IPA_PATH" | cut -f1)"
echo "IPA: $IPA_PATH ($SIZE)"
