#!/usr/bin/env bash
# YDNote for Web — Linux「混合架构」包构建入口。
#
# 思路（详见 docs/linux-porting.md §5.1，参考 SwordLegend 的 fat 包做法）：
#   一个 deb / 一个 AppImage 内嵌 x86_64 + aarch64 两套原生可执行文件，
#   入口是架构无关的 shell 启动器，运行时按 uname -m 选择对应架构执行。
#   Linux 没有 Universal 二进制（ELF 单架构），这是「一个包跑多架构」的唯一做法。
#   混合 AppImage = [shell 脚本头部] + [tar.gz 数据段]：头部由系统原生 /bin/sh 解析
#   → 任意架构都能跑；数据段内含 bin/ydnote.x86_64 / bin/ydnote.aarch64（+ icon.png），
#   运行时按 uname -m 提取对应二进制到缓存并执行，首次运行顺带安装 .desktop 桌面菜单项。
#   （标准 AppImage runtime 是单架构 ELF，无法跨架构；且 shell 无法从压缩归档里直接
#   exec 子二进制，故「物化到缓存」这一步不可避免，优化点是只物化一次。）
#
# 用法（在 Linux 上，或在与目标同架构的机器/容器里）：
#   scripts/build-linux-multi.sh --build                 # 先构建 x64 + arm64，再组装
#   scripts/build-linux-multi.sh                         # 假设已构建，仅组装
#   scripts/build-linux-multi.sh --arch-root src-tauri/target
#   scripts/build-linux-multi.sh --out bundle/multi
#
# 产物（输出到 $ROOT/src-tauri/target/release/bundle/multi/ 或 --out）：
#   ydnote-for-web-multi_<version>_all.deb        # Architecture: all（内含双架构二进制）
#   YDNote-for-Web_<version>_multi.AppImage       # shell 壳 + 内嵌各架构原始二进制
#
# 输入（来自 Tauri 构建产物）：
#   target/<triple>/release/ydnote-for-web                    # 原始二进制（混合 AppImage 用，必需）
#   target/<triple>/release/bundle/deb/*_<amd64|arm64>.deb     # 按架构 deb（混合 deb 用，可省略）
#
# 前置：python3（组装器用标准库，无需 squashfs-tools）；
#       （--build 时）本机能编译 x86_64 + aarch64 的交叉工具链，
#       或直接用 scripts/build-linux.sh -Arch x64 / -Arch arm64 分两次构建。

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ASSEMBLE="$ROOT/scripts/assemble-linux-multi.py"
ARCH_ROOT="$ROOT/src-tauri/target"
OUT=""
DO_BUILD=0

usage() {
  cat <<'EOF'
YDNote for Web — Linux 混合架构包构建入口。

用法：
  scripts/build-linux-multi.sh --build            # 先构建 x64 + arm64，再组装
  scripts/build-linux-multi.sh                    # 假设已构建，仅组装
  scripts/build-linux-multi.sh --arch-root src-tauri/target
  scripts/build-linux-multi.sh --out bundle/multi

参数：
  --build             先运行 scripts/build-linux.sh -Arch x64 与 -Arch arm64
  --arch-root <dir>   Tauri target 根目录（默认 src-tauri/target）
  --out <dir>         输出目录（默认 <arch-root>/release/bundle/multi）
EOF
  exit 2
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --build) DO_BUILD=1 ;;
    --arch-root=*) ARCH_ROOT="${1#*=}" ;;
    --arch-root) ARCH_ROOT="$2"; shift ;;
    --out=*) OUT="${1#*=}" ;;
    --out) OUT="$2"; shift ;;
    -h|--help) usage ;;
    *) echo "未知参数: $1" >&2; usage ;;
  esac
done

command -v python3 >/dev/null 2>&1 || { echo "缺少 python3（组装器需要）。" >&2; exit 1; }
[ -f "$ASSEMBLE" ] || { echo "找不到组装器: $ASSEMBLE" >&2; exit 1; }

# 找 <arch-root>/<triple>/release 下的产物
find_artifact() { # $1=triple  $2=subdir  $3=glob
  local base="$ARCH_ROOT/$1/release/bundle/$2"
  if [ -d "$base" ]; then
    ls "$base"/$3 2>/dev/null | head -1
  fi
}

if [ "$DO_BUILD" = "1" ]; then
  echo "==> 构建 x86_64"
  "$ROOT/scripts/build-linux.sh" -Arch x64
  echo "==> 构建 aarch64"
  "$ROOT/scripts/build-linux.sh" -Arch arm64
fi

# 原始二进制（混合 AppImage 用）
X64_BIN="$ARCH_ROOT/x86_64-unknown-linux-gnu/release/ydnote-for-web"
ARM_BIN="$ARCH_ROOT/aarch64-unknown-linux-gnu/release/ydnote-for-web"
# 按架构 deb（混合 deb 用；缺则跳过混合 deb，只出混合 AppImage）
X64_DEB=$(find_artifact x86_64-unknown-linux-gnu deb '*_amd64.deb')
ARM_DEB=$(find_artifact aarch64-unknown-linux-gnu deb '*_arm64.deb')
ICON="$ROOT/src-tauri/icons/icon.png"

for v in "$X64_BIN" "$ARM_BIN"; do
  [ -f "$v" ] || { echo "缺少产物: $v（请先构建，或检查 --arch-root）" >&2; exit 1; }
done
echo "==> 输入产物"
echo "  x64 bin   : $X64_BIN"
echo "  arm64 bin : $ARM_BIN"
echo "  x64 deb   : ${X64_DEB:-（缺，跳过混合 deb）}"
echo "  arm64 deb : ${ARM_DEB:-（缺，跳过混合 deb）}"

[ -n "$OUT" ] || OUT="$ARCH_ROOT/release/bundle/multi"

echo "==> 组装混合包"
python3 "$ASSEMBLE" \
  --x64-bin "$X64_BIN" --arm64-bin "$ARM_BIN" \
  ${X64_DEB:+--x64-deb "$X64_DEB"} ${ARM_DEB:+--arm64-deb "$ARM_DEB"} \
  --icon "$ICON" \
  -o "$OUT"

echo
echo "==> 产物目录：$OUT"
find "$OUT" -type f \( -name '*.deb' -o -name '*.AppImage' \) -printf '    %p\n' | sort