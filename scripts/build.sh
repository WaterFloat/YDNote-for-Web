#!/bin/bash
# 本地打包脚本：生成 macOS .app / .dmg。
# 默认构建 Universal（arm64 + x86_64 同一 .app），Intel / Apple Silicon 通用。
# 复用 dev.sh 的隔离环境（本机受保护目录写入受限）。
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

CH=/tmp/ynote-cargo-home
TC="$HOME/.rustup/toolchains/stable-aarch64-apple-darwin/bin"
mkdir -p "$CH/bin" "$CH/registry"
for b in cargo rustc rustdoc cargo-clippy clippy-driver rustfmt cargo-fmt; do
  [ -e "$TC/$b" ] && ln -sf "$TC/$b" "$CH/bin/$b"
done

export CARGO_HOME="$CH"
export PATH="/tmp/ynote-bin:$CH/bin:$PATH"
export NPM_CONFIG_CACHE=/tmp/ynote-npm-cache
export npm_config_store_dir=/tmp/ynote-pnpm-store

cd "$ROOT"

# 未显式指定 --target / -t 时，默认打 Universal 包。
HAS_TARGET=0
for arg in "$@"; do
  case "$arg" in
    --target|-t|--target=*|-t=*) HAS_TARGET=1 ;;
  esac
done

if [ "$HAS_TARGET" = "0" ]; then
  # Universal 需要两个 target 的 rust-std，缺失则给出明确提示。
  INSTALLED="$(rustup target list --installed 2>/dev/null || true)"
  for t in aarch64-apple-darwin x86_64-apple-darwin; do
    if ! printf '%s\n' "$INSTALLED" | grep -qx "$t"; then
      echo "缺少 Rust target: $t" >&2
      echo "请先执行: rustup target add $t" >&2
      exit 1
    fi
  done
  echo ">>> Universal build (arm64 + x86_64)"
  exec node_modules/.bin/tauri build --target universal-apple-darwin "$@"
fi

exec node_modules/.bin/tauri build "$@"
