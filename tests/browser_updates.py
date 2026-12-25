"""Offline UI tests: install Playwright + Chromium, then python tests/browser_updates.py."""

import json
from pathlib import Path
import shutil
import sys
import unittest
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from bundle import workbench_source

ORIGIN = "http://127.0.0.1:8765"
APP = "hy3d-tokenhub-studio"
# Captured from v1.1.0 with synthetic credentials. Keep independent of the current form defaults.
PROFILE = {
    "app": APP, "version": 3,
    "settings": {
        "key": "example-hy", "cosId": "example-id", "cosKey": "example-cos-key",
        "cosToken": "example-cos-token", "cosBucket": "test-bucket", "cosRegion": "ap-guangzhou",
        "model": "hy-3d-3.6-flash", "generation": "Normal", "mode": "text", "prompt": "蒸汽火车",
        "format": "", "faces": "50000", "polygon": "triangle", "pbr": False, "strict": False,
        "flashStyle": "cartoon", "resolution": "4k", "textureFormat": "png", "seamless": False,
        "lighting": True, "ao": "0", "cropView": "front", "queryModel": "hy-3d-3.6-flash",
        "prefix": "旧模型",
    },
    "tripo": {
        "provider": "tripo", "action": "mesh/decimate", "key": "example-tripo", "prefix": "Tripo-test",
        "drafts": {
            "generation/multiview-to-model": {
                "view_source": "manual", "model": "v3.5-20261108", "texture_quality": "standard",
                "pbr": True, "geometry_quality": "standard", "face_limit": "", "quad": False,
                "smart_low_poly": False, "generate_parts": False, "upscale": False, "model_seed": "",
                "export_uv": True,
            },
            "mesh/decimate": {
                "model": "v4.0", "face_limit": "", "quad": False, "smart_uv": False, "bake": True,
                "part_names": "",
            },
        },
    },
}
HISTORY = [
    {"provider": provider, "id": provider + "-old", "model": model, "type": "", "created": None,
     "updated": updated, "expires": None, "estimate": None, "actual": actual, "expired": False,
     "assets": [{"type": ext, "url": "https://example.invalid/old." + ext}]}
    for provider, model, updated, actual, ext in [
        ("tripo", "H3.5", 1798130090945, 210, "fbx"),
        ("hy", "hy-3d-3.6-flash", 1798130090938, 360, "glb"),
    ]
]
STORAGE = {APP + ".profile": json.dumps(PROFILE), APP + ".history": json.dumps(HISTORY)}


class WorkbenchUpdates(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        driver = sync_playwright().start()
        cls.addClassCleanup(driver.stop)
        cls.browser = driver.chromium.launch(executable_path=shutil.which("chromium"))
        cls.addClassCleanup(cls.browser.close)

    def setUp(self):
        origin = {"origin": ORIGIN, "localStorage": [{"name": k, "value": v} for k, v in STORAGE.items()]}
        ctx = self.browser.new_context(storage_state={"origins": [origin], "cookies": []}, service_workers="block")
        self.addCleanup(ctx.close)
        self.calls = []
        self.errors = []
        self.replies = {
            "/local/status": {"version": "1.2.0", "supported": True, "pending": None},
            "/local/check": {"version": "1.2.0", "latest": "1.3.0", "available": True, "size": 51200,
                             "url": f"https://github.com/yourwjd123/{APP}/releases/tag/v1.3.0"},
            "/local/download": {"pending": "1.3.0"},
            "/local/exit": {"ok": True},
        }
        ctx.route("**/*", self.mock)
        self.page = ctx.new_page()
        self.page.set_default_timeout(4000)
        self.page.on("pageerror", lambda error: self.errors.append(str(error)))

    def mock(self, route):
        request = route.request
        path = urlsplit(request.url).path
        if path.startswith("/viewer/"):
            return route.fulfill(status=503)
        if path == "/library/status":
            return route.fulfill(json={"items": []})
        if request.url.startswith(ORIGIN + "/") and request.method == "GET" and path in (
            "/", "/workbench.js", "/tripo.js", "/updates.js"
        ):
            if path == "/workbench.js":
                return route.fulfill(body=workbench_source(), content_type="text/javascript")
            return route.fulfill(path=ROOT / (path[1:] or "index.html"))
        if request.url == ORIGIN + path and request.method == "POST" and path in self.replies:
            if path.startswith("/local/"):
                self.calls.append((path, request.post_data_json, request.headers.get("authorization")))
            reply = self.replies[path]
            return route.fulfill(status=502 if "error" in reply else 200, json=reply)
        self.errors.append(f"Unexpected {request.method} {path}")
        route.abort()

    def tearDown(self):
        self.assertEqual(self.errors, [])
        self.assertEqual(self.page.evaluate("() => ({...localStorage})"), STORAGE)

    def open_workbench(self):
        self.page.goto(ORIGIN)
        expect(self.page.locator("#appVersion")).to_contain_text(self.replies["/local/status"]["version"])

    def assert_restored(self):
        self.assertEqual(self.page.evaluate("JSON.parse(encodeProfile())"), dict(PROFILE, history=HISTORY))
        expect(self.page.locator("#showTripo")).to_have_attribute("aria-pressed", "true")
        expect(self.page.locator("#historyList .history-entry")).to_have_count(2)

    def test_upgrade_preserves_saved_profile_and_history(self):
        self.open_workbench()
        self.assert_restored()
        self.assertEqual(self.calls, [("/local/status", {}, None)])
        self.page.click("#openSettings")
        self.page.fill("#trPrefix", "unsaved")
        self.page.keyboard.press("Escape")
        self.page.click("#checkUpdates")
        expect(self.page.locator("#downloadUpdate")).to_be_visible()
        self.assertEqual(self.calls[-1], ("/local/check", {}, None))
        self.page.click("#downloadUpdate")
        expect(self.page.locator("#updateMessage")).to_contain_text("Hy3D.exe")
        expect(self.page.locator("#trPrefix")).to_have_value("unsaved")
        self.page.once("dialog", lambda dialog: dialog.dismiss())
        self.page.click("#exitWorkbench")
        self.assertEqual(self.calls[-1], ("/local/download", {"version": "1.3.0"}, None))
        self.page.once("dialog", lambda dialog: dialog.accept())
        self.page.click("#exitWorkbench")
        expect(self.page.locator("#exitedDialog")).to_be_visible()
        self.assertEqual(self.calls[-1], ("/local/exit", {}, None))
        self.replies["/local/status"]["version"] = "1.3.0"
        self.open_workbench()
        self.assert_restored()

    def test_failed_check_can_retry_and_current_version_cannot_download(self):
        self.replies["/local/check"] = {"error": "GitHub unavailable (HTTP 403)"}
        self.open_workbench()
        self.page.click("#checkUpdates")
        expect(self.page.locator("#updateMessage")).to_contain_text("HTTP 403")
        expect(self.page.locator("#manualDownload")).to_be_visible()
        self.page.click("#closeUpdate")
        expect(self.page.locator("#updatePanel")).to_be_hidden()
        self.replies["/local/check"] = {"version": "1.2.0", "latest": "1.2.0", "available": False}
        self.page.click("#checkUpdates")
        expect(self.page.locator("#updateMessage")).to_contain_text("最新")
        expect(self.page.locator("#downloadUpdate")).to_be_hidden()
        self.assert_restored()

    def test_pending_and_unsupported_startup_only_ask_for_local_status(self):
        self.replies["/local/status"]["supported"] = False
        self.open_workbench()
        expect(self.page.locator("#checkUpdates")).to_be_disabled()
        self.replies["/local/status"].update(supported=True, pending="1.3.0")
        self.open_workbench()
        expect(self.page.locator("#checkUpdates")).to_be_disabled()
        expect(self.page.locator("#updateMessage")).to_contain_text("1.3.0")
        self.assertEqual(self.calls, [("/local/status", {}, None)] * 2)
        self.assert_restored()

    def test_failed_download_keeps_workbench_available(self):
        self.replies["/local/download"] = {"error": "更新包校验失败"}
        self.open_workbench()
        self.page.click("#checkUpdates")
        self.page.click("#downloadUpdate")
        expect(self.page.locator("#updateMessage")).to_contain_text("更新包校验失败")
        expect(self.page.locator("#checkUpdates")).to_be_enabled()
        expect(self.page.locator("#exitWorkbench")).to_be_enabled()
        self.assert_restored()

    def test_stale_tab_cannot_silently_overwrite_or_delete_saved_keys(self):
        self.open_workbench()
        self.page.evaluate("localStorage.removeItem('hy3d-tokenhub-studio.profile')")
        self.open_workbench()
        # Simulate another tab saving the original profile after this page loads.
        self.page.evaluate("snapshot => Object.assign(localStorage, snapshot)", STORAGE)
        dialogs = []

        def cancel(dialog):
            dialogs.append(dialog.type)
            dialog.dismiss()

        self.page.on("dialog", cancel)
        self.page.click("#openSettings")
        self.page.click("#saveProfile")
        self.page.click("#forgetProfile")
        self.assertEqual(dialogs, ["confirm", "confirm"])
        self.open_workbench()
        self.assert_restored()

    def test_exit_guard_while_polling(self):
        self.replies["/api/query"] = {"status": "queued"}
        self.open_workbench()
        self.page.click("#showHy")
        self.page.click("#allJobs")
        self.page.fill("#job", "offline-only")
        self.page.click("#query")
        expect(self.page.locator("#stop")).to_be_enabled()
        self.page.keyboard.press("Escape")
        self.page.on("dialog", lambda dialog: dialog.accept())
        self.page.click("#exitWorkbench")
        self.assertEqual(self.calls, [("/local/status", {}, None)])
        self.page.click("#allJobs")
        self.page.click("#stop")


if __name__ == "__main__":
    unittest.main()
