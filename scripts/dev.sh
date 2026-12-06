#!/bin/bash
# 本地开发启动脚本（PoC 阶段）。
# 固化本机所需的隔离环境：pnpm wrapper、隔离 Cargo home。
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

# 准备隔离的 CARGO_HOME（直接链接真实 toolchain，避免受保护目录写入）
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
exec node_modules/.bin/tauri dev "$@"
