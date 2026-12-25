"""Offline price table and billing tests. Run with python tests/browser_pricing.py."""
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


class PricingUI(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        driver = sync_playwright().start()
        cls.addClassCleanup(driver.stop)
        cls.browser = driver.chromium.launch(executable_path=shutil.which("chromium"))
        cls.addClassCleanup(cls.browser.close)

    def setUp(self):
        self.table = json.loads((ROOT / "pricing.json").read_text("utf-8"))
        self.requests, self.errors = [], []
        self.page = self.browser.new_page(service_workers="block", timezone_id="Asia/Shanghai")
        self.addCleanup(self.page.close)
        self.page.set_default_timeout(4000)
        self.page.on("pageerror", lambda error: self.errors.append(str(error)))
        self.page.route("**/*", self.mock)
        self.page.goto(ORIGIN)
        self.page.click("#showPricing")

    def tearDown(self):
        self.assertEqual(self.errors, [])

    def mock(self, route):
        request = route.request
        path = urlsplit(request.url).path
        if path.startswith("/viewer/"):
            return route.fulfill(status=503)
        if path == "/library/status":
            return route.fulfill(json={"items": []})
        if request.url.startswith(ORIGIN + "/"):
            if path in ("/", "/tripo.js"):
                return route.fulfill(path=ROOT / (path[1:] or "index.html"))
            if path == "/workbench.js":
                return route.fulfill(body=workbench_source(), content_type="text/javascript")
            if path == "/local/status":
                return route.fulfill(json={"supported": True, "version": "1.3.0", "pending": None})
            if request.url == ORIGIN + "/local/pricing" and request.method == "POST":
                self.requests.append((request.post_data_json, request.headers.get("authorization")))
                return route.fulfill(json=self.table)
        self.errors.append(request.url)
        route.abort()

    def test_independent_update_refreshes_both_quotes_and_persists(self):
        page = self.page
        self.assertEqual(self.requests, [])
        page.select_option("#model", "hy-3d-3.6")
        page.click('[data-res="4k"]')
        page.click("#showPricing")
        self.table["hy"]["hy-3d-3.6"]["4k"]["image"] = 80
        self.table["hy"]["centPerCredit"] = 10
        self.table["tripo"]["models"]["v3.5-20261108"]["multiview"] = 40
        self.table["tripo"]["texture"]["standard"] = 10
        self.table["tripo"]["centPerCredit"] = 8
        page.click("#syncPricing")
        expect(page.locator("#pricingStatus")).to_contain_text("已应用")
        self.assertEqual(self.requests, [({}, None)])
        expect(page.locator("#hyQuote")).to_contain_text("¥8.00")
        expect(page.locator("#trQuote")).to_contain_text("¥4.00")
        page.reload()
        page.click("#showPricing")
        expect(page.locator("#trTotal")).to_contain_text("¥4.00")
        self.assertEqual(len(self.requests), 1)
        with page.expect_download() as download:
            page.click("#exportPricing")
        self.assertEqual(json.loads(download.value.path().read_bytes()), self.table)
        page.click("#resetPricing")
        expect(page.locator("#pricingVersion")).to_contain_text("内置")
        self.assertIsNone(page.evaluate("localStorage.getItem(RATE_KEY)"))

    def test_import_validated_atomically(self):
        page = self.page
        self.table["tripo"]["decimate"]["v4.0"] = 49
        page.set_input_files("#pricingFile", {"name": "pricing.json", "mimeType": "application/json",
                                               "buffer": json.dumps(self.table).encode()})
        expect(page.locator("#pricingStatus")).to_contain_text("已应用")
        self.assertEqual(page.evaluate("trPrice('mesh/decimate',{model:'v4.0'})[0][1]"), 49)
        self.table["tripo"]["decimate"]["v4.0"] = -1
        page.click("#syncPricing")
        expect(page.locator("#pricingStatus")).to_contain_text("无效")
        self.assertEqual(page.evaluate("JSON.parse(localStorage.getItem(RATE_KEY)).tripo.decimate['v4.0']"), 49)
        self.assertEqual(page.evaluate("trPrice('mesh/decimate',{model:'v4.0'})[0][1]"), 49)

    def test_bill_dedup_grouping_dates_and_manual_paid_amount(self):
        page = self.page
        page.evaluate("""() => {
          const created = Date.parse('2026-12-10T15:58:00Z');
          const row = {provider:"tripo",id:"same-id",model:"H3.5",created,estimate:300};
          recordCost({...row,token:"not-stored",assets:[{url:"https://example.invalid/model"}]});
          recordCost({provider:"hy",id:"same-id",model:"hy-3d-3.6",estimate:540,created:created+180000});
          taskHistory.record({...row,actual:tripoCostCents({cost_amount:"2.78"})});
          recordCost({...row,actual:278});
          recordCost({...row,id:"free",actual:0});
          recordCost({...row,id:"unknown",estimate:null,actual:tripoCostCents({credits_consumed:10})});
        }""")
        expect(page.locator("#costSummary")).to_have_text("4 笔 · 已知实付 ¥2.78（2 笔） · 仅估价 ¥5.40（1 笔） · 金额未知 1 笔")
        stored = page.evaluate("localStorage.getItem(COST_KEY)")
        self.assertNotIn("not-stored", stored)
        self.assertNotIn("example.invalid", stored)
        page.select_option("#costGroup", "date")
        expect(page.locator("#costGroups .asset")).to_have_count(2)
        page.fill("#costFrom", "2026-12-11")
        expect(page.locator("#costSummary")).to_contain_text("1 笔 · 已知实付 —")
        page.select_option("#costProvider", "hy")
        page.select_option("#costModel", "hy-3d-3.6")
        page.click("#pricingPanel summary")
        page.once("dialog", lambda dialog: dialog.accept("4.01"))
        page.click("#costItems button")
        expect(page.locator("#costSummary")).to_contain_text("已知实付 ¥4.01")
        page.reload()
        page.click("#showPricing")
        expect(page.locator("#costSummary")).to_contain_text("已知实付 ¥6.79")
        page.select_option("#costGroup", "model")
        expect(page.locator("#costGroups")).to_contain_text("混元 · hy-3d-3.6")
        page.select_option("#costProvider", "tripo")
        expect(page.locator("#costSummary")).to_contain_text("3 笔 · 已知实付 ¥2.78")


if __name__ == "__main__":
    unittest.main()
