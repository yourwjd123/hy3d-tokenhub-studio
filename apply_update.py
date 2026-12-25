"""Manual Win-x64 releases. Also runs standalone under python -I before startup."""
import hashlib
import io
import json
import os
import platform
import re
import struct
import sys
import zipfile
from http.client import HTTPException
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

ROOT = Path(__file__).resolve().parent
REPO = "yourwjd123/hy3d-tokenhub-studio"
LATEST = f"https://api.github.com/repos/{REPO}/releases/latest"
FALLBACK = f"https://github.com/{REPO}/releases/latest/download/win-x64.json"
PACKAGE = "hy3d-tokenhub-studio-win-x64.zip"
FILES = ("Hy3D.exe", "index.html", "tripo.js", "workbench.js", "requirements.txt",
         "README.md", "serve.py", "apply_update.py", "VERSION")
LIMIT = 8 * 1024 * 1024
OPENER = None


class UpdateError(Exception):
    pass


def supported():
    return (sys.platform == "win32" and sys.maxsize > 2**32
            and platform.machine().lower() in ("amd64", "x86_64")
            and (ROOT / "Hy3D.exe").is_file())


def version():
    return (ROOT / "VERSION").read_text("ascii").strip()


def number(value):
    if not isinstance(value, str) or not re.fullmatch(r"(?:0|[1-9][0-9]{0,5})(?:\.(?:0|[1-9][0-9]{0,5})){2}", value):
        raise UpdateError("版本号无效，请查看 GitHub 正式版。")
    return tuple(map(int, value.split(".")))


class ReleaseRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        url = urlsplit(newurl)
        if url.scheme != "https" or url.netloc not in (
                "github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com"):
            raise UpdateError("GitHub 返回了不受信任的下载地址。")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def fetch(url, limit):
    # No browser headers, API credentials, local configuration or user URLs.
    binary = "/releases/assets/" in url
    req = Request(url, headers={"User-Agent": "hy3d-tokenhub-studio/" + version(),
                                "Accept": "application/octet-stream" if binary else "*/*"})
    try:
        with (OPENER or build_opener(ReleaseRedirect())).open(req, timeout=30) as response:
            content = response.read(limit + 1)
    except HTTPError as error:
        error.close()
        reason = "访问受限或请求过于频繁" if error.code in (403, 429) else "请求失败"
        raise UpdateError(f"GitHub {reason}（HTTP {error.code}）。") from error
    except (HTTPException, OSError) as error:
        raise UpdateError("无法连接 GitHub，请检查网络或代理。") from error
    if len(content) > limit:
        raise UpdateError("GitHub 返回的数据过大。")
    return content


def check():
    try:
        data = json.loads(fetch(LATEST, 1024 * 1024))
    except (UpdateError, ValueError) as api_error:
        # Download metadata via the public release URL even when api.github.com
        # is rate limited. Both paths use exactly the same release validation.
        try:
            data = json.loads(fetch(FALLBACK, 16384))
        except (UpdateError, ValueError) as error:
            raise UpdateError(f"{api_error} 备用发布地址也不可用，请检查网络或从发布页手动下载。") from error
    if not isinstance(data, dict) or data.get("draft") is not False or data.get("prerelease") is not False:
        raise UpdateError("未找到 GitHub 正式版。")
    tag = data.get("tag_name")
    if not isinstance(tag, str) or not tag.startswith("v"):
        raise UpdateError("无法识别 GitHub 版本号。")
    latest = tag[1:]
    current = version()
    available = number(latest) > number(current)
    result = dict(version=current, latest=latest, available=available,
                  url=f"https://github.com/{REPO}/releases/tag/{tag}", size=0)
    if available:
        asset = next((a for a in data.get("assets", []) if a.get("name") == PACKAGE), {})
        size = asset.get("size")
        digest = asset.get("digest")
        if (type(size) is not int or not 0 < size <= LIMIT or not isinstance(digest, str)
                or not re.fullmatch(r"sha256:[0-9a-f]{64}", digest)):
            raise UpdateError("最新版缺少有效的 Windows x64 安装包或 SHA-256 校验值。")
        result.update(size=size, digest=digest[7:])
        if type(asset.get("id")) is int and asset["id"] > 0:
            result["asset_id"] = asset["id"]
    return result


def validate_exe(exe):
    if len(exe) >= 64 and exe[:2] == b"MZ":
        pe = struct.unpack_from("<I", exe, 60)[0]
        if (exe[pe:pe+6] == b"PE\0\0\x64\x86" and exe[pe+24:pe+26] == b"\x0b\x02"
                and exe[pe+92:pe+94] == b"\x02\x00"):
            return
    raise UpdateError("启动器必须为 Windows x64 图形程序。")


def unpack(content, release):
    if len(content) != release["size"] or hashlib.sha256(content).hexdigest() != release["digest"]:
        raise UpdateError("安装包校验失败，请重新下载。")
    with zipfile.ZipFile(io.BytesIO(content)) as archive:
        if (sorted(archive.namelist()) != sorted(FILES)
                or sum(item.file_size for item in archive.infolist()) > LIMIT):
            raise UpdateError("安装包文件列表异常，请检查 GitHub 发布说明。")
        # Never extract paths, permissions or symlinks supplied by the archive.
        files = {name: archive.read(name) for name in FILES}
    if files["VERSION"].decode("ascii").strip() != release["latest"] or not all(files.values()):
        raise UpdateError("安装包内容与版本不匹配。")
    validate_exe(files["Hy3D.exe"])
    for name in ("serve.py", "apply_update.py"):
        compile(files[name], name, "exec")
    return files


def write(path, content):
    temp = path.with_name(path.name + ".tmp")
    with temp.open("wb") as stream:
        stream.write(content)
        stream.flush()
        os.fsync(stream.fileno())
    os.replace(temp, path)


def pending():
    folder = ROOT / ".update"
    if (folder / "pending.zip").exists():
        return json.loads((folder / "release.json").read_bytes())["latest"]
    return None


def download(expected):
    release = check()
    if not release["available"] or release["latest"] != expected:
        raise UpdateError("最新版本已变化，请重新检查。")
    url = f"https://github.com/{REPO}/releases/download/v{expected}/{PACKAGE}"
    try:
        content = fetch(url, release["size"])
    except UpdateError:
        if "asset_id" not in release:
            raise
        asset_url = f"https://api.github.com/repos/{REPO}/releases/assets/{release['asset_id']}"
        content = fetch(asset_url, release["size"])
    unpack(content, release)
    folder = ROOT / ".update"
    folder.mkdir(exist_ok=True)
    write(folder / "release.json", json.dumps(release).encode())
    write(folder / "pending.zip", content)
    return {"pending": expected}


def apply():
    folder = ROOT / ".update"
    backup = folder / "previous"
    transaction = folder / "transaction.json"
    package = folder / "pending.zip"
    try:
        if transaction.exists():
            raise UpdateError("上次更新中断，恢复旧版本。")
        if not package.exists():
            return 0
        release = json.loads((folder / "release.json").read_bytes())
        if number(release["latest"]) <= number(version()) or package.stat().st_size > LIMIT:
            raise UpdateError("版本或大小不符合要求。")
        files = unpack(package.read_bytes(), release)
        backup.mkdir(exist_ok=True)
        for name in FILES:
            write(backup / name, (ROOT / name).read_bytes())
        # Journal only after every old file is safe. A restart with the marker
        # still present restores the complete previous set before serving HTML.
        write(transaction, b'{"format":1}')
        for name, content in files.items():
            write(ROOT / name, content)
        transaction.unlink()
        package.unlink()
        return 0
    except Exception:
        if transaction.exists():
            try:
                for name in FILES:
                    old = (backup / name).read_bytes()
                    if not (ROOT / name).exists() or (ROOT / name).read_bytes() != old:
                        write(ROOT / name, old)
                transaction.unlink()
            except Exception:
                return 2  # Leave the marker in place for recovery on next launch.
        package.unlink(missing_ok=True)
        return 1


if __name__ == "__main__":
    sys.exit(apply() if supported() else 2)
