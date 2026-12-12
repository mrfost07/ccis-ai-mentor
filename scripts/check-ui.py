"""Headless UI checks with a local inference stub; never loads model weights."""
from pathlib import Path
import json, os
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parents[1]
OUT=ROOT/"preview";OUT.mkdir(exist_ok=True)
BASE=os.environ.get("CCIS_TEST_URL","http://127.0.0.1:3000")
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.getenv("CCIS_TEST_BROWSER"),headless=True,args=["--disable-gpu"])
    context=browser.new_context(viewport={"width":1440,"height":950},device_scale_factor=1)
    page=context.new_page();errors=[];calls=[]
    page.set_default_timeout(12000)
    page.on("pageerror",lambda error: errors.append(str(error)))
    page.route("**/api/verification",lambda route:route.fulfill(json={"state":"verified"}))
    page.route("**/api/status",lambda route:route.fulfill(json={"state":"ready","message":"Kaggle model connected","model":"Q5_K_M"}))
    def inference(route):
        body=route.request.post_data_json;calls.append(body)
        question=body["messages"][-1]["content"]
        if question=="Fail this turn":
            route.fulfill(status=503,json={"error":"Test connection dropped."})
            return
        if question=="Reasoning only":
            text="<think>Thinking</think>"
        elif question=="Just explain":
            text="This is the explanation."
        elif question=="Binary search":
            text="```python\ndef binary_search(a, target):\n    lo, hi = 0, len(a)-1\n    while lo <= hi:\n        mid = (lo + hi) // 2\n        if a[mid] == target:\n            return mid\n        elif a[mid] < target:\n            lo = mid+1\n        else:\n            hi = mid-1\n    return -1\nprint(binary_search([1,3,5,8], 8))\n```"
        elif question=="Tree traversal":
            text="```python\ndef preorder(tree, i):\n    if i >= len(tree):\n        return\n    print(tree[i])\n    preorder(tree,2*i+1)\n    preorder(tree,2*i+2)\npreorder([8,4,12,2,6],0)\n```"
        elif question=="Merge sort":
            text="```python\ndef merge_sort(a):\n    if len(a)<=1:\n        return a\n    mid=len(a)//2\n    left=merge_sort(a[:mid])\n    right=merge_sort(a[mid:])\n    result=[]\n    while left and right:\n        if left[0]<right[0]:\n            result.append(left.pop(0))\n        else:\n            result.append(right.pop(0))\n    return result+left+right\nprint(merge_sort([4,2,3]))\n```"
        elif body.get("mode")=="act":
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
    def change_theme(target, keyboard=False):
        button=page.get_by_role("button",name=f"Switch to {target} mode",exact=True)
        button.wait_for()
        if keyboard: button.press("Enter")
        else: button.click()
        page.get_by_role("button",name="Switch to "+("dark" if target=="light" else "light")+" mode",exact=True).wait_for()
        page.wait_for_function("!document.documentElement.hasAttribute('data-theme-reveal')")
    change_theme("light")
    assert not page.locator('html').evaluate("node=>node.classList.contains('dark')")
    page.reload();page.get_by_role("button",name="Switch to dark mode",exact=True).wait_for()
    page.screenshot(path=str(OUT/"chat-desktop-light.png"))
    change_theme("dark", keyboard=True)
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
    box.fill("Fail this turn"); box.press("Enter")
    page.get_by_text("Test connection dropped.",exact=True).wait_for()
    page.get_by_text("Offline",exact=True).wait_for()
    page.get_by_role("button", name="Add question to draft").click()
    assert box.input_value()=="Fail this turn"
    box.fill("Reasoning only"); box.press("Enter")
    page.get_by_text("No answer was generated.",exact=False).wait_for()
    assert [m['content'] for m in calls[-1]['messages'] if m['role']=='user']==['Explain loops','Reasoning only']
    box.fill("Just explain"); box.press("Enter")
    page.get_by_text("This is the explanation.",exact=True).wait_for()
    page.reload();page.get_by_text("A loop repeats a block of code.",exact=True).wait_for()
    for width,height in [(768,1024),(390,844)]:
        page.set_viewport_size({"width":width,"height":height});page.wait_for_timeout(350)
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"),"Horizontal page overflow"
        page.screenshot(path=str(OUT/f"chat-{width}.png"))
    page.get_by_role("button",name="Open chat history",exact=True).click()
    page.get_by_role("dialog",name="Chat history",exact=True).wait_for()
    page.keyboard.press("Escape")
    page.get_by_label("Coding agent",exact=True).click()
    page.get_by_role("radio",name="Preview",exact=True).click()
    page.get_by_text("No preview yet",exact=True).wait_for()
    assert not page.locator("iframe.workspace-preview").count()
    page.get_by_role("radio",name="Console",exact=True).click()
    page.get_by_text("No output yet",exact=True).wait_for()
    assert page.get_by_role("button",name="Run JavaScript",exact=True).count()==0
    page.locator(".workspace-files input[type=file]").set_input_files({
        "name":"test.js","mimeType":"text/javascript","buffer":b"console.log(11 * 7)"
    })
    page.get_by_role("button",name="Run JavaScript",exact=True).click()
    page.get_by_text("77",exact=True).wait_for()
    page.screenshot(path=str(OUT/"agent-console-mobile.png"))
    page.get_by_role("radio",name="Chat",exact=True).click()
    composer=page.get_by_role("textbox",name="Message",exact=True)
    composer.fill("Change the heading to Workspace updated");composer.press("Enter")
    page.get_by_text("Changes are ready for review.",exact=False).wait_for()
    page.get_by_role("radio",name="Chat",exact=True).click()
    composer.fill("Don't lose this request"); composer.press("Enter")
    page.get_by_text("Review and apply or discard",exact=False).wait_for()
    assert composer.input_value()=="Don't lose this request"
    page.get_by_role("radio",name="Changes 1",exact=True).click()
    page.get_by_role("button",name="Apply",exact=True).click()
    page.get_by_text("Changes applied to this browser workspace.",exact=False).wait_for()
    page.get_by_role("radio",name="Preview",exact=True).click()
    frame=page.frame_locator('iframe[title="Workspace preview"]')
    frame.get_by_role("heading",name="Workspace updated").wait_for()
    assert frame.locator("script").count()==0
    page.screenshot(path=str(OUT/"agent-preview-mobile.png"))
    page.get_by_role("radio",name="Chat",exact=True).click()
    assert composer.input_value()=="Don't lose this request"
    page.set_viewport_size({"width":1440,"height":950});page.wait_for_timeout(500)
    assert composer.input_value()=="Don't lose this request"
    page.get_by_label("Send selected file only").check()
    for mode in ("Ask","Plan"):
        page.get_by_role("radio",name=mode,exact=True).click()
        composer.fill("Explain this file" if mode=="Ask" else "Plan the change")
        composer.press("Enter")
        page.get_by_text("Answer ready." if mode=="Ask" else "Plan ready.",exact=False).wait_for()
        assert calls[-1]["mode"]==mode.lower() and len(calls[-1]["workspace"])==1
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
    for _ in range(3):
        panel.get_by_role("button",name="Next",exact=True).click()
    assert panel.locator("strong").all_text_contents()==["1","2"]
    panel.get_by_role("button",name="Replay",exact=True).click()
    panel.get_by_role("button",name="Pause",exact=True).click()
    assert panel.locator("output").inner_text()=="1 / 4"
    page.reload()
    panel.get_by_text("Python execution trace",exact=True).wait_for()
    assert page.locator("pre code").count()==1
    for prompt, expected in [("Binary search","binary_search returned 3"),("Merge sort","merge_sort returned [2, 3, 4]"),("Tree traversal","Access order · 8 → 4 → 2 → 6 → 12")]:
        before=len(calls)
        box.fill(prompt); box.press("Enter")
        page.wait_for_timeout(250)
        panel.get_by_role("button",name="Play",exact=True).click()
        assert len(calls)==before+1
        page.wait_for_function('document.querySelector(".trace-player output").textContent.split(" ")[0] !== "1"')
        panel.get_by_role("slider").press("End")
        panel.get_by_text(expected,exact=False).wait_for()
    page.screenshot(path=str(OUT/"codespace-tree.png"))
    box.fill("Just explain");box.press("Enter")
    panel.get_by_text("No replay yet",exact=True).wait_for()
    panel.get_by_label("Replay source").select_option(index=1)
    panel.locator("svg").wait_for()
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
    for path in ("", "/agent", "/codespace"):
        page.goto(BASE+path)
        for width,height,target in [(390,844,"light"),(1440,950,"dark")]:
            page.set_viewport_size({"width":width,"height":height})
            page.wait_for_timeout(400)
            button=page.get_by_role("button",name=f"Switch to {target} mode",exact=True)
            button.wait_for()
            page.evaluate("""() => {
                window.revealCheck = new Promise(resolve => {
                  function capture() {
                    const animation = document.getAnimations().find(a => a.animationName === 'theme-reveal');
                    if (!animation) return requestAnimationFrame(capture);
                    animation.pause();
                    animation.currentTime = 195;
                    window.testReveal = animation;
                    const rect = document.querySelector('button[aria-label^="Switch to "][aria-label$=" mode"]').getBoundingClientRect();
                    const x = rect.left + rect.width/2, y = rect.top + rect.height/2;
                    const end = animation.effect.getKeyframes().at(-1).clipPath;
                    const [radius, cx, cy] = end.match(/[0-9.]+(?=px)/g).map(Number);
                    resolve(Math.abs(x-cx)<1 && Math.abs(y-cy)<1 &&
                      radius >= Math.hypot(Math.max(x,innerWidth-x), Math.max(y,innerHeight-y)));
                  }
                  requestAnimationFrame(capture);
                });
            }""")
            button.click(position={"x":5,"y":8})
            page.wait_for_function("!!window.testReveal", timeout=4000)
            assert page.evaluate("window.revealCheck"), "Reveal must start at the icon and reach all corners"
            page.screenshot(path=str(OUT/f"theme-{path[1:] or 'chat'}-{target}.png"))
            page.evaluate("window.testReveal.finish(); window.testReveal = null")
            page.wait_for_function("!document.documentElement.hasAttribute('data-theme-reveal')")
    page.emulate_media(reduced_motion="reduce")
    change_theme("light")
    assert not page.evaluate("document.getAnimations().some(a=>a.animationName==='theme-reveal')")
    page.emulate_media(reduced_motion="no-preference")
    page.evaluate("document.startViewTransition = undefined")
    change_theme("dark")
    print("Passed: radial theme origin, full viewport coverage, keyboard, reduced motion and fallback.")
    assert not errors,errors
    print("Passed: default dark, saved light/dark toggle, embedded Thinking switch, AI Mentor labels, official avatar, desktop/tablet/mobile chat, history, real sandbox JavaScript, agent proposals/apply/preview.")
    print("Passed: retry recovery, selected file Ask/Plan, pending Act draft protection, binary search, merge sort, traversal playback and previous replay selection.")
    print("Screenshots:",OUT)
    browser.close()
