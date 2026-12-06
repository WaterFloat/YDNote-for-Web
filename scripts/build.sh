#!/bin/bash
# 本地打包脚本：生成 macOS .app / .dmg。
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
exec node_modules/.bin/tauri build "$@"
