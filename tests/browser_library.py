"""Run offline with Playwright Chromium. Set HY3D_VIEWER_DIR to test cached Three.js modules too."""
import json
import os
from pathlib import Path
import shutil
import struct
import sys
import unittest
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from bundle import workbench_source

ORIGIN = "http://127.0.0.1:8765"
CACHE = os.getenv("HY3D_VIEWER_DIR")


def triangle(uri=None):
    data = struct.pack("<9f", -1, 0, 0, 1, 0, 0, 0, 1, 0)
    doc = {"asset": {"version": "2.0"}, "scene": 0, "scenes": [{"nodes": [0]}],
           "nodes": [{"mesh": 0}], "meshes": [{"primitives": [{"attributes": {"POSITION": 0}}]}],
           "accessors": [{"bufferView": 0, "componentType": 5126, "count": 3, "type": "VEC3",
                          "min": [-1, 0, 0], "max": [1, 1, 0]}],
           "bufferViews": [{"buffer": 0, "byteLength": len(data)}], "buffers": [{"byteLength": len(data)}]}
    if uri:
        doc["buffers"][0]["uri"] = uri
    text = json.dumps(doc).encode()
    text += b" " * (-len(text) % 4)
    return (struct.pack("<4sIII4s", b"glTF", 2, 28 + len(text) + len(data), len(text), b"JSON")
            + text + struct.pack("<I4s", len(data), b"BIN\0") + data)


class LibraryUI(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        driver = sync_playwright().start()
        cls.addClassCleanup(driver.stop)
        cls.browser = driver.chromium.launch(executable_path=shutil.which("chromium"),
                                              args=["--enable-unsafe-swiftshader"])
        cls.addClassCleanup(cls.browser.close)

    def setUp(self):
        self.errors, self.saves, self.files = [], [], []
        self.state = {"folder": "D:/Models", "auto": True, "available": True, "items": [
            {"id": idx, "size": 12345, "name": name, "platform": "local", "task": "", "modified": 1710093000}
            for idx, name in [("1", "飞船.fbx"), ("2", "车.obj")]]}
        self.page = self.browser.new_page()
        self.addCleanup(self.page.close)
        self.page.set_default_timeout(5000)
        self.page.on("pageerror", lambda error: self.errors.append(str(error)))
        self.page.route("**/*", self.mock)
        self.page.goto(ORIGIN)

    def tearDown(self):
        self.assertEqual(self.errors, [])

    def mock(self, route):
        request = route.request
        path = urlsplit(request.url).path
        if path.startswith("/viewer/") and not CACHE:
            return route.fulfill(status=503)
        if request.url == "https://example.invalid/view.jpg":
            return route.fulfill(status=404)
        if request.url.startswith(ORIGIN + "/"):
            if path in ("/", "/tripo.js"):
                return route.fulfill(path=ROOT / (path[1:] or "index.html"))
            if path == "/workbench.js":
                return route.fulfill(body=workbench_source(), content_type="text/javascript")
            if path == "/local/status":
                return route.fulfill(json={"supported": True, "version": "1.4.1", "pending": None})
            if path.startswith("/viewer/") and CACHE:
                return route.fulfill(path=Path(CACHE) / Path(path).name, content_type="text/javascript")
            if path.startswith("/library/file/"):
                self.files.append(path)
                body = triangle("https://example.invalid/model.bin" if path.endswith("/bad") else None)
                return route.fulfill(body=body, content_type="model/gltf-binary")
            if path.startswith("/library/") and request.method == "POST":
                data = request.post_data_json
                self.assertNotIn("authorization", request.headers)
                if path == "/library/settings":
                    self.state.update(auto=data["auto"])
                elif path == "/library/browse":
                    self.state.update(folder="D:/新模型")
                elif path == "/library/rename":
                    if data["name"] == "已占用.fbx":
                        return route.fulfill(status=400, json={"message": "同名文件"})
                    item = next(item for item in self.state["items"] if item["id"] == data["id"])
                    item.update(name=data["name"], id="new")
                elif path == "/library/save":
                    self.saves.append(data)
                    return route.fulfill(json={"item": {"name": data["name"]}, "duplicate": False})
                elif path != "/library/status":
                    self.errors.append(path)
                return route.fulfill(json=self.state)
        self.errors.append(request.url)
        route.abort()

    @unittest.skipUnless(CACHE, "Requires the verified Three.js cache")
    def test_bounded_wheel_zoom_on_stage_and_library(self):
        p = self.page
        expect(p.locator("#stageFaces")).to_contain_text("顶点", timeout=15000)
        # Observe the actual OrbitControls distances without exposing a production test hook.
        p.evaluate("""async () => {
          const {OrbitControls} = await import('/viewer/addons/controls/OrbitControls.js');
          const dispatch = OrbitControls.prototype.dispatchEvent;
          OrbitControls.prototype.dispatchEvent = function(event) {
            this.domElement.testControls = this;
            return dispatch.call(this,event);
          };
        }""")
        self.state["items"][0].update(name="triangle.glb")
        p.click("#showLibrary")
        expect(p.locator("#libFaces")).to_contain_text("1 个三角面", timeout=12000)
        for prefix in ["lib", "stage"]:
            if prefix == "stage":
                p.click("#libOpen")
                expect(p.locator("#stageFaces")).to_contain_text("面数    1")
            canvas = p.locator("#"+prefix+"Scene canvas")
            for ratio in [.8, 1, 1.25, 2]:
                p.evaluate("n => Object.defineProperty(window,'devicePixelRatio',{configurable:true,value:n})", ratio)
                distances = canvas.evaluate("""el => {
                  const c = el.testControls, start = c.getDistance();
                  return [[-100,0],[100,0],[12000,0],[-12000,0],[3,1],[-1,2],[1,0]].map(([deltaY,deltaMode]) => {
                    const event = new WheelEvent("wheel",{deltaY,deltaMode,cancelable:true});
                    if (el.dispatchEvent(event)) throw new Error("wheel event not handled");
                    return c.getDistance()/start;
                  });
                }""")
                for actual, expected in zip(distances, [1/1.03,1,1.03,1,1.03,1,1.03**.01]):
                    self.assertAlmostEqual(actual, expected, places=6)
                p.click("#"+prefix+"Reset")

    def test_multiview_files_links_and_crop_fold_independently(self):
        p = self.page
        p.set_viewport_size({"width": 1280, "height": 640})
        p.click('[data-mode="localMulti"]')
        p.set_input_files("#local-front", {"name": "front.png", "mimeType": "image/png", "buffer": b"test"})
        p.set_input_files("#local-top", {"name": "top.png", "mimeType": "image/png", "buffer": b"test"})
        p.click("#viewFiles summary")
        expect(p.locator("#viewFileCount")).to_have_text("2 / 8")
        expect(p.locator("#local-front")).to_be_hidden()
        self.assertEqual(p.evaluate("hySubmissionInputs().views.map(v => v.file.name)"), ["front.png","top.png"])
        p.click("#cropTools summary")
        expect(p.locator("#cropSource")).to_be_visible()
        expect(p.locator("#local-front")).to_be_hidden()
        p.click("#cropTools summary")
        p.click("#urlMode")
        p.fill("#imageUrl", "https://example.invalid/view.jpg")
        p.fill("#view-left", "https://example.invalid/view.jpg")
        p.click("#multiField summary")
        expect(p.locator("#imageUrl")).to_be_hidden()
        expect(p.locator("#view-left")).to_be_hidden()
        expect(p.locator("#hyLinkCount")).to_have_text("2 / 8")
        self.assertEqual(p.evaluate("hySubmissionInputs().views.length"), 2)
        p.click('[data-mode="file"]')
        p.click("#urlMode")
        expect(p.locator("#imageUrl")).to_be_visible()
        expect(p.locator("#imageUrl")).to_have_value("https://example.invalid/view.jpg")
        p.click("#showTripo")
        expect(p.locator("#viewFileCount")).to_have_text("1 / 4")
        p.click("#viewFiles summary")
        expect(p.locator("#local-front")).to_be_visible()
        expect(p.locator("#local-top")).to_be_hidden()
        self.assertEqual(p.eval_on_selector("#local-front", "e => e.files[0].name"), "front.png")
        p.click("#viewFiles summary")
        p.click("#trLinks summary")
        p.fill("#tr-link-left", "https://example.invalid/view.jpg")
        p.click("#trLinks summary")
        expect(p.locator("#trLinkCount")).to_have_text("1 / 4")
        expect(p.locator("#tr-link-left")).to_be_hidden()
        expect(p.locator("#trSubmitPreview .submission-item")).to_have_count(2)
        p.select_option("#tr-view_source", "task")
        expect(p.locator("#trLinks")).to_be_hidden()
        expect(p.locator("#viewFiles")).to_be_hidden()
        p.select_option("#tr-view_source", "manual")
        p.click("#trLinks summary")
        expect(p.locator("#tr-link-left")).to_have_value("https://example.invalid/view.jpg")
        p.click("#showHy")
        p.click('[data-mode="localMulti"]')
        p.click("#viewFiles summary")
        expect(p.locator("#local-top")).to_be_visible()
        expect(p.locator("#viewFileCount")).to_have_text("2 / 8")

    def test_provider_links_stay_at_bottom(self):
        p = self.page
        p.set_viewport_size({"width": 1024, "height": 580})
        links = p.locator("footer a")
        expect(links).to_have_count(2)
        for i, url in enumerate(["https://console.cloud.tencent.com/tokenhub",
                                 "https://developers.tripo3d.com/zh"]):
            expect(links.nth(i)).to_have_attribute("href", url)
            expect(links.nth(i)).to_have_attribute("target", "_blank")
        for action in ["showHy", "showTripo", "collapseTasks", "showLibrary", "showPricing", "expandTasks"]:
            p.click("#"+action)
            p.locator(".form-body:visible").evaluate("el => el.scrollTop = el.scrollHeight")
            footer = p.locator("footer").bounding_box()
            self.assertEqual(footer["y"] + footer["height"], 580)
            self.assertLessEqual(footer["height"], 24)
            for i in range(2):
                expect(links.nth(i)).to_be_in_viewport(ratio=1)
                links.nth(i).click(trial=True)

    def test_layout_reclaims_space_and_remembers_state(self):
        p = self.page
        for width, height in [(1366, 768), (1920, 1080), (1280, 620)]:
            p.set_viewport_size({"width": width, "height": height})
            left = p.locator("#generationPanel").bounding_box()
            stage = p.locator("#stage").bounding_box()
            right = p.locator("#rightPane").bounding_box()
            p.click("#collapseTasks")
            expect(p.locator("#rightPane")).to_be_hidden()
            self.assertEqual(p.locator("#generationPanel").bounding_box(), left)
            expanded = p.locator("#stage").bounding_box()
            self.assertAlmostEqual(expanded["width"], stage["width"]+right["width"], delta=1)
            self.assertLessEqual(p.locator("#submit").bounding_box()["y"]+40, height)
            self.assertFalse(p.evaluate("document.body.scrollWidth>innerWidth || document.body.scrollHeight>innerHeight"))
            p.click("#expandTasks")
            self.assertEqual(p.locator("#stage").bounding_box(), stage)
        p.click("#showLibrary")
        p.click("#collapseTasks")
        expect(p.locator("#generationPanel")).to_be_visible()
        p.click("#showPricing")
        expect(p.locator("#expandTasks")).to_be_visible()
        p.reload()
        expect(p.locator("#rightPane")).to_be_hidden()
        p.click("#expandTasks")
        expect(p.locator("#rightPane")).to_be_visible()

    def test_submit_once_and_review_provider_results(self):
        p = self.page
        calls = []

        def complete(route):
            calls.append(route.request.post_data_json)
            route.fulfill(json={"id": "task-01", "status": "completed", "data": [
                {"type": ext, "url": "https://example.myqcloud.com/lion."+ext}
                for ext in ["glb", "obj", "fbx"]]})

        p.route(ORIGIN+"/api/submit", complete)
        p.click("#openSettings")
        p.fill("#key", "test-token")
        p.keyboard.press("Escape")
        p.click('[data-mode="text"]')
        p.fill("#prompt", "醒狮")
        p.click("#submit")
        expect(p.locator("#jobList .job")).to_have_count(1)
        p.click("#jobList .job")
        expect(p.locator("#assets .asset")).to_have_count(3)
        self.assertEqual(len(calls), 1)
        self.assertEqual(calls[0]["prompt"], "醒狮")
        self.assertEqual(calls[0]["tex_res"], "2k")
        self.assertEqual(len(self.saves), 1)
        self.assertTrue(self.saves[0]["name"].endswith(".glb"))

    def test_input_preview_provider_and_missing_key(self):
        p = self.page
        p.click('[data-mode="text"]')
        p.fill("#prompt", "青铜瑞狮")
        expect(p.locator("#draftPane")).to_be_visible()
        expect(p.locator("#hySubmitPreview")).to_contain_text("青铜瑞狮")
        p.click("#switchView")
        expect(p.locator("#draftPane")).to_be_hidden()
        p.click('[data-mode="file"]')
        p.click("#urlMode")
        expect(p.locator("#imageUrl")).to_be_visible()
        p.click("#urlMode")
        p.click('[data-mode="localMulti"]')
        expect(p.locator("#local-front")).to_be_visible()
        p.click("#showTripo")
        expect(p.locator("#trAction")).to_be_visible()
        p.click("#showHy")
        p.click('[data-mode="file"]')
        p.click("#submit")
        expect(p.locator("#settingsDialog")).to_be_visible()
        expect(p.locator("#key")).to_be_focused()

    @unittest.skipUnless(CACHE, "Requires the local verified Three.js cache")
    def test_stage_history_rename_filters_and_display_modes(self):
        p = self.page
        expect(p.locator("#stageFaces")).to_contain_text("顶点", timeout=15000)
        for mode in ("white", "wire", "original"):
            p.click('[data-viewmode="'+mode+'"]')
            expect(p.locator("#stageDisplay")).to_have_value(mode)
        p.click("#gridToggle")
        expect(p.locator(".ground")).to_be_hidden()
        self.state["items"][0].update(name="瑞狮.glb", platform="hy3d", task="lion")
        p.evaluate("""() => taskHistory.merge([{provider:"hy", id:"lion", model:"hy-3d-3.6",
            updated:Date.now(), assets:[{type:"fbx",url:"https://example.invalid/lion.fbx"}]}])""")
        p.click("#showLibrary")
        p.click("#libOpen")
        expect(p.locator("#stageFaces")).to_contain_text("面数    1")
        p.once("dialog",lambda d: d.accept("金狮"))
        p.click("#editName")
        expect(p.locator("#fileName")).to_have_text("金狮.glb")
        expect(p.locator("#jobList")).to_contain_text("金狮.glb")
        p.click('[data-tab="active"]')
        expect(p.locator("#jobList .job")).to_have_count(0)
        p.click('[data-tab="done"]')
        p.click("#toggleSearch")
        p.fill("#jobSearch", "lion")
        p.click("#jobList .job")
        expect(p.locator("#fileName")).to_have_text("金狮.glb")
        p.click("#downloads")
        expect(p.locator("#selectedAssets")).to_contain_text("入库 FBX")
        self.assertEqual(self.saves, [])

    def test_folder_navigation_search_and_rename(self):
        p = self.page
        p.click("#showLibrary")
        expect(p.locator("#libPath")).to_have_text("D:/Models")
        expect(p.locator("#libAuto")).to_be_checked()
        p.click("#libAuto")
        p.click("#libBrowse")
        expect(p.locator("#libPath")).to_have_text("D:/新模型")
        self.assertFalse(self.state["auto"])
        p.click("#libNext")
        expect(p.locator("#libFileTitle")).to_have_text("车.obj")
        p.click("#libPrev")
        p.fill("#libSearch", "飞船")
        expect(p.locator("#libList button")).to_have_count(1)
        p.fill("#libName", "已占用")
        p.press("#libName", "Enter")
        expect(p.locator("#libStatus")).to_contain_text("同名文件")
        expect(p.locator("#libFileTitle")).to_have_text("飞船.fbx")
        p.fill("#libName", "月球飞船")
        p.press("#libName", "Enter")
        expect(p.locator("#libFileTitle")).to_have_text("月球飞船.fbx")
        self.assertEqual(self.files, [])

    def test_archive_only_glb_and_manual_fbx(self):
        p = self.page
        p.evaluate("""() => {
          const assets = [
            {type:'model',url:'https://example.invalid/input.GLB?token=1'},
            {type:'model',url:'https://example.invalid/input.fbx',extension:'glb'},
            {type:'preview',url:'https://example.invalid/view.jpg'}
          ];
          taskHistory.record({provider:'tripo',id:'task-id',assets});
        }""")
        p.click("#allJobs")
        p.click("#historyPanel summary")
        expect(p.locator("#historyMessage")).to_contain_text("已自动入库")
        self.assertEqual(len(self.saves), 1)
        self.assertTrue(self.saves[0]["auto"])
        self.assertTrue(self.saves[0]["name"].endswith(".glb"))
        expect(p.locator("#historyList button", has_text="入库")).to_have_count(2)
        p.locator("#historyList button", has_text="入库 FBX").click()
        expect(p.locator("#historyList button", has_text="查看模型库")).to_be_visible()
        self.assertFalse(self.saves[1]["auto"])
        self.assertTrue(self.saves[1]["name"].endswith(".fbx"))

    @unittest.skipUnless(CACHE, "Set HY3D_VIEWER_DIR to the verified three-r160 cache")
    def test_glb_controls_rename_without_reload_and_external_resource_guard(self):
        p = self.page
        self.state["items"][0].update(name="triangle.glb")
        self.state["items"][1].update(name="external.glb", id="bad")
        p.click("#showLibrary")
        expect(p.locator("#libFaces")).to_contain_text("1 个三角面", timeout=12000)
        p.select_option("#libDisplay", "wire")
        p.click("#libReset")
        p.select_option("#libDisplay", "white")
        p.fill("#libName", "三角形")
        p.press("#libName", "Enter")
        expect(p.locator("#libFileTitle")).to_have_text("三角形.glb")
        expect(p.locator("#libScene canvas")).to_be_visible()
        p.click("#libNext")
        expect(p.locator("#libSceneNote")).to_contain_text("已阻止加载外部资源")
        self.assertEqual(self.files, ["/library/file/1", "/library/file/bad"])


if __name__ == "__main__":
    unittest.main()
