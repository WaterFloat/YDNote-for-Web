#!/usr/bin/env bash
# 运行 deveco（鸿蒙编程 Agent，基于 OpenCode）。
#
# 本会话沙箱为 workspace-write，拦截 deveco 对 ~/.local/share/deveco（日志）与
# ~/.local/state/deveco（锁）的写入。这里把 XDG 数据/状态目录重定向到可写位置，
# 使 deveco 能正常启动。
#
# 模型：登录华为账号后，内置免费模型（GLM-5.1）自动可用，无需配置第三方 Provider。
#   首次使用需一次性登录（交互式，需在真实终端执行）：
#     scripts/deveco.sh auth login
#
# 用法：
#   scripts/deveco.sh auth login              # 一次性华为账号登录
#   scripts/deveco.sh models                  # 列出可用模型
#   scripts/deveco.sh run "<prompt>"         # 以内置模型运行一次
#   scripts/deveco.sh "<project-dir>"        # 进入 TUI（交互）
set -euo pipefail

export XDG_DATA_HOME="${XDG_DATA_HOME:-/tmp/deveco-data}"
export XDG_STATE_HOME="${XDG_STATE_HOME:-/tmp/deveco-state}"
export DEVECO_HOME="${DEVECO_HOME:-/Applications/DevEco-Studio.app}"
mkdir -p "$XDG_DATA_HOME" "$XDG_STATE_HOME"

exec deveco "$@"
