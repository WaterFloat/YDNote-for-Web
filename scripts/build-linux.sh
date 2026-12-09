#!/usr/bin/env bash
# 本地 Linux 打包脚本（Tauri 2 / WebKitGTK）。
#
# 用法（在 Linux 发行版上运行，或在与目标同架构的容器里运行）：
#   scripts/build-linux.sh                                        # 默认 x64 + deb,appimage
#   scripts/build-linux.sh -Arch arm64                            # arm64 + deb,appimage
#   scripts/build-linux.sh -Bundles appimage                       # 只出 AppImage
#   scripts/build-linux.sh -Bundles deb,appimage -Target aarch64-unknown-linux-gnu
#   scripts/build-linux.sh --skip-install                         # 跳过 pnpm install
#
# 产物：
#   deb     src-tauri/target/<triple>/release/bundle/deb/YDNote-for-Web_1.0.0_<arch>.deb
#   AppImage src-tauri/target/<triple>/release/bundle/appimage/YDNote-for-Web_1.0.0_<arch>_*.AppImage
#   （本项目不产出 rpm。）
#
# 前置（Debian/Ubuntu）：
#   sudo apt-get install -y --no-install-recommends build-essential curl wget file \
#     libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev librsvg2.0-common \
#     libssl-dev appstream pkg-config
# 前置（Fedora/RHEL）：
#   sudo dnf install -y gcc-c++ pkg-config wget file cmake \
#     webkit2gtk4.1-devel gtk3-devel libappindicator-gtk3-devel librsvg2-devel \
#     openssl-devel appstream-glib
# 详细说明见 docs/linux-porting.md §四.1。
#
# 非本机架构（例如在 x64 上出 arm64）需要交叉工具链：本脚本不会自动安装，
# 可直接用 `zig`（cargo zigbuild）或在与目标同架构的机器/容器里运行本脚本。

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BUNDLES="deb,appimage"   # 与 CI 一致：deb（deb 系）+ AppImage（跨发行版通用）
ARCH=""
TARGET=""
SKIP_INSTALL=0

usage() {
  cat <<'EOF'
本地 Linux 打包脚本（Tauri 2 / WebKitGTK）。

用法：
  scripts/build-linux.sh                                     # 默认 x64 + deb,appimage
  scripts/build-linux.sh -Arch arm64                          # arm64 + deb,appimage
  scripts/build-linux.sh -Bundles appimage                        # 只出 AppImage
  scripts/build-linux.sh -Bundles deb,appimage -Target aarch64-unknown-linux-gnu
  scripts/build-linux.sh --skip-install                       # 跳过 pnpm install

参数：
  -Arch x64|arm64        架构预设（x86_64 / aarch64）
  -Bundles <list>        打包器，逗号分隔：deb,appimage（默认 deb,appimage）
  -Target <triple>       Rust 编译目标（留空则按 -Arch 推导或当前主机；与 -Arch 同时给出时须一致，否则报错）
  --skip-install         跳过 pnpm install
EOF
  exit 2
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    -Arch=*)    ARCH="${1#*=}" ;;
    -Bundles=*) BUNDLES="${1#*=}" ;;
    -Target=*)  TARGET="${1#*=}" ;;
    --skip-install) SKIP_INSTALL=1 ;;
    -h|--help) usage ;;
    *) echo "未知参数: $1" >&2; usage ;;
  esac
done

# ---------- 工具检查 ----------
for c in node pnpm cargo rustc; do
  command -v "$c" >/dev/null 2>&1 || { echo "缺少命令 '$c'。请先安装 Node 20.19+/22.12+、pnpm 10、Rust stable。" >&2; exit 1; }
done

# ---------- 系统依赖检查（pkg-config 可判定时给出明确提示） ----------
check_system_deps() {
  command -v pkg-config >/dev/null 2>&1 || return 0
  local missing=()
  pkg-config --exists webkit2gtk-4.1 || missing+=(webkit2gtk-4.1)
  pkg-config --exists gtk+-3.0 || missing+=(gtk+-3.0)
  pkg-config --exists librsvg-2.0 || missing+=(librsvg-2.0)
  if [[ ${#missing[@]} -gt 0 ]]; then
    echo "缺少系统依赖: ${missing[*]}" >&2
    echo "Debian/Ubuntu: sudo apt-get install -y libwebkit2gtk-4.1-dev libgtk-3-dev librsvg2.0-common libayatana-appindicator3-dev" >&2
    echo "Fedora:        sudo dnf install -y webkit2gtk4.1-devel gtk3-devel librsvg2-devel libappindicator-gtk3-devel" >&2
    echo "注意：需要 WebKitGTK 4.1（libsoup3 版）；Debian 12 / Ubuntu 22.04 默认只有 4.0，无法构建/运行本项目的 Linux 产物。" >&2
    exit 1
  fi
}
check_system_deps

# ---------- 架构 → Rust 目标 ----------
case "$ARCH" in
  x64)   TARGET="${TARGET:-x86_64-unknown-linux-gnu}" ;;
  arm64) TARGET="${TARGET:-aarch64-unknown-linux-gnu}" ;;
  "")    TARGET="${TARGET:-$(rustc -vV | sed -n 's/^host: //p')}" ;;
esac
# 允许 -Arch 与 -Target 同时给出时，-Arch 作为人类可读校验（不一致则报错）
case "$ARCH" in
  x64)   [[ "$TARGET" == *aarch64* ]] && { echo "-Arch x64 与 -Target $TARGET 不一致" >&2; exit 2; } ;;
  arm64) [[ "$TARGET" != *aarch64* ]] && { echo "-Arch arm64 与 -Target $TARGET 不一致" >&2; exit 2; } ;;
esac

echo "==> YDNote for Web - Linux 打包（bundles=$BUNDLES target=$TARGET）"

if [[ "$SKIP_INSTALL" -ne 1 ]]; then
  echo "==> pnpm install"
  (cd "$ROOT" && pnpm install)
fi

echo "==> 渲染层构建（beforeBuildCommand 自动执行）+ Rust 编译 + 打包"
(cd "$ROOT" && pnpm exec tauri build --bundles "$BUNDLES" --target "$TARGET")

out="$ROOT/src-tauri/target/$TARGET/release/bundle"
echo
echo "==> 产物目录：$out"
if [[ -d "$out" ]]; then
  find "$out" -type f \( -name '*.deb' -o -name '*.AppImage' \) -printf '    %p\n' | sort
else
  echo "    （未找到产物，请检查上方日志。）" >&2
fi