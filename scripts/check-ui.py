"""Headless UI checks with a local inference stub; never loads model weights."""
from pathlib import Path
import json, os
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parents[1]
OUT=ROOT/"preview";OUT.mkdir(exist_ok=True)
BASE=os.environ.get("CCIS_TEST_URL","http://127.0.0.1:3000")
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",headless=True,args=["--disable-gpu"])
    context=browser.new_context(viewport={"width":1440,"height":950},device_scale_factor=1)
    page=context.new_page();errors=[];calls=[]
    page.on("pageerror",lambda error: errors.append(str(error)))
    page.route("**/api/verification",lambda route:route.fulfill(json={"state":"verified"}))
    page.route("**/api/status",lambda route:route.fulfill(json={"state":"ready","message":"Kaggle model connected","model":"Q5_K_M"}))
    def inference(route):
        body=route.request.post_data_json;calls.append(body)
        if body.get("mode")=="act":
            text=json.dumps({"summary":"Changed the heading.","files":[{"path":"index.html","content":"<!doctype html><html><body><h1>Workspace updated</h1><script>parent.location='https://example.com'</script></body></html>"}]})
        elif body.get("mode")=="codespace":
            text="Example run.\n\n```python\na = [2, 1]\na[0], a[1] = a[1], a[0]\n```"
        else:text="A loop repeats a block of code.\n\n```python\nfor i in range(3):\n    print(i)\n```"
        chunks=[{"choices":[{"delta":{"content":text},"finish_reason":None}]},{"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"completion_tokens":38}}]
        data='event: meta\ndata: {"inputTokens":240,"trimmed":0,"context":2048}\n\n'+''.join('data: '+json.dumps(chunk)+'\n\n' for chunk in chunks)+'data: [DONE]\n\n'
        route.fulfill(status=200,content_type="text/event-stream",body=data)
    page.route("**/api/chat",inference)
    page.goto(BASE);page.get_by_text("What are you working on?",exact=True).wait_for()
    assert page.locator('html').evaluate("node=>node.classList.contains('dark')"),"Dark must be the default"
    page.screenshot(path=str(OUT/"chat-desktop.png"))
    page.get_by_role("button",name="Switch to light mode",exact=True).click()
    assert not page.locator('html').evaluate("node=>node.classList.contains('dark')")
    page.reload();page.get_by_role("button",name="Switch to dark mode",exact=True).wait_for()
    page.screenshot(path=str(OUT/"chat-desktop-light.png"))
    page.get_by_role("button",name="Switch to dark mode",exact=True).click()
    thinking=page.get_by_role("switch",name="Thinking",exact=True)
    assert thinking.locator('xpath=ancestor::section[1]').locator('textarea').count()==1,"Thinking must live inside the composer"
    thinking.click()
    box=page.get_by_role("textbox",name="Message AI Mentor")
    box.fill("Explain loops");box.press("Enter")
    page.get_by_text("A loop repeats a block of code.",exact=True).wait_for()
    assert page.locator("pre code").inner_text().startswith("for i in range(3)")
    assert all(item["role"]!="system" for item in calls[0]["messages"])
    assert calls[0]["approach"] is False
    assert 'Q5_K_M' not in page.locator('body').inner_text()
    assert 'CCIS Mentor' not in page.locator('body').inner_text()
    assert page.locator('.assistant-logo img').first.get_attribute('src')=='/codehub-mark.png'
    page.screenshot(path=str(OUT/"chat-reply-desktop.png"))
    page.reload();page.get_by_text("A loop repeats a block of code.",exact=True).wait_for()
    for width,height in [(768,1024),(390,844)]:
        page.set_viewport_size({"width":width,"height":height});page.wait_for_timeout(350)
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"),"Horizontal page overflow"
        page.screenshot(path=str(OUT/f"chat-{width}.png"))
    page.get_by_role("button",name="Open chat history",exact=True).click()
    page.get_by_role("dialog",name="Chat history",exact=True).wait_for()
    page.keyboard.press("Escape")
    page.get_by_label("Coding agent",exact=True).click()
    page.get_by_role("radio",name="Console",exact=True).click()
    page.get_by_role("button",name="Run JavaScript",exact=True).wait_for()
    page.get_by_role("button",name="Run JavaScript",exact=True).click()
    # The narrow screen has an explicit pane switch; changing the controlled
    # desktop tab alone does not alter the mobile pane, so choose Console.
    page.get_by_role("radio",name="Console",exact=True).click()
    page.get_by_text("Hello from the browser workspace!",exact=True).wait_for()
    page.screenshot(path=str(OUT/"agent-console-mobile.png"))
    page.get_by_role("radio",name="Chat",exact=True).click()
    composer=page.get_by_role("textbox",name="Message",exact=True)
    composer.fill("Change the heading to Workspace updated");composer.press("Enter")
    page.get_by_text("Changes are ready for review.",exact=False).wait_for()
    page.get_by_role("radio",name="Changes 1",exact=True).click()
    page.get_by_role("button",name="Apply",exact=True).click()
    page.get_by_text("Changes applied to this browser workspace.",exact=False).wait_for()
    page.get_by_role("radio",name="Preview",exact=True).click()
    frame=page.frame_locator('iframe[title="Workspace preview"]')
    frame.get_by_role("heading",name="Workspace updated").wait_for()
    assert frame.locator("script").count()==0
    page.screenshot(path=str(OUT/"agent-preview-mobile.png"))
    page.set_viewport_size({"width":1440,"height":950});page.wait_for_timeout(500)
    page.get_by_role("tab",name="Preview",exact=True).click()
    page.wait_for_timeout(500)
    page.screenshot(path=str(OUT/"agent-desktop.png"))
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    page.goto(BASE+"/codespace")
    page.get_by_role("heading", name="Explore an algorithm").wait_for()
    box=page.get_by_role("textbox", name="Message AI Mentor")
    page.get_by_text("No replay yet",exact=True).wait_for()
    assert page.locator(".trace-player").count()==0
    box.fill("Sort two values and show the replay");box.press("Enter")
    panel=page.get_by_role("complementary", name="Algorithm replay")
    panel.get_by_text("Python execution trace",exact=True).wait_for()
    while panel.get_by_role("button",name="Next",exact=True).is_enabled():
        panel.get_by_role("button",name="Next",exact=True).click()
    assert panel.locator("strong").all_text_contents()==["1","2"]
    panel.get_by_role("button",name="Replay",exact=True).click()
    panel.get_by_role("button",name="Pause",exact=True).click()
    assert panel.locator("output").inner_text()=="1 / 4"
    page.reload()
    panel.get_by_text("Python execution trace",exact=True).wait_for()
    assert page.locator("pre code").count()==1
    for width in (320,390,768):
        page.set_viewport_size({"width":width,"height":844})
        switch=page.get_by_role("group",name="Codespace view")
        switch.get_by_role("button",name="Replay").click()
        assert panel.is_visible() and not box.is_visible()
        panel.get_by_role("button",name="Next",exact=True).click()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        switch.get_by_role("button",name="Chat & code").click()
        assert box.is_visible() and not panel.is_visible()
    page.goto(BASE)
    page.get_by_text("A loop repeats a block of code.",exact=True).wait_for()
    assert not errors,errors
    print("Passed: default dark, saved light/dark toggle, embedded Thinking switch, AI Mentor labels, official avatar, desktop/tablet/mobile chat, history, real sandbox JavaScript, agent proposals/apply/preview.")
    print("Screenshots:",OUT)
    browser.close()
