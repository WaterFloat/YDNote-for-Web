#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
YDNote for Web — Linux「混合架构」包组装器（一个包跑多架构）。

思路（参考 SwordLegend 的 fat 包实现）：
  Linux 的 ELF 是单架构的，没有 macOS Universal 那样的通用二进制，也没有
  Windows 式的 x86→ARM 模拟层，所以一个原生二进制无法同时跑 x86_64 和 aarch64。
  做法是「架构无关的 shell 外壳 + 内嵌各架构原生二进制 + 运行时按 uname -m 选择」：

  * 混合 deb      ：Architecture: all，/usr/bin/ydnote-for-web 是 shell 启动器，
                    按 uname -m 选 /usr/lib/ydnote-for-web/<triple>/ydnote-for-web 执行。
  * 混合 AppImage ：[shell 脚本头部] + [tar.gz 数据段]。头部由系统原生 /bin/sh 解析
                    → 任意架构都能运行；数据段内含 bin/ydnote.x86_64 / bin/ydnote.aarch64
                    （外加 icon.png）。运行时按 uname -m 选二进制、提取到缓存后执行，
                    首次运行顺带安装 .desktop 桌面菜单项。
                    注意：标准 AppImage 的 runtime 是单架构 ELF，无法跨架构；
                    这个文件**不是** FUSE 型标准 AppImage。

输入：各架构 Tauri 产物（deb 用于混合 deb；release 下的原始二进制用于混合 AppImage）。
输出：
  * ydnote-for-web-multi_<version>_all.deb
  * YDNote-for-Web_<version>_multi.AppImage

用法：
  python3 scripts/assemble-linux-multi.py \\
    --x64-deb  bundle/deb/*_amd64.deb  --arm64-deb bundle/deb/*_arm64.deb \\
    --x64-bin  target/x86_64-unknown-linux-gnu/release/ydnote-for-web \\
    --arm64-bin target/aarch64-unknown-linux-gnu/release/ydnote-for-web \\
    --icon src-tauri/icons/icon.png -o bundle/multi

依赖：Python 3.8+（仅标准库）。可在任意平台运行（macOS 上也能离线组装与自测）。
"""
from __future__ import annotations

import argparse
import gzip
import io
import os
import shutil
import sys
import tarfile
import tempfile

APP_NAME = "YDNote for Web"
APP_ID = "com.dudu.ydnote"
PKG = "ydnote-for-web"
PKG_MULTI = "ydnote-for-web-multi"   # 混合包独立包名，避免与按架构单包冲突
VERSION_FALLBACK = "1.0.0"
BIN_NAME = "ydnote"                   # 混合 AppImage 缓存目录里的可执行文件名
DATA_OFFSET_WIDTH = 20                # DATA_OFFSET 字段定长（10^20 上限，足够）

# 多架构启动器（架构无关 shell）。装到 /usr/bin/ydnote-for-web。
LAUNCHER_DEB = """#!/bin/sh
# YDNote for Web - 多架构启动器（架构无关）。
# 根据当前 CPU 架构选择对应架构的原生二进制执行。
set -eu
BASE=/usr/lib/{pkg}
case "$(uname -m)" in
  x86_64|amd64)    exec "$BASE/x86_64/{pkg}" "$@" ;;
  aarch64|arm64)   exec "$BASE/aarch64/{pkg}" "$@" ;;
  *) echo "{name}: 不支持的架构 $(uname -m)（本包支持 x86_64 / aarch64）" >&2; exit 1 ;;
esac
""".format(pkg=PKG, name=APP_NAME)

# 混合 AppImage 的 shell 外壳（架构无关；标准 AppImage runtime 是单架构 ELF，无法跨架构）。
# 包结构 = [本脚本头部] + [tar.gz 数据段]。头部由 /bin/sh 解析，故任意架构都能跑。
# DATA_OFFSET 为构建期回填的定长数字，指向 tar.gz 数据段起始字节。
APPIMAGE_HEADER = """#!/bin/sh
# __PRODUCT_NAME__ - 多架构 fat 包入口（架构无关的脚本壳）
#
# 原理：包结构 = [本脚本头部] + [tar.gz 数据段]
#   头部是 shell，由系统原生 /bin/sh 解析 → 任意架构都能运行
#   数据段内含 bin/__BIN__.x86_64 / bin/__BIN__.aarch64 / bin/icon.png
#   运行时按 uname -m 选择对应二进制，提取到缓存后执行
#   （标准 AppImage 的 runtime 是单架构 ELF，无法跨架构；本文件非 FUSE 型标准 AppImage）
#
# 首次运行自动安装 .desktop 桌面菜单项（含图标）。
# 用法：
#   ./<包名>                → 启动（首次自动安装桌面菜单项）
#   ./<包名> --install      → 仅安装 / 刷新桌面菜单项
#   ./<包名> --uninstall    → 卸载菜单项 + 清缓存
set -eu

# ---- 构建时回填（定长 __OFFW__ 位数字，勿改格式）----
DATA_OFFSET=__DATA_OFFSET__
# 去掉前导 0：BSD tail（macOS）会把 +0000... 当**八进制**解析，GNU tail（Linux）才是十进制，
# 故统一去零，避免在不同平台/不同 coreutils 上偏移错位。
while [ "${DATA_OFFSET#0}" != "$DATA_OFFSET" ]; do DATA_OFFSET="${DATA_OFFSET#0}"; done
[ -n "$DATA_OFFSET" ] || DATA_OFFSET=1

SELF="$0"
ARCH="$(uname -m)"
case "$ARCH" in
  x86_64|amd64)  BIN_NAME="__BIN__.x86_64" ;;
  aarch64|arm64) BIN_NAME="__BIN__.aarch64" ;;
  *) echo "不支持的架构：$ARCH（本包支持 x86_64 / aarch64）" >&2; exit 1 ;;
esac

CACHE_ROOT="${XDG_CACHE_HOME:-$HOME/.cache}/__APP_ID__"
CACHE_DIR="$CACHE_ROOT/$ARCH"
DESKTOP_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
DESKTOP_FILE="$DESKTOP_DIR/__APP_ID__.desktop"
PRODUCT_NAME="__PRODUCT_NAME__"

# 调试：YDNOTE_MULTI_DRYRUN=1 只打印将要物化的路径（不 exec）。
if [ "${YDNOTE_MULTI_DRYRUN:-0}" = "1" ]; then
  echo "YDNOTE_MULTI_DRYRUN: would extract bin/$BIN_NAME -> $CACHE_DIR/__BIN__"
  exit 0
fi

# 从 tar.gz 数据段取单个文件；已缓存则直接复用（秒开）
extract() {
  if [ ! -s "$2" ]; then
    tail -c +"$DATA_OFFSET" "$SELF" | tar -xz -O "$1" > "$2.tmp" || {
      echo "提取失败：$1（包可能损坏）" >&2
      rm -f "$2.tmp"
      exit 1
    }
    mv "$2.tmp" "$2"
    chmod +x "$2" 2>/dev/null || true
  fi
}

# 安装 .desktop 到用户应用菜单（Exec / Path / Icon 均指向缓存绝对路径）
install_desktop() {
  mkdir -p "$DESKTOP_DIR"
  cat > "$DESKTOP_FILE" <<DESKTOP_EOF
[Desktop Entry]
Type=Application
Name=$PRODUCT_NAME
Comment=$PRODUCT_NAME
Exec=$CACHE_DIR/__BIN__
Path=$CACHE_DIR
Icon=$CACHE_DIR/icon.png
Terminal=false
Categories=Network;
DESKTOP_EOF
  if command -v update-desktop-database >/dev/null 2>&1; then
    update-desktop-database "$DESKTOP_DIR" 2>/dev/null || true
  fi
}

uninstall() {
  rm -f "$DESKTOP_FILE" 2>/dev/null || true
  if command -v update-desktop-database >/dev/null 2>&1; then
    update-desktop-database "$DESKTOP_DIR" 2>/dev/null || true
  fi
  rm -rf "$CACHE_ROOT"
  echo "已卸载桌面菜单项并清除缓存：$DESKTOP_FILE / $CACHE_ROOT"
  exit 0
}

# 解析参数
case "${1:-}" in
  --uninstall)
    uninstall
    ;;
  --install)
    mkdir -p "$CACHE_DIR"
    extract "bin/$BIN_NAME" "$CACHE_DIR/__BIN__"
    extract "bin/icon.png"   "$CACHE_DIR/icon.png"
    install_desktop
    echo "已安装桌面菜单项：$DESKTOP_FILE"
    exit 0
    ;;
esac

# 正常启动：物化选中架构的二进制到缓存，首次运行安装桌面菜单项
mkdir -p "$CACHE_DIR"
extract "bin/$BIN_NAME" "$CACHE_DIR/__BIN__"
extract "bin/icon.png"   "$CACHE_DIR/icon.png"
if [ ! -f "$DESKTOP_FILE" ]; then
  install_desktop
fi
cd "$CACHE_DIR"
exec ./__BIN__ "$@"
"""


# ---------- ar (.deb) 读写（纯标准库，手写 ar 头） ----------

def _ar_write_member(out: io.BufferedIOBase, name: str, data: bytes) -> None:
    """写一个 ar 成员（BSD/GNU 兼容：用 / 结尾做名对齐）。首次调用先写归档魔数。"""
    if out.tell() == 0:
        out.write(b"!<arch>\n")
    if len(name) > 15:
        name = name.ljust(15) + "/"
    else:
        name = name.ljust(16)
    header = "%-16s%-12s%-6s%-6s%-8s%-10s`\n" % (
        name, "0", "0", "0", "100644", str(len(data)),
    )
    out.write(header.encode("ascii"))
    out.write(data)
    if len(data) % 2:  # ar 成员按 2 字节对齐
        out.write(b"\n")


def _ar_read(path: str) -> list[tuple[str, bytes]]:
    """读 ar 归档，返回 [(成员名, 字节)]。支持 .deb（debian-binary/control.tar.*/data.tar.*）。"""
    members: list[tuple[str, bytes]] = []
    with open(path, "rb") as f:
        if f.read(8) != b"!<arch>\n":
            raise ValueError(f"{path}: 不是 ar 归档（!<arch> 缺失）")
        while True:
            hdr = f.read(60)
            if len(hdr) < 60:
                break
            name = hdr[0:16].decode("ascii", "replace").rstrip(" /").rstrip("/")
            size = int(hdr[48:58].decode("ascii").strip() or "0")
            data = f.read(size)
            if len(data) < size:
                raise ValueError(f"{path}: ar 成员 {name} 截断")
            if size % 2:
                f.read(1)
            members.append((name, data))
    return members


def _read_control_tar(path: str) -> tuple[dict[str, str], list[tuple[str, bytes]]]:
    """读 .deb 的 control.tar：返回 (control 字段 dict, 其它成员 [(名, 字节)])。

    其它成员（postinst / prerm / postrm 等）需要随包保留，否则 dpkg 不会刷新
    桌面数据库 / 图标缓存（Tauri 的 postinst 里做这些）。
    """
    for name, data in _ar_read(path):
        if name.startswith("control.tar"):
            tf = tarfile.open(fileobj=io.BytesIO(data))
            fields: dict[str, str] = {}
            others: list[tuple[str, bytes]] = []
            for m in tf.getmembers():
                f = tf.extractfile(m)
                if m.name == "control" and f:
                    text = f.read().decode("utf-8", "replace")
                    for line in text.splitlines():
                        if not line.strip() or line[0] in " \t":
                            continue
                        if ":" in line:
                            k, _, v = line.partition(":")
                            fields[k.strip()] = v.strip()
                elif f:
                    others.append((m.name, f.read()))
            return fields, others
    raise ValueError(f"{path}: 未找到 control.tar.*")


def _data_members(path: str, skip_prefixes: tuple[str, ...] = ()) -> list:
    """解包 .deb 的 data.tar.* 到临时目录，返回 [(TarInfo, 源文件路径)]。"""
    tmp = tempfile.mkdtemp(prefix="ynote-deb-")
    for name, data in _ar_read(path):
        if name.startswith("data.tar"):
            tf = tarfile.open(fileobj=io.BytesIO(data))
            out = []
            for ti in tf.getmembers():
                p = ti.name.lstrip("./")
                if any(p == s or p.startswith(s + "/") for s in skip_prefixes):
                    continue
                src = os.path.join(tmp, p)
                os.makedirs(os.path.dirname(src), exist_ok=True)
                if ti.isdir():
                    os.makedirs(src, exist_ok=True)
                elif ti.issym() or ti.islnk():
                    pass  # 符号 / 硬链接直接由后续 tarfile 重打包时保留
                elif ti.isfile():
                    f = tf.extractfile(ti)
                    with open(src, "wb") as w:
                        shutil.copyfileobj(f, w)
                out.append((ti, src))
            return out
    raise ValueError(f"{path}: 未找到 data.tar.*")


def _write_data_tar(entries, fout: io.BufferedIOBase, comp: str) -> None:
    """entries: [(TarInfo, 源文件路径或 None, 内容 bytes|None)]"""
    mode = {"gz": "w:gz", "xz": "w:xz"}[comp]
    tf = tarfile.open(fileobj=fout, mode=mode)
    for ti, src, content in entries:
        if content is not None:
            info = tarfile.TarInfo(ti.name)
            info.size = len(content)
            info.mode = ti.mode or 0o755
            info.mtime = 0
            info.type = ti.type or tarfile.REGTYPE
            tf.addfile(info, io.BytesIO(content))
        elif src is not None and ti.isfile() and os.path.exists(src):
            with open(src, "rb") as f:
                tf.addfile(ti, f)
        else:
            tf.addfile(ti)
    tf.close()


def _ti(path: str, mode: int) -> tarfile.TarInfo:
    ti = tarfile.TarInfo(path)
    ti.mode = mode
    ti.mtime = 0
    ti.type = tarfile.REGTYPE
    return ti


def _tar_bytes(files: list[tuple[str, bytes, int]]) -> bytes:
    buf = io.BytesIO()
    tf = tarfile.open(fileobj=buf, mode="w:gz")
    for name, content, mode in files:
        info = tarfile.TarInfo(name)
        info.size = len(content)
        info.mode = mode
        info.mtime = 0
        tf.addfile(info, io.BytesIO(content))
    tf.close()
    return buf.getvalue()


def _extract_main_bin(deb_path: str) -> bytes:
    """从 .deb 的 data.tar 里取 /usr/bin/ydnote-for-web。"""
    for name, data in _ar_read(deb_path):
        if name.startswith("data.tar"):
            tf = tarfile.open(fileobj=io.BytesIO(data))
            for m in tf.getmembers():
                if m.name.lstrip("./") == f"usr/bin/{PKG}" and m.isfile():
                    f = tf.extractfile(m)
                    return f.read()
    raise ValueError(f"{deb_path}: 未找到 usr/bin/{PKG}")


def _installed_size(entries) -> int:
    total = 0
    for ti, src, content in entries:
        if content is not None:
            total += len(content)
        elif src and os.path.exists(src) and os.path.isfile(src):
            total += os.path.getsize(src)
    return (total + 1023) // 1024


def build_deb(out_path: str, x64_deb: str, arm64_deb: str, comp: str = "xz") -> None:
    """把 x64 / arm64 两个 .deb 合并为 Architecture: all 的多架构 .deb。"""
    ctl, ctl_others = _read_control_tar(x64_deb)
    version = ctl.get("Version", VERSION_FALLBACK)
    depends = ctl.get("Depends", "")
    homepage = ctl.get("Homepage", "")

    # 从 x64 取通用文件（图标 / .desktop 等），跳过每架构的 /usr/bin/ydnote-for-web。
    x64_data = _data_members(x64_deb, skip_prefixes=(f"usr/bin/{PKG}",))
    # 各架构二进制：/usr/bin/ydnote-for-web -> /usr/lib/ydnote-for-web/<triple>/ydnote-for-web
    arch_bins = {
        "x86_64": _extract_main_bin(x64_deb),
        "aarch64": _extract_main_bin(arm64_deb),
    }

    entries = [
        (_ti(f"usr/bin/{PKG}", 0o755), None, LAUNCHER_DEB.encode("utf-8")),
    ]
    for triple, blob in arch_bins.items():
        entries.append((_ti(f"usr/lib/{PKG}/{triple}/{PKG}", 0o755), None, blob))
    # 其余（图标 / desktop / 文档）来自 x64
    for ti, src in x64_data:
        entries.append((ti, src, None))

    ctl_parts = [
        f"Package: {PKG_MULTI}\n",
        f"Version: {version}\n",
        "Architecture: all\n",
        "Maintainer: " + ctl.get("Maintainer", "Unknown <unknown@localhost>") + "\n",
        "Installed-Size: " + str(_installed_size(entries)) + "\n",
    ]
    if depends:
        ctl_parts.append(f"Depends: {depends}\n")
    ctl_parts += [
        f"Conflicts: {PKG}\n",
        f"Replaces: {PKG}\n",
        "Section: " + ctl.get("Section", "network") + "\n",
        "Priority: " + ctl.get("Priority", "optional") + "\n",
        "Description: " + APP_NAME + " 混合架构包（内含 x86_64 + aarch64，启动器按架构选择）\n",
    ]
    if homepage:
        ctl_parts.append(f"Homepage: {homepage}\n")
    control = "".join(ctl_parts)

    # control.tar.gz：重写 control + 保留 x64 的 postinst / prerm / postrm 等。
    ctrl_files = [("control", control.encode("utf-8"), 0o644)]
    for nm, blob in ctl_others:
        if nm in ("control", "md5sums"):
            continue
        ctrl_files.append((nm, blob, 0o755))
    ctgz = _tar_bytes(ctrl_files)

    data_buf = io.BytesIO()
    _write_data_tar(entries, data_buf, comp)

    with open(out_path, "wb") as f:
        _ar_write_member(f, "debian-binary", b"2.0\n")
        _ar_write_member(f, "control.tar.gz", ctgz)
        _ar_write_member(f, "data.tar." + comp, data_buf.getvalue())
    print(f"  [deb] {out_path}  ({os.path.getsize(out_path)} bytes, Architecture: all)")


# ---------- 混合 AppImage（shell 壳 + tar.gz 数据段） ----------

def _header_bytes(product_name: str = APP_NAME, app_id: str = APP_ID) -> bytes:
    """渲染 shell 头部：填产品名 / App ID，DATA_OFFSET 先放定长占位，构建时回填。"""
    hdr = APPIMAGE_HEADER
    for token, val in (("__PRODUCT_NAME__", product_name),
                       ("__APP_ID__", app_id),
                       ("__BIN__", BIN_NAME),
                       ("__OFFW__", str(DATA_OFFSET_WIDTH))):
        hdr = hdr.replace(token, val)
    hdr = hdr.replace("__DATA_OFFSET__", "0" * DATA_OFFSET_WIDTH)
    return hdr.encode("utf-8")


def _is_junk(name: str) -> bool:
    """macOS AppleDouble / 版本控制等垃圾文件（在 macOS 上打 tar 时会产生）。"""
    base = name.rsplit("/", 1)[-1]
    return base.startswith("._") or base == ".DS_Store" or base.startswith(".")


def build_appimage(out_path: str, x64_bin: str, arm64_bin: str,
                  icon: str | None = None,
                  product_name: str = APP_NAME, app_id: str = APP_ID) -> None:
    """把两个架构的原始二进制打成「shell 壳 + tar.gz 数据段」的单文件。

    shell 首次按 uname -m 提取对应二进制到缓存并执行——只物化一次，
    不嵌套完整 AppImage（避免二次 FUSE 挂载 / 解压）。
    """
    files = [
        ("bin/" + BIN_NAME + ".x86_64", open(x64_bin, "rb").read(), 0o755),
        ("bin/" + BIN_NAME + ".aarch64", open(arm64_bin, "rb").read(), 0o755),
    ]
    if icon and os.path.isfile(icon):
        files.append(("bin/icon.png", open(icon, "rb").read(), 0o644))
    files = [(n, c, m) for n, c, m in files if not _is_junk(n)]

    payload = io.BytesIO()
    tf = tarfile.open(fileobj=payload, mode="w:gz")
    for name, content, mode in files:
        info = tarfile.TarInfo(name)
        info.size = len(content)
        info.mode = mode
        info.mtime = 0
        tf.addfile(info, io.BytesIO(content))
    tf.close()

    head = _header_bytes(product_name, app_id)
    payload_start = len(head)

    with open(out_path, "wb") as f:
        f.write(head)
        f.write(payload.getvalue())

    # 回填 DATA_OFFSET（定长，长度不变，直接原地改写字节）。
    # 注意：shell 里用 `tail -c +N` 读取，N 是 1-based 字节号，而 payload 起点是 0-based
    # 偏移，故回填值 = payload_start + 1。
    field = head.index(b"DATA_OFFSET=") + len(b"DATA_OFFSET=")
    off_txt = ("%%0%dd" % DATA_OFFSET_WIDTH) % (payload_start + 1)
    with open(out_path, "r+b") as f:
        f.seek(field)
        f.write(off_txt.encode("ascii"))
    os.chmod(out_path, 0o755)
    print(f"  [AppImage] {out_path}  ({os.path.getsize(out_path)} bytes, "
          f"shell 壳 + 内嵌各架构二进制, DATA_OFFSET={off_txt})")


def main() -> int:
    ap = argparse.ArgumentParser(description="YDNote Linux 混合架构包组装器")
    ap.add_argument("--x64-deb", default=None, help="x86_64 的 .deb（用于混合 deb；可省略）")
    ap.add_argument("--arm64-deb", default=None, help="aarch64 的 .deb（用于混合 deb；可省略）")
    ap.add_argument("--x64-bin", required=True, help="x86_64 原始二进制（release/ydnote-for-web）")
    ap.add_argument("--arm64-bin", required=True, help="aarch64 原始二进制（release/ydnote-for-web）")
    ap.add_argument("--icon", default=None, help="桌面图标 PNG（默认用 src-tauri/icons/icon.png）")
    ap.add_argument("-o", "--out", required=True, help="输出目录")
    ap.add_argument("--version", default=None, help="版本号（缺省取 deb 的 Version）")
    a = ap.parse_args()

    missing = [p for p in (a.x64_bin, a.arm64_bin,
                           a.x64_deb or "", a.arm64_deb or "")
               if p and not os.path.isfile(p)]
    if missing:
        print("找不到输入: " + ", ".join(missing), file=sys.stderr)
        return 1

    # 版本号：CLI > deb 的 control > 回退
    version = a.version
    if not version:
        version = (_read_control_tar(a.x64_deb)[0].get("Version")
                   if a.x64_deb else VERSION_FALLBACK)

    os.makedirs(a.out, exist_ok=True)

    if a.x64_deb and a.arm64_deb:
        build_deb(os.path.join(a.out, f"{PKG}_multi_{version}_all.deb"),
                  a.x64_deb, a.arm64_deb)
    else:
        print("  [deb] 跳过（未同时提供 --x64-deb / --arm64-deb）")

    icon = a.icon
    if not icon or not os.path.isfile(icon):
        guess = os.path.join(os.path.dirname(a.x64_bin), "..", "..", "icons", "icon.png")
        icon = guess if os.path.isfile(guess) else a.icon
    build_appimage(os.path.join(a.out, f"{APP_NAME.replace(' ', '-')}_{version}_multi.AppImage"),
                  a.x64_bin, a.arm64_bin, icon)

    print("\n完成。混合包内含 x86_64 + aarch64，启动器按 uname -m 选择。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
