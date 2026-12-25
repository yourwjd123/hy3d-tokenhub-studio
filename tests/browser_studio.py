"""Profile UI, provider presets and query-only recovery. Windows smoke tests use real DPAPI."""
import json
import shutil
import unittest
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from browser_updates import APP, ORIGIN, PROFILE, ROOT, STORAGE, workbench_source


class Studio(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        driver = sync_playwright().start()
        cls.addClassCleanup(driver.stop)
        cls.browser = driver.chromium.launch(executable_path=shutil.which("chromium"))
        cls.addClassCleanup(cls.browser.close)

    def setUp(self):
        self.vault = {}
        self.errors = []
        self.queries = []
        self.saves = []
        self.unavailable = False
        state = {"origins": [{"origin": ORIGIN, "localStorage": [{"name": k, "value": v}
                 for k, v in STORAGE.items()]}], "cookies": []}
        self.page = self.browser.new_page(storage_state=state)
        self.addCleanup(self.page.close)
        self.page.set_default_timeout(5000)
        self.page.on("pageerror", lambda err: self.errors.append(str(err)))
        self.page.route("**/*", self.handle)

    def handle(self, route):
        req = route.request
        path = urlsplit(req.url).path
        if path.startswith("/viewer/"):
            return route.fulfill(status=503)
        if path == "/library/status":
            return route.fulfill(json={"items": []})
        if not req.url.startswith(ORIGIN + "/"):
            self.errors.append(req.url)
            return route.abort()
        if path == "/":
            html = (ROOT / "index.html").read_text("utf-8").replace("<html ", '<html data-dpapi="1" ')
            return route.fulfill(body=html, content_type="text/html; charset=utf-8")
        if path == "/workbench.js":
            return route.fulfill(body=workbench_source(), content_type="text/javascript")
        if path == "/tripo.js":
            return route.fulfill(path=ROOT / "tripo.js")
        if path == "/local/status":
            return route.fulfill(json=dict(version="1.3.0", supported=True))
        if path in ("/local/protect", "/local/unprotect"):
            if self.unavailable:
                return route.fulfill(status=400, json={"message": "unavailable"})
            value = req.post_data_json["value"]
            if path == "/local/protect":
                name = "opaque-" + str(len(self.vault))
                self.vault[name] = value
                return route.fulfill(json={"value": name})
            return route.fulfill(json={"value": self.vault[value]})
        if path == "/api/query":
            self.queries.append(req.post_data_json)
            return route.fulfill(json={"status": "completed", "data": [
                {"type": ext, "url": "https://example.myqcloud.com/asset."+ext} for ext in ["glb","obj","fbx"]]})
        if path == "/api/tripo/tasks/tr1" and req.method == "GET":
            self.queries.append("tr1")
            return route.fulfill(json={"code": 0, "data": {"status": "success", "cost_amount": "1.23",
                "output": {"model_url": "https://cdn.tripo3d.com/file.glb"}}})
        if path == "/library/save":
            self.saves.append(req.post_data_json)
            return route.fulfill(json={"duplicate": True, "item": {"name": req.post_data_json["name"]}})
        self.errors.append(path)
        route.abort()

    def open(self):
        self.page.goto(ORIGIN)
        expect(self.page.locator("#appVersion")).to_have_text("v1.3.0")

    def tearDown(self):
        self.assertEqual(self.errors, [])

    def test_migration_roundtrip(self):
        self.open()
        page = self.page
        stored = page.evaluate("localStorage.getItem(profileStorageKey)")
        self.assertNotIn("example-", stored)
        self.assertEqual(json.loads(self.vault[json.loads(stored)["data"]]), PROFILE)
        page.click("#openSettings")
        page.fill("#trPrefix", "改名")
        page.click("#saveProfile")
        expect(page.locator("#profileStatus")).to_contain_text("加密保存")
        self.open()
        expect(page.locator("#trPrefix")).to_have_value("改名")
        self.assertEqual(page.input_value("#key"), "example-hy")
        self.assertEqual(page.input_value("#trKey"), "example-tripo")
        self.assertEqual(page.input_value("#cosKey"), "example-cos-key")
        self.assertEqual(page.evaluate("JSON.parse(localStorage.getItem(TASK_HISTORY_KEY))"), json.loads(STORAGE[APP+".history"]))

    def test_failed_encryption_preserves_original(self):
        self.unavailable = True
        self.open()
        self.page.click("#openSettings")
        self.page.click("#saveProfile")
        expect(self.page.locator("#profileStatus")).to_contain_text("未覆盖")
        self.assertEqual(self.page.evaluate("localStorage.getItem(profileStorageKey)"), STORAGE[APP+".profile"])

    def test_presets_never_capture_or_change_credentials(self):
        self.open()
        p = self.page
        p.click("#presets summary")
        p.fill("#presetName", "Tripo 重拓扑")
        p.click("#addPreset")
        p.select_option("#trAction", "generation/text-to-model")
        p.click("#openSettings")
        p.fill("#trKey", "other-key")
        p.keyboard.press("Escape")
        p.click("#presets summary")
        p.click("#usePreset")
        expect(p.locator("#trAction")).to_have_value("mesh/decimate")
        expect(p.locator("#trKey")).to_have_value("other-key")
        p.click("#showHy")
        p.click("#presets summary")
        p.fill("#presetName", "国风")
        p.click("#addPreset")
        p.select_option("#model", "hy-3d-3.0")
        p.click("#openSettings")
        p.fill("#key", "new-token")
        p.keyboard.press("Escape")
        p.click("#presets summary")
        p.click("#usePreset")
        expect(p.locator("#model")).to_have_value("hy-3d-3.6-flash")
        expect(p.locator("#key")).to_have_value("new-token")
        stored = p.evaluate("localStorage.getItem(presetKey)")
        for private in ("example-", "other-key", "new-token", "cosKey"):
            self.assertNotIn(private, stored)
        self.open()
        self.assertEqual(p.locator("#presetList option").count(), 2)

    def test_recovery_only_queries_existing_ids_and_saves_glb(self):
        self.open()
        p = self.page
        p.evaluate("""() => {
          pendingTasks.track("hy","hy1",{model:"hy-3d-3.6",estimate:540});
          pendingTasks.track("tripo","tr1",{model:"P2",estimate:130});
        }""")
        self.open()
        p.wait_for_function("!Object.keys(localStorage).some(k=>k.includes('.task.')) && !isLibrarySaving()")
        self.assertCountEqual(self.queries, [{"model":"hy-3d-3.6","id":"hy1"},"tr1"])
        self.assertCountEqual([s["task"] for s in self.saves], ["hy1", "tr1"])
        self.assertTrue(all(s["auto"] and s["name"].endswith(".glb") for s in self.saves))
        self.assertEqual(p.evaluate("taskHistory.export().length"), 4)
        self.assertEqual(p.evaluate("readCosts().get('tripo:tr1').actual"), 123)
        self.open()
        self.assertEqual(len(self.queries), 2)


if __name__ == "__main__":
    unittest.main()
