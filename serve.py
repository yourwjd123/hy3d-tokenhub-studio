"""Serve the local 3D workbench and forward requests to Tencent or Tripo."""
import argparse
import base64
import hashlib
import os
import tempfile
import json
import re
import shutil
import socket
import ssl
import sys
import zipfile
from http.client import HTTPException
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Lock, Timer
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, quote, urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener
from uuid import uuid4

if sys.flags.isolated:
    sys.path.insert(0, str(Path(__file__).resolve().parent))
import apply_update as updates
from bundle import workbench_source
from library import LibraryHandler, CONFIG, write_json

API = "https://tokenhub.tencentmaas.com/v1/api/3d"
TRIPO_API = "https://openapi.tripo3d.com/v3"
APP = Path(__file__).with_name("index.html")
ASSET_DOMAINS = ("tencentcos.cn", "myqcloud.com", "qcloudimg.com", "qcloudimg.tencent-cloud.cn")
TRIPO_ASSET_DOMAINS = ("cdn.tripo3d.com", "cdn.tripo3d.ai")
TRIPO_TASKS = {
    "generation/text-to-model", "generation/image-to-model", "generation/multiview-to-model",
    "generation/image-to-splat", "generation/text-to-image", "generation/image-to-image",
    "generation/image-to-multiview", "generation/edit-multiview",
    "models/texture", "models/convert", "mesh/decimate", "mesh/uv",
    "mesh/segment", "mesh/smartsegment", "mesh/complete",
    "animations/rig-check", "animations/rig", "animations/retarget",
}
TRIPO_FILES = {
    "png": ("image/png", 20_000_000), "jpg": ("image/jpeg", 20_000_000),
    **dict.fromkeys(("glb", "gltf", "fbx", "obj", "stl"), ("application/octet-stream", 150_000_000)),
}


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


UPSTREAM = build_opener(NoRedirect())
COS_PROXY = None
PROXY_FILE = CONFIG / "proxy.json"


def local_proxy(value):
    if value == "":
        return ""
    if not isinstance(value, str) or not re.fullmatch(r"http://(?:127[.]0[.]0[.]1|localhost):[1-9][0-9]{0,4}/?", value):
        raise ValueError
    if not urlsplit(value).port:
        raise ValueError
    return value.rstrip("/")


def apply_proxy(value):
    global UPSTREAM, COS_PROXY
    COS_PROXY = {"https": value} if value else None
    UPSTREAM = build_opener(ProxyHandler(COS_PROXY), NoRedirect())
    updates.OPENER = build_opener(ProxyHandler(COS_PROXY), updates.ReleaseRedirect())


MULTIVIEW_MAX_BYTES = 8_000_000
QUERY_TIMEOUT = 30
SUBMIT_TIMEOUT = 120


def describe_connection_error(error):
    reason = error.reason if isinstance(error, URLError) else error
    message = str(reason).lower()
    if "tunnel connection failed" in message or "proxy authentication" in message:
        return "PROXY_TUNNEL", "代理无法建立到腾讯的连接，请检查本机代理或运行时指定 HTTP 代理。"
    if isinstance(reason, ssl.SSLCertVerificationError):
        return "TLS_CERT", "Python 无法验证腾讯端点的 TLS 证书。请检查系统时间和证书信任设置。"
    if isinstance(reason, ssl.SSLError):
        return "TLS", "与腾讯建立 TLS 连接失败，请检查本机网络或 HTTPS 代理。"
    if isinstance(reason, socket.gaierror):
        return "DNS", "无法解析网络地址，请检查本机 DNS 或代理设置。"
    if isinstance(reason, TimeoutError):
        return "TIMEOUT", "等待腾讯响应超时，请先运行连接检测。"
    if isinstance(reason, ConnectionRefusedError):
        return "REFUSED", "连接被拒绝，请检查本机网络或代理端口。"
    if isinstance(reason, (ConnectionResetError, HTTPException)):
        return "DISCONNECTED", "连接在收到完整响应之前中断，请检查本机网络或代理。"
    if isinstance(reason, OSError):
        code = getattr(reason, "winerror", None) or reason.errno
        if code:
            return f"NETWORK_{code}", "连接腾讯时出现系统网络错误，请运行连接检测。"
    return "NETWORK", "无法连接腾讯 TokenHub，请检查本机网络或代理。"



# Keep the renderer out of the release and never execute an unverified CDN response.
VIEWER_MODULES = {
    "addons/loaders/DRACOLoader.js": "65c114ecb7b349cdc59c75b2c92d19cca672a138060dba0f60f64262fa40408c",
    "addons/libs/meshopt_decoder.module.js": "01f48524f4bac6141eaba07e94cc36e7ee56f311796fa6117c159842941b0468",
    "addons/libs/draco/gltf/draco_decoder.wasm": "a680d927bed9cb864ddbd63521868891af2bfbe755092761b4837487618df8ac",
    "addons/libs/draco/gltf/draco_wasm_wrapper.js": "8bb2952d2ba7d67e1414f8df819410cb0434a666be53f671fff75f68843d76f6",
    "three.module.js": "76dea8151bc9352aef3528b4262e249b2604f62543828328db978d060d61a495",
    "addons/controls/OrbitControls.js": "5a44a9e86a2a0fb11933eed69bc2cd33c76a496854c1aed6ed776efa87d7b064",
    "addons/loaders/GLTFLoader.js": "d073b438e6a07e1359741dd5d6c76c953420cc0d4fd84eb1bdde94315540e6a3",
    "addons/utils/BufferGeometryUtils.js": "9be041e96308775d00e2695cc607645b9a9b64fd7c0e759dd8f7c00a8d92becb",
}


def viewer_module(name):
    digest = VIEWER_MODULES[name]
    cache = Path(os.environ.get("LOCALAPPDATA") or Path.home()) / "Hy3D-TokenHub-Studio" / "three-r160"
    target = cache / name.split("/")[-1]
    try:
        if target.stat().st_size < 2_000_000:
            cached = target.read_bytes()
            if hashlib.sha256(cached).hexdigest() == digest:
                return cached
    except OSError:
        pass
    path = name.replace("addons/", "examples/jsm/") if name.startswith("addons/") else "build/" + name
    for host in ("cdn.jsdelivr.net/npm", "unpkg.com"):
        try:
            with UPSTREAM.open(f"https://{host}/three@0.160.0/{path}", timeout=20) as response:
                content = response.read(2_000_000)
            if hashlib.sha256(content).hexdigest() != digest:
                continue
        except (OSError, HTTPException):
            continue
        try:
            cache.mkdir(parents=True, exist_ok=True)
            with tempfile.NamedTemporaryFile(dir=cache, delete=False) as out:
                out.write(content)
            os.replace(out.name, target)
        except OSError:
            pass  # A read-only cache must not prevent viewing this session.
        return content
    raise OSError("Viewer module unavailable")


def protect_profile(raw, decrypt=False):
    """Windows current-user DPAPI only. Bind ciphertext to this application's profile."""
    import ctypes as ct
    from ctypes import wintypes

    class Blob(ct.Structure):
        _fields_ = [("length", wintypes.DWORD), ("data", ct.c_void_p)]

    source = Blob(len(raw), ct.cast(ct.c_char_p(raw), ct.c_void_p))
    context = b"hy3d-tokenhub-studio.profile.v1"
    entropy = Blob(len(context), ct.cast(ct.c_char_p(context), ct.c_void_p))
    output = Blob()
    api = ct.WinDLL("crypt32", use_last_error=True)
    operation = api.CryptUnprotectData if decrypt else api.CryptProtectData
    operation.argtypes = [ct.POINTER(Blob), ct.c_void_p, ct.POINTER(Blob), ct.c_void_p,
                          ct.c_void_p, wintypes.DWORD, ct.POINTER(Blob)]
    operation.restype = wintypes.BOOL
    if not operation(ct.byref(source), None, ct.byref(entropy), None, None, 1, ct.byref(output)):
        raise ct.WinError(ct.get_last_error())
    try:
        return ct.string_at(output.data, output.length)
    finally:
        ct.memset(output.data, 0, output.length)
        ct.windll.kernel32.LocalFree(ct.c_void_p(output.data))


class WorkbenchServer(ThreadingHTTPServer):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.state_lock = Lock()
        self.update_lock = Lock()
        self.active = 0
        self.stopping = False


class AppHandler(LibraryHandler, BaseHTTPRequestHandler):
    hy_domains = ASSET_DOMAINS
    tripo_domains = TRIPO_ASSET_DOMAINS

    @property
    def upstream(self):
        return UPSTREAM

    def log_message(self, *_):
        # Avoid logging signed asset URLs or request metadata.
        pass

    def reply(self, status, content, content_type="application/json; charset=utf-8"):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.end_headers()
        self.wfile.write(content)

    def problem(self, status, message, code=None):
        data = {"message": message}
        if code:
            data["code"] = code
        self.reply(status, json.dumps(data, ensure_ascii=False).encode())

    def upstream_failure(self, error, action):
        code, message = describe_connection_error(error)
        if action == "submit":
            message += " 如已提交，请先到腾讯控制台核对任务，再决定是否重试。"
        self.problem(504 if code == "TIMEOUT" else 502, message, code)

    def check_connection(self):
        # An unauthenticated query cannot create a generation job or use credits.
        req = Request(f"{API}/query", b'{"model":"hy-3d-3.6","id":"0"}', {
            "Content-Type": "application/json",
            "Accept": "application/json",
        })
        try:
            try:
                with UPSTREAM.open(req, timeout=12) as response:
                    status, raw = response.status, response.read()
            except HTTPError as error:
                with error:
                    status, raw = error.code, error.read()
        except (URLError, OSError, HTTPException) as error:
            return self.upstream_failure(error, "check")
        try:
            data = json.loads(raw)
        except (ValueError, UnicodeError):
            data = {}
        error_code = data.get("error", {}).get("code") if isinstance(data, dict) and isinstance(data.get("error"), dict) else None
        reached = status == 401 and str(error_code) == "401002"
        result = {"reached": reached, "upstream_status": status}
        self.reply(200, json.dumps(result).encode())

    def local_request(self):
        authority = f"127.0.0.1:{self.server.server_port}"
        return (self.headers.get("Host") == authority
                and self.headers.get("Origin") in (None, f"http://{authority}"))

    def upload_view(self):
        try:
            from qcloud_cos import CosConfig, CosS3Client
            from qcloud_cos.cos_exception import CosClientError, CosServiceError
        except ImportError:
            return self.problem(503, "请先安装 COS 依赖：py -m pip install -r requirements.txt。", "COS_SDK")
        bucket = self.headers.get("X-COS-Bucket", "")
        region = self.headers.get("X-COS-Region", "")
        secret_id = self.headers.get("X-COS-Secret-Id", "")
        secret_key = self.headers.get("X-COS-Secret-Key", "")
        token = self.headers.get("X-COS-Token") or None
        if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,59}-[0-9]{5,20}", bucket) or not re.fullmatch(r"[a-z]{2}(?:-[a-z0-9]+){1,4}", region):
            return self.problem(400, "请填写正确的 COS 存储桶全名和地域。", "COS_BUCKET")
        if not all(re.fullmatch(r"[!-~]{1,4096}", value) for value in (secret_id, secret_key)) or (
            token and not re.fullmatch(r"[!-~]{1,8192}", token)
        ):
            return self.problem(400, "请填写用于 COS 的 SecretId 和 SecretKey。", "COS_KEY")
        try:
            size = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            return self.problem(400, "请求长度无效。")
        if not 0 < size < MULTIVIEW_MAX_BYTES:
            return self.problem(413, "每张多视图图片必须小于 8 MB。")
        content_type = self.headers.get_content_type()
        body = self.rfile.read(size)
        if content_type == "image/png" and body.startswith(bytes.fromhex("89504e470d0a1a0a")):
            extension = "png"
        elif content_type == "image/jpeg" and body.startswith(bytes.fromhex("ffd8ff")):
            extension = "jpg"
        else:
            return self.problem(400, "多视图图片必须为 JPG 或 PNG。")
        key = f"hy3d-inputs/{uuid4().hex}.{extension}"
        config = CosConfig(Region=region, SecretId=secret_id, SecretKey=secret_key,
                           Token=token, Scheme="https", Timeout=45, Proxies=COS_PROXY)
        client = CosS3Client(config, retry=0)
        try:
            client.put_object(Bucket=bucket, Body=body, Key=key, ContentType=content_type)
            url = client.get_presigned_download_url(Bucket=bucket, Key=key, Expired=86400)
        except CosServiceError as error:
            code = str(error.get_error_code())
            safe_code = code if re.fullmatch(r"[A-Za-z0-9_-]{1,80}", code) else "COS_ERROR"
            return self.problem(502, "COS 上传失败，请检查存储桶地域及密钥的读写权限。", safe_code)
        except (CosClientError, OSError):
            return self.problem(502, "连接 COS 失败，请检查网络和代理。", "COS_NETWORK")
        self.reply(200, json.dumps({"url": url}).encode())

    def profile_control(self, body):
        if sys.platform != "win32":
            return self.problem(400, "本机加密需要 Windows。")
        try:
            value = body["value"]
            if not isinstance(value, str):
                raise ValueError
            decrypt = self.path == "/local/unprotect"
            if decrypt:
                raw = protect_profile(base64.b64decode(value, validate=True), True)
            else:
                raw = value.encode("utf-8")
            if len(raw) > 1024 * 1024 or json.loads(raw).get("app") != "hy3d-tokenhub-studio":
                raise ValueError
            if decrypt:
                result = raw.decode("utf-8")
            else:
                encrypted = protect_profile(raw)
                if protect_profile(encrypted, True) != raw:
                    raise ValueError
                result = base64.b64encode(encrypted).decode("ascii")
        except (ValueError, AttributeError, KeyError, OSError, RecursionError):
            return self.problem(400, "配置加解密失败，请使用保存配置时的 Windows 用户。")
        self.reply(200, json.dumps(dict(value=result), ensure_ascii=False).encode())

    def local_control(self):
        if (self.headers.get("Origin") != f"http://127.0.0.1:{self.server.server_port}"
                or self.headers.get_content_type() != "application/json"):
            return self.problem(403, "请从本地工作台操作。")
        try:
            size = int(self.headers.get("Content-Length", "0"))
            limit = 2_200_000 if self.path in ("/local/protect", "/local/unprotect") else 32768
            if not 0 < size <= limit:
                raise ValueError
            body = json.loads(self.rfile.read(size))
            if not isinstance(body, dict):
                raise ValueError
        except ValueError:
            return self.problem(400, "操作参数无效。")
        if self.path.startswith("/library/"):
            return self.library_post(self.path[len("/library/"):], body)
        if self.path in ("/local/protect", "/local/unprotect"):
            return self.profile_control(body)
        if self.path == "/local/pricing":
            try:
                url = f"https://raw.githubusercontent.com/{updates.REPO}/main/pricing.json"
                with UPSTREAM.open(url, timeout=20) as response:
                    table = response.read(65537)
                if len(table) > 65536 or not isinstance(json.loads(table), dict):
                    raise ValueError
            except (OSError, HTTPException, ValueError, RecursionError):
                return self.problem(502, "无法获取 GitHub 价目表，请检查网络或手动导入。")
            return self.reply(200, table)
        if self.path == "/local/exit":
            with self.server.state_lock:
                if self.server.active > 1:
                    return self.problem(409, "其他页面仍在请求或下载，请稍后退出。")
                self.server.stopping = True
            try:
                self.reply(200, b'{"ok":true}')
            finally:
                self.server.shutdown()
            return
        if not self.server.update_lock.acquire(blocking=False):
            return self.problem(409, "正在检查或下载更新，请稍后重试。")
        try:
            if self.path == "/local/status":
                result = dict(version=updates.version(), supported=updates.supported(),
                              pending=updates.pending())
                if COS_PROXY:
                    result["proxy"] = COS_PROXY["https"]
            elif self.path == "/local/proxy":
                try:
                    value = local_proxy(body.get("url"))
                    write_json(PROXY_FILE, {"url": value})
                    apply_proxy(value)
                    result = dict(ok=True)
                except (ValueError, OSError):
                    return self.problem(400, "无法保存，请填写本机 HTTP 代理端口或留空。")
            elif not updates.supported():
                return self.problem(400, "请使用 Windows x64 正式版。")
            elif self.path == "/local/check":
                result = updates.check()
            elif self.path == "/local/download":
                result = updates.download(body.get("version"))
            else:
                return self.problem(404, "操作不存在。")
        except updates.UpdateError as error:
            return self.problem(502, str(error))
        except OSError:
            return self.problem(500, "无法读写安装目录，请检查权限和磁盘空间。")
        except (ValueError, TypeError, AttributeError, KeyError, SyntaxError, zipfile.BadZipFile, RuntimeError):
            return self.problem(502, "版本信息或安装包损坏，请查看 GitHub 发布说明。")
        finally:
            self.server.update_lock.release()
        self.reply(200, json.dumps(result).encode())

    def dispatch(self, handler):
        with self.server.state_lock:
            if self.server.stopping:
                return self.problem(503, "工作台正在退出。")
            self.server.active += 1
        try:
            handler()
        finally:
            with self.server.state_lock:
                self.server.active -= 1

    def do_POST(self):
        self.dispatch(self.post)

    def post(self):
        if not self.local_request():
            return self.problem(403, "请从本地启动地址打开页面。")
        if self.path.startswith(("/local/", "/library/")):
            return self.local_control()
        if self.path == "/api/cos-upload":
            return self.upload_view()
        if self.path.startswith("/api/tripo/"):
            return self.tripo_request(self.path[len("/api/tripo/"):], "POST")
        if self.path not in ("/api/submit", "/api/query"):
            return self.problem(404, "接口不存在。")
        auth = self.headers.get("Authorization", "")
        if not re.fullmatch(r"Bearer [!-~]{1,4096}", auth):
            return self.problem(400, "请输入有效的 TokenHub API Key。")
        if self.headers.get_content_type() != "application/json":
            return self.problem(415, "请求必须是 JSON。")
        try:
            size = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            return self.problem(400, "请求长度无效。")
        if not 0 < size <= 9_000_000:
            return self.problem(413, "请求过大，请检查图片大小。")
        action = self.path.rsplit("/", 1)[-1]
        req = Request(f"{API}/{action}", self.rfile.read(size), {
            "Authorization": auth,
            "Content-Type": "application/json",
            "Accept": "application/json",
        })
        try:
            try:
                timeout = SUBMIT_TIMEOUT if action == "submit" else QUERY_TIMEOUT
                with UPSTREAM.open(req, timeout=timeout) as response:
                    status, data = response.status, response.read()
            except HTTPError as error:
                with error:
                    status, data = error.code, error.read()
        except (URLError, OSError, HTTPException) as error:
            return self.upstream_failure(error, action)
        self.reply(status, data)

    def tripo_request(self, action, method):
        upload = re.fullmatch(r"files/([a-z]+)", action)
        if method == "GET":
            if action != "account/balance" and not re.fullmatch(r"tasks/[A-Za-z0-9_-]{1,128}", action):
                return self.problem(404, "Tripo 接口不存在。")
        elif action not in TRIPO_TASKS and not (upload and upload[1] in TRIPO_FILES):
            return self.problem(404, "Tripo 接口不存在。")
        auth = self.headers.get("Authorization", "")
        if not re.fullmatch(r"Bearer [!-~]{1,4096}", auth):
            return self.problem(400, "请输入有效的 Tripo API Key。")
        headers = {"Authorization": auth, "Accept": "application/json"}
        body = None
        if method == "POST":
            file_type, limit = TRIPO_FILES[upload[1]] if upload else ("application/json", 1_000_000)
            try:
                size = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                size = 0
            if not 0 < size <= limit:
                return self.problem(413, f"Tripo 请求为空或超过 {limit // 1_000_000} MB。")
            if not upload and self.headers.get_content_type() != file_type:
                return self.problem(415, "Tripo 请求必须是 JSON。")
            body = self.rfile.read(size)
            if len(body) != size:
                return self.problem(400, "Tripo 请求内容不完整。")
            if upload:
                ext = upload[1]
                if ((ext == "png" and not body.startswith(bytes.fromhex("89504e470d0a1a0a")))
                        or (ext == "jpg" and not body.startswith(bytes.fromhex("ffd8ff")))):
                    return self.problem(400, "Tripo 本地图片必须为 JPG 或 PNG。")
                boundary = uuid4().hex
                opening = (f'--{boundary}\r\nContent-Disposition: form-data; name="file"; '
                           f'filename="input.{ext}"\r\nContent-Type: {file_type}\r\n\r\n').encode()
                body = b"".join((opening, body, f"\r\n--{boundary}--\r\n".encode()))
                action = "files"
                file_type = f"multipart/form-data; boundary={boundary}"
            headers["Content-Type"] = file_type
        request = Request(f"{TRIPO_API}/{action}", body, headers, method=method)
        try:
            try:
                with UPSTREAM.open(request, timeout=SUBMIT_TIMEOUT if method == "POST" else QUERY_TIMEOUT) as response:
                    status, data = response.status, response.read(4_000_001)
            except HTTPError as error:
                with error:
                    status, data = error.code, error.read(4_000_001)
        except (URLError, OSError, HTTPException):
            return self.problem(502, "连接 Tripo 失败或超时。如果刚提交了任务，请先在 Tripo 控制台确认是否已创建。")
        if len(data) > 4_000_000:
            return self.problem(502, "Tripo 返回的数据过大。")
        self.reply(status, data)

    def check_tripo(self):
        auth = self.headers.get("Authorization", "")
        if auth and not re.fullmatch(r"Bearer [!-~]{1,4096}", auth):
            return self.problem(400, "请输入有效的 Tripo API Key。")
        headers = {"Accept": "application/json"}
        if auth:
            headers["Authorization"] = auth
        request = Request(f"{TRIPO_API}/account/balance", headers=headers)
        try:
            try:
                with UPSTREAM.open(request, timeout=12) as response:
                    status, raw = response.status, response.read(65_536)
            except HTTPError as error:
                with error:
                    status, raw = error.code, error.read(65_536)
        except (URLError, OSError, HTTPException):
            return self.problem(502, "连接 Tripo 失败或超时，请检查本机网络或代理。")
        try:
            data = json.loads(raw)
        except (ValueError, UnicodeError):
            data = {}
        code = data.get("code") if isinstance(data, dict) else None
        result = "unexpected"
        if status == 200 and auth and type(code) is int and code == 0 and isinstance(data.get("data"), dict):
            result = "authenticated"
        elif status == 401 and code in (2, 1002, "2", "1002"):
            result = "invalid_key" if auth else "reachable"
        elif status == 403 and auth and type(code) is int:
            result = "forbidden"
        self.reply(200, json.dumps({"result": result, "upstream_status": status}).encode())

    def do_GET(self):
        self.dispatch(self.get)

    def get(self):
        if not self.local_request():
            return self.problem(403, "请从本地启动地址打开页面。")
        route = urlsplit(self.path)
        if route.path == "/api/version":
            return self.reply(200, json.dumps(dict(app="hy3d-tokenhub-studio", version=updates.version())).encode())
        if route.path == "/":
            html = APP.read_bytes()
            if sys.platform == "win32":
                html = html.replace(b'<html lang="zh-CN">', b'<html lang="zh-CN" data-dpapi="1">', 1)
            return self.reply(200, html, "text/html; charset=utf-8")
        if route.path.startswith(("/library/", "/viewer/")):
            if (self.headers.get("Sec-Fetch-Site") != "same-origin" and
                    self.headers.get("Origin") != f"http://127.0.0.1:{self.server.server_port}"):
                return self.problem(403, "请从本地工作台访问模型库。")
            if route.path.startswith("/library/"):
                return self.library_get(route)
            try:
                module = viewer_module(route.path[len("/viewer/"):])
            except KeyError:
                return self.problem(404, "预览组件不存在。")
            except OSError:
                return self.problem(502, "无法下载或校验预览组件。")
            mime = "application/wasm" if route.path.endswith(".wasm") else "text/javascript; charset=utf-8"
            return self.reply(200, module, mime)
        if route.path == "/workbench.js":
            return self.reply(200, workbench_source().encode("utf-8"), "text/javascript; charset=utf-8")
        if route.path == "/tripo.js":
            return self.reply(200, APP.with_name(route.path[1:]).read_bytes(), "text/javascript; charset=utf-8")
        if route.path == "/api/check":
            return self.check_connection()
        if route.path == "/api/tripo/check":
            return self.check_tripo()
        if route.path.startswith("/api/tripo/"):
            return self.tripo_request(route.path[len("/api/tripo/"):], "GET")
        if route.path not in ("/asset", "/tripo-asset"):
            return self.problem(404, "页面不存在。")
        tripo = route.path == "/tripo-asset"
        domains = TRIPO_ASSET_DOMAINS if tripo else ASSET_DOMAINS
        provider = "Tripo" if tripo else "腾讯"
        params = parse_qs(route.query)
        source = params.get("url", [""])[0]
        name = params.get("name", ["asset"])[0]
        try:
            url = urlsplit(source)
            host = url.hostname or ""
            trusted = any(host == domain or host.endswith("." + domain) for domain in domains)
            valid = url.scheme == "https" and trusted and url.port in (443, None) and url.username is None
        except ValueError:
            valid = False
        if not valid:
            return self.problem(400, f"此地址不属于受支持的{provider}资产域名，请用原链接下载。")
        try:
            response = UPSTREAM.open(Request(source), timeout=90)
        except (HTTPError, URLError, TimeoutError, OSError):
            return self.problem(502, f"下载失败，{provider}链接可能已过期。")
        with response:
            self.send_response(200)
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Content-Disposition", "attachment; filename*=UTF-8''" + quote(name, safe=""))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            size = response.headers.get("Content-Length", "")
            if size.isdigit():
                self.send_header("Content-Length", size)
            self.end_headers()
            try:
                shutil.copyfileobj(response, self.wfile)
            except (ConnectionError, TimeoutError):
                pass


def main():
    parser = argparse.ArgumentParser(description="Run the local 3D workbench for TokenHub and Tripo.")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--no-browser", action="store_true")
    parser.add_argument("--proxy", help="Optional local HTTP proxy URL for outbound HTTPS requests.")
    args = parser.parse_args()
    if args.proxy:
        try:
            proxy = urlsplit(args.proxy)
            valid = proxy.scheme == "http" and proxy.hostname and proxy.port and not proxy.username
        except ValueError:
            valid = False
        if not valid:
            parser.error("--proxy must be an HTTP proxy URL with a port, e.g. http://127.0.0.1:7890")
        apply_proxy(args.proxy)
    elif PROXY_FILE.exists():
        try:
            apply_proxy(local_proxy(json.loads(PROXY_FILE.read_bytes())["url"]))
        except (ValueError, KeyError, TypeError, OSError):
            print("本机代理配置无效，沿用系统设置。", file=sys.stderr)
    with WorkbenchServer(("127.0.0.1", args.port), AppHandler) as server:
        url = f"http://127.0.0.1:{server.server_port}/"
        if sys.stdout is not None:
            print(f"打开 {url}  ·  Ctrl+C 退出", flush=True)
        if not args.no_browser:
            Timer(0.3, webbrowser.open, args=(url,)).start()
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
