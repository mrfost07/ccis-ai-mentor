"""Fetch the attached screen's MIT dependencies at a pinned upstream commit."""
from pathlib import Path
import json, urllib.request

ROOT = Path(__file__).resolve().parents[1]
REVISION = "138b1a443b58068dc017bdc63cb9543330dea6cf"
BASE = f"https://raw.githubusercontent.com/yurigok/tuffui/{REVISION}/"

def fetch(path):
    return urllib.request.urlopen(BASE + path, timeout=30).read().decode("utf-8")

def write(path, content):
    target = ROOT / path
    if target.exists():
        return  # Preserve the supplied screens and local accessibility/behavior changes.
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(content, encoding="utf-8")

registry = {item["name"]: item for item in json.loads(fetch("registry.json"))["items"]}
seen, packages = set(), set()

def visit(name):
    if name in seen or name == "utils": return
    seen.add(name)
    item = registry[name]
    packages.update(item.get("dependencies", []))
    for dependency in item.get("registryDependencies", []):
        visit(dependency.rsplit("/",1)[-1].removesuffix(".json"))
    for entry in item.get("files", []):
        source = entry["path"]
        name = Path(source).name
        target = ("lib/" if entry["type"] == "registry:lib" else "components/ui/") + name
        write(target, fetch(source))

# Only the components imported by the supplied screen. Code rendering is our own
# safe Markdown renderer; unused registry examples are not imported.
for name in ["action-button","agent-composer","agent-avatar","key-hint","chat-thread",
             "context-window-meter","conversation-list","prompt-suggestions","status-pill",
             "tooltip-hint","motion-tokens","agent-status","checkpoint-timeline",
             "file-changes","tab-panels","terminal-output"]:
    visit(name)
write("lib/utils.ts", fetch("lib/utils.ts"))
write("app/globals.css", fetch("app/globals.css"))
write("TUFFUI-LICENSE", fetch("LICENSE"))
write("TUFFUI-SOURCE.md", f"TUFFUI MIT source: https://github.com/yurigok/tuffui/tree/{REVISION}\n\nScreen supplied by the user; dependency components fetched from this pinned revision.\n")
print("Vendored", len(seen), "components. Packages:", sorted(packages))
