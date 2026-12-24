"""Exercise a packaged Windows launcher with a local staged update and real COS import."""
import hashlib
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


def post(action):
    request = Request(ORIGIN + "/local/" + action, b"{}", {"Content-Type": "application/json", "Origin": ORIGIN})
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
        launch()  # Second launch must reuse the service.
        subprocess.run([str(root / ".venv/Scripts/python.exe"), "-I", "-c", "import qcloud_cos"], check=True)
    finally:
        post("exit")
    time.sleep(2)

    (root / "VERSION").write_text("1.1.0", encoding="ascii")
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
        assert (folder / "previous/VERSION").read_text() == "1.1.0"
        assert not (folder / "transaction.json").exists()
    finally:
        post("exit")
    time.sleep(2)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="Hy3D 测试 ") as temp:
        smoke(Path(temp))
