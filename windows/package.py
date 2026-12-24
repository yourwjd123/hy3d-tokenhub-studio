"""Package only the approved runtime files, never a local environment or profile."""
import hashlib
import sys
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import apply_update as updates


def package():
    updates.number(updates.version())
    output = updates.ROOT / "dist"
    target = output / updates.PACKAGE
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        for name in updates.FILES:
            archive.write((output if name == "Hy3D.exe" else updates.ROOT) / name, name)
    content = target.read_bytes()
    digest = hashlib.sha256(content).hexdigest()
    updates.unpack(content, dict(latest=updates.version(), size=len(content), digest=digest))
    print(target.name, updates.version(), len(content), "SHA256", digest)


if __name__ == "__main__":
    package()
