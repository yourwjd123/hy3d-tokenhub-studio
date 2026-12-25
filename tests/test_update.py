import hashlib
import io
import json
from http.client import HTTPConnection
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
from unittest import TestCase, mock
from zipfile import ZipFile

import apply_update as u
import serve


def archive(files):
    buffer = io.BytesIO()
    with ZipFile(buffer, "w") as z:
        for name, data in files.items():
            z.writestr(name, data)
    return buffer.getvalue()


def metadata(content):
    return dict(latest="1.10.0", digest=hashlib.sha256(content).hexdigest(), size=len(content))


class UpdateTests(TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        patch = mock.patch.object(u, "ROOT", self.root)
        patch.start()
        self.addCleanup(patch.stop)
        self.old = {name: b"old" for name in u.FILES}
        self.old.update({"VERSION": b"1.2.0", "profile.json": b"private", ".venv/marker": b"keep"})
        for name, data in self.old.items():
            (self.root / name).parent.mkdir(exist_ok=True)
            (self.root / name).write_bytes(data)
        exe = bytearray(256)
        exe[0:2] = b"MZ"
        exe[60] = 64
        exe[64:70] = b"PE\0\0\x64\x86"
        exe[88:90] = b"\x0b\x02"
        exe[156] = 2
        self.new = {name: b"# new" for name in u.FILES}
        self.new.update({"VERSION": b"1.10.0", "Hy3D.exe": bytes(exe)})
        self.zip = archive(self.new)
        self.info = dict(tag_name="v1.10.0", draft=False, prerelease=False, assets=[dict(
            name=u.PACKAGE, size=len(self.zip), digest="sha256:" + metadata(self.zip)["digest"])])

    def stage(self):
        with mock.patch.object(u, "fetch", side_effect=[json.dumps(self.info), self.zip]) as fetch:
            self.assertEqual(u.download("1.10.0"), {"pending": "1.10.0"})
            self.assertEqual(fetch.call_args_list, [
                mock.call(u.LATEST, 1024 * 1024),
                mock.call(f"https://github.com/{u.REPO}/releases/download/v1.10.0/{u.PACKAGE}", len(self.zip))])
        self.assertEqual(u.pending(), "1.10.0")

    def verify(self, expected):
        for name, content in expected.items():
            self.assertEqual((self.root / name).read_bytes(), content, name)
        self.assertIsNone(u.pending())
        self.assertFalse((self.root / ".update/transaction.json").exists())

    def test_upgrade_only_replaces_program(self):
        self.stage()
        self.assertEqual(u.apply(), 0)
        self.verify({**self.old, **self.new})
        self.assertEqual((self.root / ".update/previous/VERSION").read_bytes(), b"1.2.0")

    def test_corrupt_staged_payload(self):
        self.stage()
        (self.root / ".update/pending.zip").write_bytes(self.zip[::-1])
        self.assertEqual(u.apply(), 1)
        self.verify(self.old)

    def test_403_uses_public_release_manifest(self):
        from urllib.error import HTTPError
        with mock.patch.object(u, "build_opener") as build:
            opener = build.return_value
            def response(data):
                r = mock.MagicMock()
                r.__enter__.return_value.read.return_value = data
                return r
            forbidden = lambda: HTTPError(u.LATEST, 403, "Forbidden", {}, None)
            opener.open.side_effect = [forbidden(), response(json.dumps(self.info).encode()),
                                       forbidden(), response(json.dumps(self.info).encode()), response(self.zip)]
            self.assertTrue(u.check()["available"])
            self.assertEqual(u.download("1.10.0"), dict(pending="1.10.0"))
            self.assertEqual([call.args[0].full_url for call in opener.open.call_args_list[:4]],
                             [u.LATEST, u.FALLBACK] * 2)
        self.assertEqual(u.apply(), 0)
        self.verify({**self.old, **self.new})

    def test_fallback_still_requires_digest_and_rejects_corruption(self):
        with mock.patch.object(u, "fetch", side_effect=[u.UpdateError("403"), json.dumps(self.info), self.zip[::-1]]):
            with self.assertRaises(u.UpdateError):
                u.download("1.10.0")
        self.verify(self.old)

    def test_asset_api_fallback(self):
        self.info["assets"][0]["id"] = 123
        with mock.patch.object(u, "fetch", side_effect=[json.dumps(self.info), u.UpdateError("403"), self.zip]) as fetch:
            u.download("1.10.0")
            self.assertEqual(fetch.call_args.args[0], f"https://api.github.com/repos/{u.REPO}/releases/assets/123")

    def test_locked_file_rolls_back(self):
        self.stage()
        write = u.write

        def locked(path, data):
            if path == self.root / "tripo.js":
                raise PermissionError
            write(path, data)

        with mock.patch.object(u, "write", side_effect=locked):
            self.assertEqual(u.apply(), 1)
        self.verify(self.old)

    def test_interrupted_install_recovered_on_next_launch(self):
        self.stage()
        write = u.write

        def interrupted(path, data):
            if path == self.root / "VERSION":
                raise KeyboardInterrupt
            write(path, data)

        with mock.patch.object(u, "write", side_effect=interrupted), self.assertRaises(KeyboardInterrupt):
            u.apply()
        self.assertTrue((self.root / ".update/transaction.json").exists())
        self.assertEqual(u.apply(), 1)
        self.verify(self.old)

    def test_wrong_asset_invalid_digest_or_changed_release_refused(self):
        for change in [dict(name="win-arm64.zip"), dict(digest=None), dict(size=u.LIMIT + 1)]:
            release = dict(self.info, assets=[dict(self.info["assets"][0], **change)])
            with mock.patch.object(u, "fetch", return_value=json.dumps(release)), self.assertRaises(u.UpdateError):
                u.check()
        with mock.patch.object(u, "fetch", return_value=json.dumps(self.info)), self.assertRaises(u.UpdateError):
            u.download("1.9.0")
        self.verify(self.old)

    def test_not_newer_and_non_release(self):
        for tag in ["v1.2.0", "v1.1.8"]:
            with mock.patch.object(u, "fetch", return_value=json.dumps(dict(self.info, tag_name=tag))):
                self.assertFalse(u.check()["available"])
        for change in [dict(tag_name="v2.0.0-beta"), dict(draft=True), dict(prerelease=True)]:
            with mock.patch.object(u, "fetch", return_value=json.dumps(dict(self.info, **change))), self.assertRaises(u.UpdateError):
                u.check()

    def test_reject_custom_paths_wrong_platform_and_version(self):
        for bad in [{"../profile.json": "x"}, {"Hy3D.exe": b"other"}, {"VERSION": b"2.0.0"}]:
            content = archive({**self.new, **bad})
            with self.assertRaises(u.UpdateError):
                u.unpack(content, metadata(content))
        self.verify(self.old)


class ServerTests(TestCase):
    def setUp(self):
        self.server = serve.WorkbenchServer(("127.0.0.1", 0), serve.AppHandler)
        self.addCleanup(self.server.server_close)
        self.thread = Thread(target=self.server.serve_forever, args=(0.02,))
        self.thread.start()
        self.addCleanup(self.server.shutdown)
        self.headers = {"Origin": f"http://127.0.0.1:{self.server.server_port}", "Content-Type": "application/json"}

    def call(self, action, headers=None):
        conn = HTTPConnection(*self.server.server_address, timeout=3)
        try:
            conn.request("POST", "/local/" + action, "{}", headers if headers is not None else self.headers)
            response = conn.getresponse()
            return response.status, json.loads(response.read())
        finally:
            conn.close()

    def test_proxy_form_accepts_only_local_http_ports(self):
        self.assertEqual(serve.local_proxy("http://127.0.0.1:7890/"), "http://127.0.0.1:7890")
        self.assertEqual(serve.local_proxy(""), "")
        for invalid in [None, "http://localhost:99999", "http://localhost:0",
                        "http://example.com:7890", "http://user:pass@localhost:7890"]:
            with self.assertRaises(ValueError):
                serve.local_proxy(invalid)

    def test_status_exit_and_origin(self):
        with mock.patch.object(u, "fetch", side_effect=AssertionError):
            for invalid in [{}, {"Content-Type": "application/json"}, dict(self.headers, Origin="https://example.org"),
                            dict(self.headers, Host="example.org"), {**self.headers, "Content-Type": "text/plain"}]:
                self.assertEqual(self.call("exit", invalid)[0], 403)
            self.assertEqual(self.call("status")[1]["version"], u.version())
            with mock.patch.object(u, "supported", return_value=False):
                self.assertEqual(self.call("download")[0], 400)
            self.server.active = 1
            self.assertEqual(self.call("exit")[0], 409)
            self.server.active = 0
            self.assertEqual(self.call("exit"), (200, {"ok": True}))
            self.thread.join(timeout=2)
            self.assertFalse(self.thread.is_alive())
