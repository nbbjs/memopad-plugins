#!/usr/bin/env python3
"""按 MemoPad 2.3.11 installer.ts 的规则校验并打包 plugins/ 下的插件。

产物写到仓库根的 dist/（已被 .gitignore 忽略，不进 git 源码树，上传 Release 用）。
压缩包根目录直接放 manifest.json，可直接拖进 MemoPad「设置 → 插件 → 安装插件」。
"""
from __future__ import annotations

import json
import re
import stat
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT_DIR = ROOT / "dist"

ID_RE = re.compile(r"^[a-z0-9][a-z0-9-]*$")
KNOWN_PERMISSIONS = {
    "notes", "search", "files", "http", "storage",
    "users", "routes", "editor", "time", "types",
}
ALLOWED_EXT = {
    ".js", ".mjs", ".cjs", ".json", ".css", ".md", ".txt", ".svg",
    ".png", ".jpg", ".jpeg", ".webp", ".gif", ".woff", ".woff2", ".map",
}
ESM_RE = re.compile(
    r"(?m)^\s*(?:export\s+(?:default|async\s+function|function|class|const|let|var|\{)|"
    r"import\s+(?:[\w*{]|['\"]))"
)


def bad_name(name: str) -> bool:
    return not name or name.startswith("/") or ".." in name.split("/") or "\\" in name


def validate_plugin(folder: Path) -> tuple[dict, list[Path]]:
    manifest_path = folder / "manifest.json"
    if not manifest_path.is_file():
        raise ValueError(f"{folder.name}: 缺少 manifest.json")
    data = manifest_path.read_bytes()
    manifest = json.loads(data.decode("utf-8"))
    pid = manifest.get("id")
    if not isinstance(pid, str) or not ID_RE.match(pid):
        raise ValueError(f"{folder.name}: id 不合法: {pid!r}")
    if not manifest.get("name") or not manifest.get("version"):
        raise ValueError(f"{pid}: manifest 缺少 name 或 version")

    perms = manifest.get("permissions") or []
    if not isinstance(perms, list):
        raise ValueError(f"{pid}: permissions 必须是数组")
    unknown = [p for p in perms if p not in KNOWN_PERMISSIONS]
    if unknown:
        raise ValueError(f"{pid}: 未知权限 {unknown}")

    allow = manifest.get("httpAllowlist") or []
    if not isinstance(allow, list) or any(not isinstance(x, str) for x in allow):
        raise ValueError(f"{pid}: httpAllowlist 必须是字符串数组")

    for field, default in (("main", "ui.js"), ("server", "server.js")):
        value = manifest.get(field, default)
        if not isinstance(value, str) or "/" in value or "\\" in value or ".." in value:
            raise ValueError(f"{pid}: {field} 只能是当前目录文件名")
        if field in manifest and not (folder / value).is_file():
            raise ValueError(f"{pid}: manifest 指定的 {field}={value} 文件不存在")

    files: list[Path] = []
    for path in sorted(folder.rglob("*")):
        if path.is_symlink():
            raise ValueError(f"{pid}: 不允许符号链接 {path}")
        if not path.is_file():
            continue
        rel = path.relative_to(folder).as_posix()
        parts = rel.split("/")
        if "__MACOSX" in parts or ".git" in parts:
            continue
        if bad_name(rel) or any(p.startswith(".") for p in parts):
            # 跳过 .DS_Store 等隐藏文件，不把隐藏配置打进插件包
            continue
        ext = Path(rel).suffix.lower()
        if ext not in ALLOWED_EXT:
            raise ValueError(f"{pid}: 不允许的文件类型 {rel}")
        files.append(path)

    rel_names = {p.relative_to(folder).as_posix() for p in files}
    if "manifest.json" not in rel_names:
        raise ValueError(f"{pid}: 内部错误，manifest 未打包")

    server_entry = manifest.get("server") or "server.js"
    if server_entry in rel_names:
        code = (folder / server_entry).read_text(encoding="utf-8")
        if ESM_RE.search(code):
            raise ValueError(f"{pid}: {server_entry} 含 ES Module 语法，必须 CommonJS")

    total = sum(p.stat().st_size for p in files)
    if len(files) > 800 or total > 60 * 1024 * 1024:
        raise ValueError(f"{pid}: 文件数或解压总量超限")
    for p in files:
        if p.stat().st_size > 5 * 1024 * 1024:
            raise ValueError(f"{pid}: 单文件解压后超过 5 MiB: {p.name}")
    return manifest, files


def build_zip(manifest: dict, files: list[Path], folder: Path, dest: Path) -> int:
    with zipfile.ZipFile(dest, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for p in files:
            rel = p.relative_to(folder).as_posix()
            info = zipfile.ZipInfo.from_file(p, arcname=rel)
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = (stat.S_IFREG | 0o644) << 16
            zf.writestr(info, p.read_bytes(), compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
    size = dest.stat().st_size
    if size > 20 * 1024 * 1024:
        raise ValueError(f"{dest.name}: zip 超过 20 MiB")
    with zipfile.ZipFile(dest) as zf:
        names = zf.namelist()
        if "manifest.json" not in names or any(n.startswith("/") or ".." in n.split("/") for n in names):
            raise ValueError(f"{dest.name}: 压缩包结构异常")
        if zf.testzip() is not None:
            raise ValueError(f"{dest.name}: zip CRC 校验失败")
        parsed = json.loads(zf.read("manifest.json").decode("utf-8"))
        if parsed["id"] != manifest["id"]:
            raise ValueError(f"{dest.name}: 压缩包内 manifest id 不一致")
    return size


def main() -> int:
    OUT_DIR.mkdir(exist_ok=True)
    for old in OUT_DIR.glob("*.zip"):
        old.unlink()
    rows = []
    for folder in sorted((ROOT / "plugins").iterdir()):
        if not folder.is_dir():
            continue
        manifest, files = validate_plugin(folder)
        dest = OUT_DIR / f"{manifest['id']}-{manifest['version']}.zip"
        size = build_zip(manifest, files, folder, dest)
        rows.append((manifest["id"], manifest["name"], manifest["version"], len(files), size, dest.name))
        print(f"OK {manifest['id']:<20} v{manifest['version']:<8} {len(files):>3} 文件  {size/1024:>7.1f} KiB -> {dest.name}")
    print(f"\n共 {len(rows)} 个可安装插件包，输出目录：{OUT_DIR}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
