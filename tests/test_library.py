import io
import json
import os
import struct
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase, mock
from urllib.parse import urlsplit

import library as lib

URL = "https://example.myqcloud.com/model.glb?secret=signed"
GLB = struct.pack("<4sIIII", b"glTF", 2, 24, 4, 0x4e4f534a) + b"{}  "


def download(data=GLB):
    response = io.BytesIO(data)
    response.headers = {"Content-Length": str(len(data))}
    response.status = 200
    return response


class Handler(lib.LibraryHandler):
    hy_domains = ("myqcloud.com",)
    tripo_domains = ("cdn.tripo3d.com",)

    def __init__(self):
        self.upstream = mock.Mock()
        self.wfile = io.BytesIO()
        self.headers = {}

    def problem(self, code, message):
        return {"error": code, "message": message}

    def reply(self, code, data):
        return json.loads(data)

    def send_response(self, code):
        self.status = code

    def send_header(self, key, value):
        self.headers[key] = value

    def end_headers(self):
        pass


class LibraryTests(TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.folder = self.root / "我的模型"
        self.config = self.root / "settings"
        patch = mock.patch.multiple(lib, DEFAULT=self.folder, CONFIG=self.config)
        patch.start()
        self.addCleanup(patch.stop)
        self.handler = Handler()
        self.post = self.handler.library_post
        self.fetch = self.handler.upstream.open
        self.fetch.return_value = download()
        self.data = dict(name="原模型.glb", task="job_123", platform="hy3d", url=URL, auto=True)

    def test_native_selection_is_persistent_and_cancel_preserves_settings(self):
        self.assertTrue(self.post("status", {})["auto"])
        other = self.root / "选择的文件夹"
        other.mkdir()
        (other / "local.fbx").write_bytes(b"local")
        (other / "text.txt").write_bytes(b"hidden")
        (other / "nested").mkdir()
        (other / "nested/other.obj").write_bytes(b"nested")
        self.post("settings", {"auto": False, "folder": str(other)})
        self.assertEqual(lib.settings(), (self.folder, False))
        with mock.patch.object(lib, "pick_folder", side_effect=[other, None]):
            self.assertEqual(self.post("browse", {})["items"][0]["name"], "local.fbx")
            self.assertTrue(self.post("browse", {})["cancelled"])
        self.assertEqual(lib.settings(), (other, False))
        self.assertEqual(len(self.post("status", {})["items"]), 1)
        other.rename(self.root / "moved")
        self.assertFalse(self.post("status", {})["available"])
        self.assertFalse(other.exists())

    def test_rename_preview_and_duplicate_with_new_signature(self):
        result = self.post("save", self.data)
        self.assertFalse(result["duplicate"])
        uid = result["item"]["id"]
        updated = self.post("rename", dict(id=uid, name="我的新模型"))
        self.assertEqual(updated["items"][0]["name"], "我的新模型.glb")
        again = self.post("save", dict(self.data, url=URL.replace("signed", "renewed")))
        self.assertTrue(again["duplicate"])
        self.assertEqual(self.fetch.call_count, 1)
        self.assertEqual(again["item"]["name"], "我的新模型.glb")
        for file in self.config.iterdir():
            self.assertNotIn("secret", file.read_text(encoding="utf-8"))
        self.handler.library_get(urlsplit("/library/file/" + again["item"]["id"]))
        self.assertEqual(self.handler.status, 200)
        self.assertEqual(self.handler.headers["Content-Type"], "model/gltf-binary")
        self.assertEqual(self.handler.wfile.getvalue(), GLB)
        self.fetch.return_value = download()
        self.assertTrue(self.post("save", dict(self.data, url=URL.replace("model", "another")))["duplicate"])

    def test_auto_only_glb_and_manual_import(self):
        other = dict(self.data, name="model.fbx", url="https://cdn.tripo3d.com/m.fbx", platform="tripo")
        self.assertTrue(self.post("save", other)["skipped"])
        self.assertTrue(self.post("save", dict(other, name="model.glb"))["skipped"])
        self.post("settings", {"auto": False})
        self.assertTrue(self.post("save", self.data)["skipped"])
        self.fetch.assert_not_called()
        self.fetch.return_value = download(b"FBX")
        saved = self.post("save", dict(other, auto=False))["item"]
        self.assertEqual(saved["platform"], "tripo")
        self.assertEqual((self.folder / saved["name"]).read_bytes(), b"FBX")
        self.assertEqual(self.handler.library_get(urlsplit("/library/file/" + saved["id"]))["error"], 415)

    def test_changing_folder_during_transfer_cancels_the_old_write(self):
        other = self.root / "other"
        other.mkdir()

        def select_while_downloading(*args, **kwargs):
            with mock.patch.object(lib, "pick_folder", return_value=other):
                self.post("browse", {})
            return download()

        self.fetch.side_effect = select_while_downloading
        self.assertTrue(self.post("save", self.data)["skipped"])
        self.assertEqual(list(self.folder.iterdir()), [])
        self.assertEqual(list(other.iterdir()), [])

    def test_unsupported_names_origins_and_ids(self):
        for name in ("../a.glb", r"..\a.glb", "NUL.glb", "a:b.glb", "a.glb ", "a.exe", "a.glb\x00"):
            self.assertEqual(self.post("save", dict(self.data, name=name))["error"], 400)
        for url in ("https://evilmyqcloud.com/m", "http://example.myqcloud.com/m",
                    "https://x@myqcloud.com/m", "https://myqcloud.com:8080/m", "https://cdn.tripo3d.com/m"):
            self.assertEqual(self.post("save", dict(self.data, url=url))["error"], 400)
        self.assertEqual(self.handler.library_get(urlsplit("/library/file/../m.glb"))["error"], 404)
        self.fetch.assert_not_called()

    def test_no_overwrites_and_no_extension_changes(self):
        self.folder.mkdir()
        existing = self.folder / self.data["name"]
        existing.write_bytes(b"existing")
        saved = self.post("save", self.data)["item"]
        self.assertEqual(saved["name"], "原模型 (2).glb")
        for name in (existing.name, "../move.glb", "rename.obj", "NUL"):
            self.assertEqual(self.post("rename", {"id": saved["id"], "name": name})["error"], 400)
        self.assertEqual(existing.read_bytes(), b"existing")

    def test_bad_download_does_not_leave_a_partial_file(self):
        truncated = download()
        truncated.headers["Content-Length"] = "80"
        for response in (download(b"invalid"), truncated):
            self.fetch.return_value = response
            self.assertEqual(self.post("save", self.data)["error"], 400)
            self.assertEqual(list(self.folder.iterdir()), [])
        with mock.patch.object(lib, "MAX_BYTES", 20):
            self.fetch.return_value = download()
            self.assertEqual(self.post("save", self.data)["error"], 400)
            self.assertEqual(list(self.folder.iterdir()), [])

    def test_linked_files_and_directories_not_exposed(self):
        self.folder.mkdir()
        outside = self.root / "outside.glb"
        outside.write_bytes(GLB)
        os.link(outside, self.folder / "hard.glb")
        self.assertFalse(self.post("status", {})["items"])
        try:
            (self.folder / "linked.glb").symlink_to(outside)
            link = self.root / "junction"
            link.symlink_to(self.folder, target_is_directory=True)
        except OSError:
            self.skipTest("Creating symlinks requires Windows developer mode or privileged access")
        self.assertFalse(self.post("status", {})["items"])
        with mock.patch.object(lib, "pick_folder", return_value=link):
            self.assertEqual(self.post("browse", {})["error"], 400)
