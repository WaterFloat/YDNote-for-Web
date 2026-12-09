#!/usr/bin/env bash
# 构建 HarmonyOS HAP（ArkTS + ArkWeb 原生壳）。
#
# 本会话沙箱为 workspace-write，拦截 hvigor 对 ~/.hvigor 缓存的写入，
# 因此把 HOME 重定向到可写目录（hvigor 缓存路径 = $HOME/.hvigor）。
#
# 签名说明：
#   签名材料（.p7b）绑定特定 bundleName。本工程 bundleName 为 com.dudu.ydnote，
#   首次签名构建前需用 DevEco Studio 生成匹配的签名材料（一次性）：
#     File > Project Structure > Signing Configs → 自动生成并写回 build-profile.json5
#   在此之前可用 --unsigned 构建无签名 HAP（可装配、不可直接安装）。
#
# 用法：
#   scripts/build-harmony.sh              # 签名构建（需匹配的签名材料）
#   scripts/build-harmony.sh --unsigned   # 无签名构建
#   scripts/build-harmony.sh clean        # 先清理再构建
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROJ="$ROOT/apps/harmony"
export HOME="${HOME_OVERRIDE:-/tmp/hvigor-home}"
export DEVECO_HOME="${DEVECO_HOME:-/Applications/DevEco-Studio.app}"
export DEVECO_SDK_HOME="${DEVECO_SDK_HOME:-/Applications/DevEco-Studio.app/Contents/sdk}"
export OHOS_HOME="${OHOS_HOME:-/Applications/DevEco-Studio.app/Contents/sdk/default/openharmony}"
export OHOS_NDK_HOME="$OHOS_HOME"
export PATH="/Applications/DevEco-Studio.app/Contents/tools/hvigor/bin:/Applications/DevEco-Studio.app/Contents/tools/ohpm/bin:$PATH"

mkdir -p "$HOME"

UNSIGNED=0
for arg in "$@"; do
  case "$arg" in
    --unsigned) UNSIGNED=1 ;;
  esac
done

BP="$PROJ/build-profile.json5"
BP_BAK="$PROJ/build-profile.json5.signed.bak"

if [[ "$UNSIGNED" == "1" ]]; then
  # 临时移除 product 的 signingConfig 引用，做无签名构建
  if [[ ! -f "$BP_BAK" ]]; then cp "$BP" "$BP_BAK"; fi
  python3 - "$BP" <<'PY'
import sys
p=sys.argv[1]
s=open(p).read()
s=s.replace('        "signingConfig": "default",\n','')
open(p,'w').write(s)
PY
  echo "=== 无签名构建（临时移除 signingConfig）==="
  trap 'cp "$BP_BAK" "$BP" 2>/dev/null || true' EXIT
else
  echo "=== 签名构建（若签名材料与 bundleName 不匹配会失败，见上方签名说明）==="
fi

if [[ "${1:-}" == "clean" || "${2:-}" == "clean" ]]; then
  echo "=== clean ==="
  rm -rf "$PROJ/entry/build" "$PROJ/build" "$PROJ/.hvigor" "$PROJ/entry/.hvigor"
fi

echo "=== ohpm install ==="
( cd "$PROJ" && ohpm install )
( cd "$PROJ/entry" && ohpm install )

echo "=== assembleHap ==="
( cd "$PROJ" && node /Applications/DevEco-Studio.app/Contents/tools/hvigor/bin/hvigorw.js assembleHap --mode module -p product=default --no-daemon )

echo "=== 产物 ==="
find "$PROJ" -name "*.hap" -path "*/outputs/*" -exec ls -la {} \;
