"""Keep the exact runtime file set accepted by the v1.2 updater."""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def read(name):
    return (ROOT / name).read_text(encoding="utf-8")


def workbench_source():
    defaults = json.loads(read("pricing.json"))
    return "\n;\n".join(['"use strict"', "const DEFAULT_PRICING = " + json.dumps(defaults),
                         read("pricing.js"), read("workbench.js"), read("studio.js"), read("library.js"),
                         read("lion.js"), read("desk.js")])


def server_source():
    source = read("serve.py")
    for marker, code in [
        ("from library import LibraryHandler, CONFIG, write_json", read("library.py")),
        ("from bundle import workbench_source",
         'def workbench_source():\n    return Path(__file__).with_name("workbench.js").read_text("utf-8")'),
    ]:
        if source.count(marker) != 1:
            raise ValueError("Cannot bundle " + marker)
        source = source.replace(marker, code)
    return source
