"""Check locally using an offline model status, without sending any inference request."""
import os
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright

base = os.getenv("CCIS_TEST_URL", "http://127.0.0.1:3000")
assert urlparse(base).hostname in ("localhost", "127.0.0.1")
out = Path(__file__).resolve().parents[1] / "preview"
out.mkdir(exist_ok=True)
sizes = [(320,568),(390,844),(768,1024),(844,390),(851,650),(960,720),(1280,720),(1867,940)]

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv("CCIS_TEST_BROWSER"),headless=True)
    page = browser.new_page()
    page.set_default_timeout(6000)
    errors, requests = [], []
    page.on("pageerror",lambda e: errors.append(str(e)))
    page.route("**/api/verification",lambda r:r.fulfill(json={"state":"verified"}))
    page.route("**/api/status",lambda r:r.fulfill(json={"state":"offline","message":"Test offline"}))
    page.route("**/api/chat",lambda r:(requests.append(r.request.url),r.abort()))

    def size(w,h):
        page.set_viewport_size({"width":w,"height":h})
        page.wait_for_timeout(450)

    def check_controls(w, selectors):
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        clipped = page.locator(selectors).evaluate_all("""nodes=>nodes.filter(node=>{
          const b=node.getBoundingClientRect();
          return b.width && (b.left < -1 || b.right > innerWidth+1);
        }).map(n=>n.textContent || n.getAttribute('aria-label'))""")
        if clipped: errors.append((w,clipped))

    page.goto(base+"/agent")
    page.get_by_text("Work with your code").wait_for()
    for w,h in sizes:
        size(w,h)
        page.get_by_role("tab" if w >= 960 else "radio", name="Preview",exact=True).click()
        page.get_by_text("No preview yet").wait_for()
        page.wait_for_timeout(450)
        if w < 960:
            assert page.locator(".agent-pane-tabs button").evaluate_all("""buttons=>buttons.every(b=>{
                const r=b.lastElementChild.getBoundingClientRect(), container=b.getBoundingClientRect();
                return r.left>=container.left && r.right<=container.right;
            })"""),w
        assert not page.locator("iframe.workspace-preview").count()
        check_controls(w,"header button, .workspace-files button, .workspace-files summary, .workspace-panel [role=tab]")
        page.screenshot(path=str(out/f"empty-agent-{w}.png"))
    page.locator(".workspace-files input[type=file]").set_input_files([
        {"name":"index.html","mimeType":"text/html","buffer":b"<h1>Sample work</h1>"},
        {"name":"style.css","mimeType":"text/css","buffer":b"h1 {color: blue}"}])
    heading = page.frame_locator("iframe.workspace-preview").locator("h1")
    assert heading.inner_text()=="Sample work"
    assert heading.evaluate("n=>getComputedStyle(n).color")=="rgb(0, 0, 255)"
    page.reload()
    page.get_by_role("tab",name="Preview",exact=True).click()
    assert heading.inner_text()=="Sample work"
    page.goto(base+"/codespace")
    page.get_by_text("No replay yet").wait_for()
    page.get_by_text("Paste Python",exact=True).click()
    source=page.get_by_label("Python code",exact=True)
    source.fill("import os")
    page.get_by_text("Build replay",exact=True).click()
    page.get_by_text("No steps to display.",exact=False).wait_for()
    source.fill("a = [9, 3]\nif a[0] > a[1]:\n    a[0], a[1] = a[1], a[0]")
    page.get_by_text("Build replay",exact=True).click()
    page.get_by_role("button",name="Play",exact=True).click()
    page.get_by_role("button",name="Replay",exact=True).wait_for(timeout=8500)
    assert page.locator(".trace-player strong").all_text_contents()==["3","9"]
    for w,h in sizes:
        size(w,h)
        if w <= 850:
            page.get_by_role("group",name="Codespace view").get_by_role("button",name="Replay").click()
        page.get_by_role("button",name="Previous",exact=True).click()
        page.get_by_role("button",name="Next",exact=True).click()
        check_controls(w,"header button,.trace-controls button,.trace-seek input,.local-replay textarea,.codespace-switch button")
        page.screenshot(path=str(out/f"offline-replay-{w}.png"))
        if w <= 850:
            page.get_by_role("button",name="Chat & code",exact=True).click()
        page.get_by_role("textbox",name="Message AI Mentor").wait_for()
        check_controls(w,"header button,.composer-input button,.codespace-switch button")
        page.screenshot(path=str(out/f"code-chat-{w}.png"))
    assert not errors and not requests,(errors,requests)
    print("Passed offline workspace and replay checks, no chat requests.",sizes)
    browser.close()
