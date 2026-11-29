"""UI-only widget stubs; no real challenges are bypassed and no GPU is used."""
from pathlib import Path
import os
from playwright.sync_api import sync_playwright

OUT=Path(__file__).resolve().parents[1]/"preview"; OUT.mkdir(exist_ok=True)
BASE=os.environ.get("CCIS_TEST_URL","http://127.0.0.1:3000")
SDK="""window.turnstile={render(el,options){window.__turnstileOptions=options;el.innerHTML='<div style="min-height:65px;display:flex;align-items:center;gap:12px;background:#202020;color:#eee;padding:12px;font:14px system-ui;border:1px solid #666;border-radius:3px"><input type="checkbox" aria-label="Test visitor check">Verify you are human<span style="margin-left:auto;font-size:10px">CLOUDFLARE</span></div>';el.querySelector('input').onchange=()=>options.callback('ui-test-token');return 'test-widget'},remove(){}};"""

with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",headless=True,args=["--disable-gpu"])
    context=browser.new_context(viewport={"width":1440,"height":950})
    page=context.new_page();errors=[];fail_next=[False];posts=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    page.route("https://challenges.cloudflare.com/turnstile/v0/api.js*",lambda r:r.fulfill(content_type="application/javascript",body=SDK))
    def verification(route):
        if route.request.method=="POST":
            posts.append(route.request.post_data_json)
            if fail_next[0]:
                fail_next[0]=False
                route.fulfill(status=400,json={"error":"The visitor check expired. Please try again."})
            else:route.fulfill(json={"ok":True},headers={"Set-Cookie":"ui-visitor=verified; Path=/; HttpOnly; SameSite=Strict"})
        else:
            verified="ui-visitor=verified" in route.request.all_headers().get("cookie","")
            route.fulfill(json={"state":"verified" if verified else "required","siteKey":"ui-test-public-key","expiresAt":None})
    page.route("**/api/verification",verification)
    page.route("**/api/status",lambda r:r.fulfill(json={"state":"ready","message":"Kaggle model connected"}))
    page.goto(BASE)
    heading=page.get_by_role("heading",name="A quick check before you begin")
    heading.wait_for()
    check=page.get_by_role("checkbox",name="Test visitor check")
    check.wait_for()
    assert page.get_by_role("textbox",name="Message AI Mentor",exact=True).count()==0,"Chat mounted before verification"
    for theme in ["dark","light"]:
        page.evaluate("theme=>{document.documentElement.classList.toggle('dark',theme==='dark');document.documentElement.style.colorScheme=theme}",theme)
        for width,height in [(1440,950),(390,844),(320,700)]:
            page.set_viewport_size({"width":width,"height":height})
            assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"),"Horizontal overflow"
            page.screenshot(path=str(OUT/f"turnstile-{theme}-{width}.png"))
    check.check()
    page.get_by_text("What are you working on?",exact=True).wait_for()
    assert posts==[{"token":"ui-test-token"}]
    page.reload()
    page.get_by_text("What are you working on?",exact=True).wait_for()
    assert not heading.is_visible(),"Reload challenged a verified visitor"
    page.set_viewport_size({"width":1440,"height":950})
    composer=page.get_by_role("textbox",name="Message AI Mentor",exact=True)
    composer.fill("Unsaved draft survives verification renewal")
    context.clear_cookies()
    page.evaluate("window.dispatchEvent(new Event('ccis:verification-required'))")
    heading.wait_for()
    assert page.locator('textarea').evaluate("el=>el.closest('[inert]')!==null")
    fail_next[0]=True
    page.get_by_role("checkbox",name="Test visitor check").check()
    page.locator(".visitor-error").wait_for()
    page.screenshot(path=str(OUT/"turnstile-retry.png"))
    page.get_by_role("button",name="Try again",exact=True).click()
    page.get_by_role("checkbox",name="Test visitor check").check()
    heading.wait_for(state="hidden")
    assert composer.input_value()=="Unsaved draft survives verification renewal"
    page.get_by_label("Coding agent",exact=True).click()
    page.get_by_role("button",name="Run JavaScript",exact=True).wait_for()
    assert not heading.is_visible(),"Navigation challenged a verified visitor"
    assert not errors,errors
    print("Passed: first-visit gate, dark/light desktop/mobile/320px, submit, cookie reuse, retry, draft preservation and agent navigation.")
    browser.close()
