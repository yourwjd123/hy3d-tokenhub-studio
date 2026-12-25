"""Exercise a packaged Windows launcher with a local staged update and real COS import."""
import hashlib
import io
import json
import subprocess
import sys
import tempfile
import time
import zipfile
from pathlib import Path
from urllib.request import Request, urlopen

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import apply_update as updates

ORIGIN = "http://127.0.0.1:8765"


def post(action, body=None, prefix="/local/"):
    request = Request(ORIGIN + prefix + action, json.dumps(body or {}).encode(), {"Content-Type": "application/json", "Origin": ORIGIN})
    with urlopen(request, timeout=3) as response:
        return json.load(response)


def smoke(root):
    package = updates.ROOT / "dist" / updates.PACKAGE
    with zipfile.ZipFile(package) as z:
        z.extractall(root)
    exe = root / "Hy3D.exe"

    def launch():
        subprocess.run([str(exe), "--no-browser"], cwd=root, check=True, timeout=540)

    launch()
    try:
        assert post("status") == dict(version=updates.version(), supported=True, pending=None)
        text = json.dumps({"app": "hy3d-tokenhub-studio", "settings": {"key": "sample-密钥"}}, ensure_ascii=False)
        protected = post("protect", {"value": text})["value"]
        assert "sample" not in protected and post("unprotect", {"value": protected})["value"] == text
        with urlopen(ORIGIN) as page:
            assert b'data-dpapi="1"' in page.read()
        with urlopen(ORIGIN + "/workbench.js") as script:
            assert b"function initLibrary(" in script.read()
        assert "items" in post("status", prefix="/library/")
        launch()  # Second launch must reuse the service.
        subprocess.run([str(root / ".venv/Scripts/python.exe"), "-I", "-c", "import qcloud_cos"], check=True)
    finally:
        post("exit")
    time.sleep(2)

    # Exercise the exact launcher and updater already installed by v1.4 users.
    old_url = f"https://github.com/{updates.REPO}/releases/download/v1.4.0/{updates.PACKAGE}"
    with urlopen(old_url, timeout=30) as response:
        old = response.read(updates.LIMIT + 1)
    if hashlib.sha256(old).hexdigest() != "3e7eef849e9b066bc7aa7b2dcadab3f99377360b4f5e116c61e9d989904c4a2f":
        raise RuntimeError("Unexpected v1.4.0 package")
    with zipfile.ZipFile(io.BytesIO(old)) as previous:
        previous.extractall(root)
    folder = root / ".update"
    folder.mkdir(exist_ok=True)
    content = package.read_bytes()
    (folder / "pending.zip").write_bytes(content)
    (folder / "release.json").write_text(json.dumps(dict(
        latest=updates.version(), size=len(content), digest=hashlib.sha256(content).hexdigest())))
    launch()
    for _ in range(90):
        try:
            status = post("status")
            break
        except OSError:
            time.sleep(1)
    else:
        raise RuntimeError("Update helper failed to restart the app")
    try:
        assert status == dict(version=updates.version(), supported=True, pending=None)
        assert (folder / "previous/VERSION").read_text().strip() == "1.4.0"
        assert post("unprotect", {"value": protected})["value"] == text
        assert not (folder / "transaction.json").exists()
    finally:
        post("exit")
    time.sleep(2)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="Hy3D 测试 ") as temp:
        smoke(Path(temp))
