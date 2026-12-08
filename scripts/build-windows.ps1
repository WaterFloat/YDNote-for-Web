# 本地 Windows 打包脚本（PowerShell）。
# 在 Windows 10/11 上运行；每个安装包绑定单一架构，覆盖多架构需分别运行本脚本
# （或直接用 .github/workflows/windows.yml 的 CI 矩阵一次出全）。
#
# 用法（在仓库根目录打开 PowerShell）：
#   powershell -ExecutionPolicy Bypass -File scripts\build-windows.ps1                 # 默认 x64 + NSIS
#   powershell -ExecutionPolicy Bypass -File scripts\build-windows.ps1 -Arch x86
#   powershell -ExecutionPolicy Bypass -File scripts\build-windows.ps1 -Arch arm64
#   powershell -ExecutionPolicy Bypass -File scripts\build-windows.ps1 -Bundles msi    # 改用 MSI
#   powershell -ExecutionPolicy Bypass -File scripts\build-windows.ps1 -Target i686-pc-windows-msvc -Bundles nsis
#
# 产物：
#   NSIS: src-tauri\target\<triple>\release\bundle\nsis\YDNote-for-Web_1.0.0_<arch>-setup.exe
#   MSI : src-tauri\target\<triple>\release\bundle\msi\YDNote-for-Web_1.0.0_<arch>.msi
#
# 前置：Node.js 20.19+/22.12+、pnpm 10（corepack enable）、Rust stable（MSVC 工具链）、
#       WebView2 Runtime（Win11 内置，Win10 多数已装；未装则安装器带 downloadBootstrapper 自动下载）。
#       非本机架构需对应 MSVC 工具（cl.exe/link.exe），可从对应架构的开发者命令提示符运行。

param(
  # 打包器类型：nsis | msi | wix | all。默认 nsis（最常用、无需额外工具链）。
  [string]$Bundles = "nsis",
  # 目标架构预设：x86 | x64 | arm64。留空则按 $Target 或当前主机。
  [ValidateSet("", "x86", "x64", "arm64")]
  [string]$Arch = "",
  # Rust 编译目标：i686-pc-windows-msvc | x86_64-pc-windows-msvc | aarch64-pc-windows-msvc。
  # 留空则按 $Arch 或当前主机默认（x64 MSVC）。
  [string]$Target = "",
  # 是否先运行 pnpm install（首次构建或依赖变更时需要）。默认 true。
  [switch]$SkipInstall
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

function Test-Cmd {
  param([string]$Name)
  if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
    Write-Error "缺少命令 '$Name'。请先安装：Node.js 20.19+ / pnpm 10 / Rust stable（MSVC）。"
  }
}

# Arch → target triple 映射
$ArchTargets = @{
  "x86"   = "i686-pc-windows-msvc"
  "x64"   = "x86_64-pc-windows-msvc"
  "arm64" = "aarch64-pc-windows-msvc"
}
if ($Target -eq "" -and $Arch -ne "") {
  $Target = $ArchTargets[$Arch]
}
if ($Target -eq "") {
  $Target = "x86_64-pc-windows-msvc"  # 主机默认 x64
}

Test-Cmd "node"
Test-Cmd "pnpm"
Test-Cmd "cargo"

Write-Host "==> YDNote for Web - Windows 打包（bundles=$Bundles target=$Target）" -ForegroundColor Cyan

if (-not $SkipInstall) {
  Write-Host "==> pnpm install" -ForegroundColor Cyan
  pnpm install
  if ($LASTEXITCODE -ne 0) { throw "pnpm install 失败（$LASTEXITCODE）。" }
}

Write-Host "==> 渲染层构建（beforeBuildCommand 自动执行）+ Rust 编译 + 打包" -ForegroundColor Cyan
$tauriArgs = @("exec", "tauri", "build", "--bundles", $Bundles, "--target", $Target)
& pnpm @tauriArgs
if ($LASTEXITCODE -ne 0) { throw "tauri build 失败（$LASTEXITCODE）。" }

$out = Join-Path $Root "src-tauri\target\$Target\release\bundle"
Write-Host "`n==> 产物目录：$out" -ForegroundColor Green
if (Test-Path $out) {
  Get-ChildItem $out -Recurse -File | ForEach-Object { Write-Host "    $($_.FullName)" }
} else {
  Write-Host "    （未找到产物，请检查上方日志。）" -ForegroundColor Yellow
}
