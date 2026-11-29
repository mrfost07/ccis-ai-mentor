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
    page.route("**/api/status",lambda route:route.fulfill(json={"state":"ready","message":"Kaggle model connected","model":"Q5_K_M"}))
    def inference(route):
        body=route.request.post_data_json;calls.append(body)
        if body.get("mode")=="act":
            text=json.dumps({"summary":"Changed the heading.","files":[{"path":"index.html","content":"<!doctype html><html><body><h1>Workspace updated</h1><script>parent.location='https://example.com'</script></body></html>"}]})
        else:text="A loop repeats a block of code.\n\n```python\nfor i in range(3):\n    print(i)\n```"
        chunks=[{"choices":[{"delta":{"content":text},"finish_reason":None}]},{"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"completion_tokens":38}}]
        data='event: meta\ndata: {"inputTokens":240,"trimmed":0,"context":2048}\n\n'+''.join('data: '+json.dumps(chunk)+'\n\n' for chunk in chunks)+'data: [DONE]\n\n'
        route.fulfill(status=200,content_type="text/event-stream",body=data)
    page.route("**/api/chat",inference)
    page.goto(BASE);page.get_by_text("What are you working on?",exact=True).wait_for()
    page.screenshot(path=str(OUT/"chat-desktop.png"))
    box=page.get_by_role("textbox",name="Message CCIS Mentor")
    box.fill("Explain loops");box.press("Enter")
    page.get_by_text("A loop repeats a block of code.",exact=True).wait_for()
    assert page.locator("pre code").inner_text().startswith("for i in range(3)")
    assert all(item["role"]!="system" for item in calls[0]["messages"])
    page.screenshot(path=str(OUT/"chat-reply-desktop.png"))
    page.reload();page.get_by_text("A loop repeats a block of code.",exact=True).wait_for()
    for width,height in [(768,1024),(390,844)]:
        page.set_viewport_size({"width":width,"height":height});page.wait_for_timeout(350)
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"),"Horizontal page overflow"
        page.screenshot(path=str(OUT/f"chat-{width}.png"))
    page.get_by_role("button",name="Open chat history",exact=True).click()
    page.get_by_role("dialog",name="Chat history",exact=True).wait_for()
    page.keyboard.press("Escape")
    page.get_by_role("link",name="Coding agent",exact=True).click()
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
    page.screenshot(path=str(OUT/"agent-desktop.png"))
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert not errors,errors
    print("Passed: desktop/tablet/mobile chat, history, code, mobile drawer, real sandbox JavaScript, agent proposals, apply, and isolated preview.")
    print("Screenshots:",OUT)
    browser.close()
