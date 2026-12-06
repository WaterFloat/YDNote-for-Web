#!/bin/bash
# 开发环境 pnpm wrapper。
# 本机环境特殊：pnpm 未全局安装，且 npm/cargo registry 默认指向受沙箱保护的目录。
# 该脚本用 npx 拉起固定版本 pnpm，并注入隔离的缓存/store 路径。
export NPM_CONFIG_CACHE=/tmp/ynote-npm-cache
export npm_config_store_dir=/tmp/ynote-pnpm-store
exec npx --yes pnpm@10.12.3 "$@"
