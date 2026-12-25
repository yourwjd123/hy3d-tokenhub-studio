"""Local model library. Only the native folder picker can change the root."""
import base64
import hashlib
import json
import os
import re
import shutil
import stat
import struct
import subprocess
import tempfile
from http.client import HTTPException
from pathlib import Path
from threading import Lock
from urllib.parse import urlsplit
from urllib.request import Request

DEFAULT = Path.home() / "Hy3D Models"
CONFIG = Path(os.getenv("LOCALAPPDATA") or Path.home() / ".local" / "share") / "Hy3D-TokenHub-Studio"
FORMATS = {".glb", ".gltf", ".fbx", ".obj", ".stl", ".usdz", ".3mf", ".zip", ".ply", ".splat", ".spz"}
MAX_BYTES = 512 * 1024 * 1024
STATE, SAVING, PICKING = Lock(), Lock(), Lock()


class LibraryError(Exception):
    pass


def pick_folder(current):
    if os.name != "nt":
        raise LibraryError("请使用 Windows x64 版选择文件夹。")
    shell = Path(os.environ["SystemRoot"]) / "System32/WindowsPowerShell/v1.0/powershell.exe"
    script = """
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
$picker = New-Object System.Windows.Forms.FolderBrowserDialog
$picker.SelectedPath = $env:HY3D_FOLDER
$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.ShowInTaskbar = $false
$owner.Opacity = 0
$owner.Show()
if ($picker.ShowDialog($owner) -eq 'OK') {
    [Console]::Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($picker.SelectedPath)))
}
"""
    try:
        result = subprocess.run([str(shell), "-NoProfile", "-NonInteractive", "-STA", "-Command", script],
                                env=dict(os.environ, HY3D_FOLDER=str(current)), check=True, capture_output=True,
                                creationflags=subprocess.CREATE_NO_WINDOW, timeout=300)
    except (subprocess.SubprocessError, OSError):
        raise LibraryError("无法打开文件夹选择器，或选择已超时。")
    # PowerShell 5 uses a locale-dependent console code page by default.
    selected = base64.b64decode(result.stdout.strip(), validate=True).decode("utf-8")
    return Path(selected) if selected else None


def read_json(path):
    try:
        data = json.loads(path.read_bytes())
        if not isinstance(data, dict):
            raise LibraryError("模型库配置格式无效。")
        return data
    except FileNotFoundError:
        return {}


def write_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    out = tempfile.NamedTemporaryFile(dir=path.parent, delete=False)
    temp = Path(out.name)
    try:
        with out:
            out.write(json.dumps(data, ensure_ascii=False).encode())
        os.replace(temp, path)
    finally:
        temp.unlink(missing_ok=True)


def settings():
    data = read_json(CONFIG / "library.json")
    if not isinstance(data.get("folder", ""), str) or type(data.get("auto", True)) is not bool:
        raise LibraryError("模型库配置格式无效。")
    return Path(data.get("folder", DEFAULT)), data.get("auto", True)


def regular(info):
    return not (stat.S_ISLNK(info.st_mode) or
                getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT)


def check_folder(folder):
    if not folder.is_absolute() or str(folder).startswith(("\\\\", "//")) or ".." in folder.parts:
        raise LibraryError("请选择本机的绝对路径。")
    if os.name == "nt":
        import ctypes
        if ctypes.windll.kernel32.GetDriveTypeW(folder.anchor) not in (2, 3, 6):
            raise LibraryError("请在本机磁盘上选择文件夹。")
    if not all(regular(p.lstat()) for p in reversed(folder.parents)):
        raise LibraryError("模型库路径不能包含链接或目录联接。")
    if folder == DEFAULT:
        folder.mkdir(exist_ok=True)
    if not regular(folder.lstat()) or not folder.is_dir():
        raise LibraryError("模型库文件夹不可用，请选择本机文件夹，不能使用链接或目录联接。")


def valid_name(name, extension=None):
    if not isinstance(name, str) or not name or name[0] in ". " or name[-1] in ". " or re.search(
            r'[<>:"/\\|?*\x00-\x1f\ud800-\udfff]', name):
        raise LibraryError("文件名不能为空或包含路径、特殊字符。")
    if extension and not Path(name).suffix:
        name += extension
    if (len(name.encode("utf-16-le")) > 440 or re.fullmatch(
            r"CON|CONIN\$|CONOUT\$|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³]", name.split(".")[0].rstrip(), re.I)):
        raise LibraryError("文件名过长或使用了 Windows 保留名称。")
    suffix = Path(name).suffix.lower()
    if suffix not in FORMATS or extension and suffix != extension.lower():
        raise LibraryError("请保留原模型文件的扩展名。")
    return name


def key(text):
    return hashlib.sha256(text.encode("utf-8", "surrogatepass")).hexdigest()


def identity(path, info):
    # Windows NTFS file IDs survive both Explorer and in-app renames.
    token = info.st_ino or path.name
    return key(f"{path.parent}|{info.st_dev}|{token}|{info.st_size}|{info.st_mtime_ns}")[:32]


def index_file(folder):
    return CONFIG / (key(str(folder)) + ".json")


def describe(path, info, index):
    uid = identity(path, info)
    meta = index.get(uid, {})
    if not isinstance(meta, dict):
        raise LibraryError("模型索引格式无效。")
    return dict(id=uid, name=path.name, size=info.st_size, modified=info.st_mtime,
                platform=meta.get("platform", "local"), task=meta.get("task", ""))


def scan(folder, index):
    check_folder(folder)
    items = []
    for path in folder.iterdir():
        if path.suffix.lower() not in FORMATS or path.name.startswith("."):
            continue
        try:
            valid_name(path.name)
            info = path.lstat()
        except (OSError, LibraryError):
            continue
        if not regular(info) or not stat.S_ISREG(info.st_mode) or info.st_nlink > 1:
            continue
        items.append(describe(path, info, index))
    return sorted(items, key=lambda item: item["modified"], reverse=True)


def status(**extra):
    folder, auto = settings()
    try:
        items = scan(folder, read_json(index_file(folder)))
        return dict(folder=str(folder), auto=auto, available=True, items=items, **extra)
    except (OSError, LibraryError):
        return dict(folder=str(folder), auto=auto, available=False, items=[], **extra)


def find(folder, uid, index):
    for item in scan(folder, index):
        if uid == item["id"]:
            return folder / item["name"]
    raise LibraryError("模型已移动、修改或删除，请刷新模型库。")


def move_new(source, target):
    # os.rename never replaces existing files on Windows. On Unix use an
    # exclusive link instead of a check-then-rename that could overwrite data.
    if os.name == "nt":
        source.rename(target)
    else:
        os.link(source, target)
        source.unlink()


def rename(body):
    folder, _ = settings()
    index = read_json(index_file(folder))
    source = find(folder, body.get("id"), index)
    target = folder / valid_name(body.get("name"), source.suffix)
    if target.name != source.name:
        try:
            move_new(source, target)
        except FileExistsError:
            raise LibraryError("已存在同名文件，请更换名称。")
        new_id = identity(target, target.lstat())
        if new_id != body["id"] and body["id"] in index:
            index[new_id] = index.pop(body["id"])
            write_json(index_file(folder), index)
    return status()


def validate_source(source, domains):
    if not isinstance(source, str) or len(source) > 8192 or re.search(r"[\x00-\x20\\]", source):
        raise LibraryError("模型下载地址无效。")
    url = urlsplit(source)
    host = url.hostname or ""
    if (url.scheme != "https" or url.port not in (443, None) or url.username is not None or
            not any(host == domain or host.endswith("." + domain) for domain in domains)):
        raise LibraryError("仅支持对应平台的可信 HTTPS 模型地址。")
    # Do not persist signed query strings. Renewed signatures identify the same asset.
    return host + url.path


def transfer(upstream, source, out, glb):
    try:
        response = upstream.open(Request(source), timeout=90)
    except (HTTPException, OSError):
        raise LibraryError("模型下载失败，链接可能已过期，请刷新任务后再试。")
    digest, size, header = hashlib.sha256(), 0, b""
    with response:
        length = response.headers.get("Content-Length")
        if response.status != 200 or length and (not length.isdigit() or int(length) > MAX_BYTES):
            raise LibraryError("模型下载响应异常或文件超过 512 MB。")
        while True:
            try:
                chunk = response.read(256 * 1024)
            except (OSError, HTTPException):
                raise LibraryError("模型下载中断，请重试。")
            if not chunk:
                break
            size += len(chunk)
            if size > MAX_BYTES:
                raise LibraryError("模型文件超过 512 MB。")
            if len(header) < 12:
                header += chunk[:12 - len(header)]
            digest.update(chunk)
            out.write(chunk)
    if not size or length and size != int(length):
        raise LibraryError("下载内容不完整，请重试。")
    if glb and (size < 20 or header != struct.pack("<4sII", b"glTF", 2, size)):
        raise LibraryError("下载内容不是有效的 GLB 文件。")
    return digest.hexdigest()


def save(body, domains, upstream):
    platform, task, auto = body.get("platform"), body.get("task", ""), body.get("auto", False)
    if not isinstance(task, str) or not re.fullmatch(r"[A-Za-z0-9_-]{0,128}", task) or type(auto) is not bool:
        raise LibraryError("模型任务参数无效。")
    name = valid_name(body.get("name"))
    glb = name.lower().endswith(".glb")
    source = body.get("url")
    asset = validate_source(source, domains)
    ref = key(f"{platform}|{task}|" + asset)
    remote_suffix = Path(asset).suffix.lower()
    with STATE:
        folder, enabled = settings()
        if auto and (not enabled or not glb or remote_suffix in FORMATS - {".glb"}):
            return {"skipped": True}
        index = read_json(index_file(folder))
        for item in scan(folder, index):
            if index.get(item["id"], {}).get("source") == ref:
                return dict(item=item, duplicate=True)

    # Never block browsing, renaming or disabling auto-save on a slow download.
    with tempfile.NamedTemporaryFile(dir=folder, prefix=".hy3d-", suffix=".part", delete=False) as out:
        temp = Path(out.name)
        try:
            digest = transfer(upstream, source, out, glb)
            out.close()
            with STATE:
                current, enabled = settings()
                if current != folder and not auto:
                    raise LibraryError("下载期间模型库文件夹已更改，请重新保存。")
                if current != folder or auto and not enabled:
                    return {"skipped": True}
                index = read_json(index_file(folder))
                for item in scan(folder, index):
                    if index.get(item["id"], {}).get("digest") == digest:
                        return dict(item=item, duplicate=True)
                target = folder / name
                for i in range(2, 10002):
                    try:
                        move_new(temp, target)
                        break
                    except FileExistsError:
                        target = folder / f"{Path(name).stem} ({i}){Path(name).suffix}"
                else:
                    raise LibraryError("同名模型过多，请更换文件名。")
                info = target.lstat()
                uid = identity(target, info)
                index[uid] = dict(source=ref, digest=digest, platform=platform, task=task)
                write_json(index_file(folder), index)
                return dict(item=describe(target, info, index), duplicate=False)
        finally:
            out.close()
            temp.unlink(missing_ok=True)


class LibraryHandler:
    def library_post(self, action, body):
        try:
            if action == "save":
                platform = body.get("platform")
                if platform not in ("tripo", "hy3d"):
                    raise LibraryError("模型来源无效。")
                with SAVING:
                    result = save(body, self.tripo_domains if platform == "tripo" else self.hy_domains, self.upstream)
            elif action in ("status", "settings", "rename"):
                with STATE:
                    if action == "settings":
                        if type(body.get("auto")) is not bool:
                            raise LibraryError("自动保存设置无效。")
                        write_json(CONFIG / "library.json", dict(folder=str(settings()[0]), auto=body["auto"]))
                    result = rename(body) if action == "rename" else status()
            elif action == "open":
                if os.name != "nt":
                    raise LibraryError("请在 Windows 中打开模型目录。")
                with STATE:
                    folder = settings()[0]
                    check_folder(folder)
                    os.startfile(str(folder))
                result = {"ok": True}
            elif action == "browse":
                if not PICKING.acquire(blocking=False):
                    raise LibraryError("已有文件夹选择窗口，请先完成选择。")
                try:
                    choice = pick_folder(settings()[0])
                    with STATE:
                        if choice is not None:
                            check_folder(choice)
                            with tempfile.TemporaryFile(dir=choice):
                                pass
                            write_json(CONFIG / "library.json", dict(folder=str(choice), auto=settings()[1]))
                        result = status(cancelled=choice is None)
                finally:
                    PICKING.release()
            else:
                return self.problem(404, "模型库接口不存在。")
            return self.reply(200, json.dumps(result, ensure_ascii=False).encode())
        except LibraryError as error:
            return self.problem(400, str(error))
        except (ValueError, OSError):
            return self.problem(400, "模型库操作失败，请检查文件夹、写入权限、文件名和剩余空间。")

    def library_get(self, route):
        match = re.fullmatch(r"/library/file/([0-9a-f]{32})", route.path)
        if not match:
            return self.problem(404, "模型不存在。")
        try:
            with STATE:
                path = find(settings()[0], match[1], {})
                if path.suffix.lower() != ".glb":
                    return self.problem(415, "本地预览仅支持 GLB 文件。")
                stream = path.open("rb")
        except (LibraryError, ValueError, OSError):
            return self.problem(404, "模型不可用，请刷新模型库。")
        with stream:
            info = os.fstat(stream.fileno())
            if identity(path, info) != match[1] or not regular(info):
                return self.problem(404, "模型已发生变化，请刷新模型库。")
            self.send_response(200)
            self.send_header("Content-Type", "model/gltf-binary")
            self.send_header("Content-Length", str(info.st_size))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Cross-Origin-Resource-Policy", "same-origin")
            self.end_headers()
            try:
                shutil.copyfileobj(stream, self.wfile)
            except (ConnectionError, TimeoutError):
                pass
