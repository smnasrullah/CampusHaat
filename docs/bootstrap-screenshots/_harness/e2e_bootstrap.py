"""Bootstrap click-through. Runs against the throwaway e2e database only."""
import json, re, sys, time
from pathlib import Path

import pyotp
from PIL import Image, ImageDraw
from playwright.sync_api import sync_playwright

S = Path(__file__).parent
SHOTS = Path(r"d:\Git\CampusHaat\docs\bootstrap-screenshots")
BASE = "http://localhost:5174"
PW = "E2e-Passw0rd-123"
VARIANTS = [(w, lang, theme) for lang, theme in (("bn", "dark"), ("en", "light")) for w in (390, 1280)]
steps, metrics, events = [], [], []
used_step: dict[str, int] = {}
where = {"tag": "start"}
THEME = "button[title][aria-label*=':']:visible"


def ok(msg):
    steps.append(msg)
    print("OK ", msg, flush=True)


def code(secret):
    """A code from a time-step not used before for this secret (server blocks replay)."""
    while int(time.time() // 30) <= used_step.get(secret, 0):
        time.sleep(1)
    used_step[secret] = int(time.time() // 30)
    return pyotp.TOTP(secret).now()


def fake_img(name):
    p = S / name
    im = Image.new("RGB", (860, 540), "#ddd")
    ImageDraw.Draw(im).text((60, 250), f"E2E TEST IMAGE - NOT A REAL NID - {name}", fill="black")
    im.save(p)
    return str(p)


def watch(page, who):
    page.on("console", lambda m: m.type in ("error", "warning") and events.append(dict(who=who, at=where["tag"], kind=f"console.{m.type}", text=m.text[:300])))
    page.on("pageerror", lambda e: events.append(dict(who=who, at=where["tag"], kind="pageerror", text=str(e)[:300])))
    page.on("response", lambda r: r.status >= 400 and events.append(dict(who=who, at=where["tag"], kind="http", text=f"{r.status} {r.request.method} {r.url.replace(BASE, '').split('?')[0]}")))


def go(page, path):
    """Client-side navigation: a full reload would burn the refresh rate limit."""
    where["tag"] = path
    page.evaluate("p => { history.pushState({}, '', p); dispatchEvent(new PopStateEvent('popstate')) }", path)
    page.wait_for_timeout(600)


def set_look(page, lang, theme):
    page.set_viewport_size({"width": 1280, "height": 850})
    if page.evaluate("document.documentElement.lang") != lang:
        page.locator(THEME).first.evaluate("e => e.previousElementSibling.click()")
    for _ in range(3):
        if page.evaluate("localStorage.getItem('ch-theme')") == theme:
            break
        page.locator(THEME).first.evaluate("e => e.click()")
        page.wait_for_timeout(100)
    assert page.evaluate("document.documentElement.lang") == lang
    assert page.evaluate("document.documentElement.classList.contains('dark')") == (theme == "dark")


PROBE = """() => {
  const vw = document.documentElement.clientWidth;
  const clipped = e => { for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (o !== 'visible') return true; } return false; };
  const wide = [...document.querySelectorAll('body *')].filter(e => { const r = e.getBoundingClientRect(); return r.width && r.right > vw + 1 && !clipped(e) })
    .slice(0, 6).map(e => `${e.tagName.toLowerCase()}.${String(e.className).slice(0, 50)} "${(e.innerText || '').slice(0, 30)}" right=${Math.round(e.getBoundingClientRect().right)}`);
  const text = document.body.innerText;
  const keys = text.match(/\\b(app|common|nav|auth|errors|order|admin|delivery|shop|listing|jobs|kyc|msg|role|home)\\.[a-zA-Z_]+[a-zA-Z_.]*/g) || [];
  const latin = document.documentElement.lang === 'bn' ? [...new Set(text.split(/\\n|\\t/).map(s => s.trim()).filter(s => /[A-Za-z]{3,}/.test(s) && !/[\\u0980-\\u09FF]/.test(s) && !s.includes('@')))].slice(0, 25) : [];
  const tables = [...document.querySelectorAll('table')].map(t => ({ w: t.scrollWidth, box: t.parentElement.clientWidth }));
  const links = [...document.querySelectorAll('nav a')].filter(a => a.offsetParent || a.closest('nav.fixed')).filter(a => a.getBoundingClientRect().width).map(a => a.getAttribute('href'));
  return { overflow: document.documentElement.scrollWidth - vw, wide, keys: [...new Set(keys)], latin, tables, links: [...new Set(links)] };
}"""


def shoot(page, role, name, opener=None, widths_360=True):
    where["tag"] = f"{role}/{name}"
    for w, lang, theme in VARIANTS:
        set_look(page, lang, theme)
        page.set_viewport_size({"width": w, "height": 844 if w == 390 else 850})
        if opener:
            opener[0](page)
        page.wait_for_timeout(900)
        f = f"{role}/{name}-{lang}-{theme}-{w}.png"
        page.screenshot(path=str(SHOTS / f), full_page=not opener, animations="disabled")
        metrics.append(dict(shot=f, **page.evaluate(PROBE)))
        if opener:
            opener[1](page)
    if widths_360:
        for lang, theme in (("bn", "dark"), ("en", "light")):
            set_look(page, lang, theme)
            page.set_viewport_size({"width": 360, "height": 780})
            if opener:
                opener[0](page)
            page.wait_for_timeout(500)
            metrics.append(dict(shot=f"{role}/{name}-{lang}-360", **page.evaluate(PROBE)))
            if opener:
                opener[1](page)
    set_look(page, "en", "light")
    print("   shot", role, name, flush=True)


def tour(page, role, routes):
    for name, path in routes:
        go(page, path)
        shoot(page, role, name)


def gone(loc, what):
    try:
        loc.wait_for(state="detached", timeout=5000)
    except Exception:
        ok(f"BUG {what}: row still listed 5 s after approval (stale list)")
        loc.wait_for(state="detached", timeout=45000)


def new_page(browser, who):
    ctx = browser.new_context(viewport={"width": 1280, "height": 850})
    page = ctx.new_page()
    page.set_default_timeout(20000)
    watch(page, who)
    return page


def register(page, name, email, phone, nid, role_dir=None):
    page.goto(BASE + "/register")
    page.wait_for_selector("input[name=full_name]")
    page.wait_for_timeout(500)
    set_look(page, "en", "light")
    page.fill("input[name=full_name]", name)
    page.fill("input[name=email]", email)
    page.fill("input[name=phone]", phone)
    page.fill("input[name=password]", PW)
    page.fill("input[name=batch_year]", "2022")
    page.click("input[role=combobox]")
    page.fill("input[role=combobox]", "Dhaka")
    page.locator("[role=option]").first.click()
    page.check("input[name=accept_terms]")
    where["tag"] = "register-submit"
    page.locator("form button[type=submit]").click()
    page.wait_for_selector("details code", state="attached")
    secret = page.locator("details code").text_content().strip()
    ok(f"{name}: registered, TOTP QR shown")
    if role_dir:
        shoot(page, role_dir, "register-totp")
    page.fill("input[autocomplete=one-time-code]", code(secret))
    page.locator("form button[type=submit]").click()
    page.wait_for_selector("ul.font-mono li")
    ok(f"{name}: TOTP confirmed (code from pyotp), {page.locator('ul.font-mono li').count()} backup codes shown")
    if role_dir:
        shoot(page, role_dir, "register-backup-codes")
    page.get_by_role("button").filter(has_not_text=".txt").last.click()
    page.wait_for_timeout(2000)
    if "/login" in page.url:
        ok(f"BUG {name}: clicking 'continue' after backup codes landed on {page.url.replace(BASE, '')} instead of /app/kyc; logging in again by hand")
        page.screenshot(path=str(SHOTS / "user" / f"bug-register-bounced-to-login-{phone}.png"))
        login(page, email, PW, secret)
        page.fill("input[autocomplete=one-time-code]", code(secret))
        page.locator("form button.w-full").click()
    page.wait_for_url("**/app/kyc")
    page.wait_for_selector("input[type=file]")
    if role_dir:
        shoot(page, role_dir, "kyc-form")
    texts = page.locator("form input:not([type=file]):not([type=date])")
    texts.nth(0).fill(nid)
    texts.nth(1).fill(name)
    page.fill("input[type=date]", "2001-05-17")
    files = page.locator("input[type=file]")
    for i, n in enumerate(("front.png", "back.png", "selfie.png")):
        files.nth(i).set_input_files(fake_img(n))
    where["tag"] = "kyc-submit"
    with page.expect_response(lambda r: r.url.endswith("/api/v1/kyc") and r.request.method == "POST") as resp:
        page.locator("form button.w-full").click()
    assert resp.value.status == 201, resp.value.text()
    try:
        page.wait_for_selector("input[type=file]", state="detached", timeout=5000)
    except Exception:
        ok(f"BUG {name}: KYC form still shown 5 s after a 201 response (stale status); reloading")
        page.screenshot(path=str(SHOTS / "user" / f"bug-kyc-form-stale-{phone}.png"))
        page.reload()
        page.wait_for_timeout(2000)
        page.wait_for_selector("input[type=file]", state="detached")
    ok(f"{name}: NID submitted")
    if role_dir:
        shoot(page, role_dir, "kyc-submitted")
    return secret


def login(page, identifier, password, secret):
    page.fill("input[autocomplete=username]", identifier)
    page.fill("input[autocomplete=current-password]", password)
    page.locator("form button.w-full").click()
    page.wait_for_selector("input[autocomplete=one-time-code]")


def main():
    for d in ("public", "user", "delivery", "shop", "admin"):
        (SHOTS / d).mkdir(parents=True, exist_ok=True)
    admin_pw = re.search(r"password \(shown once\): (\S+)", (S / "e2e_admin.txt").read_text(errors="replace")).group(1)
    with sync_playwright() as p:
        browser = p.chromium.launch()
        pub = new_page(browser, "anon")
        try:
            pub.goto(BASE)
            pub.wait_for_timeout(1500)
            ok(f"first visit default language={pub.evaluate('document.documentElement.lang')}")
            tour(pub, "public", [("home", "/"), ("browse", "/browse"), ("universities", "/universities"), ("jobs", "/jobs"), ("login", "/login"), ("register", "/register"), ("forgot", "/forgot")])

            courier = new_page(browser, "courier")
            register(courier, "E2E Courier", "e2e.courier@example.com", "01710000001", "1000000001", "user")
            tour(courier, "user", [("pending-dashboard", "/app")])
            shopper = new_page(browser, "shop-owner")
            register(shopper, "E2E Shopkeeper", "e2e.shop@example.com", "01710000002", "1000000002")

            admin = new_page(browser, "admin")
            admin.goto(BASE + "/login")
            admin.wait_for_selector("input[autocomplete=username]")
            set_look(admin, "en", "light")
            login(admin, "e2e.admin@example.com", admin_pw, None)
            secret = admin.locator("details code").text_content().strip()
            admin.fill("input[autocomplete=one-time-code]", code(secret))
            admin.locator("form button[type=submit]").click()
            admin.wait_for_url("**/change-password")
            ok("admin: first login, TOTP enrolled, forced to change password")
            shoot(admin, "admin", "change-password")
            pws = admin.locator("input[type=password]")
            new_pw = PW + "-Admin"
            pws.nth(0).fill(admin_pw)
            pws.nth(1).fill(new_pw)
            where["tag"] = "change-password-submit"
            admin.locator("form button.w-full").click()
            admin.wait_for_selector("input[autocomplete=username]")
            after = admin.url.replace(BASE, "")
            ok(f"admin: password changed, landed on {after}")
            login(admin, "e2e.admin@example.com", new_pw, secret)
            admin.fill("input[autocomplete=one-time-code]", code(secret))
            admin.locator("form button.w-full").click()
            admin.wait_for_timeout(2500)
            ok(f"admin: logged in again, landed on {admin.url.replace(BASE, '')}")

            go(admin, "/admin/kyc")
            admin.wait_for_selector("tbody tr")
            shoot(admin, "admin", "kyc-queue")

            def open_modal(pg):
                pg.locator("tbody tr", has_text="E2E Courier").locator("button").click()
                pg.wait_for_function("document.querySelectorAll('[role=dialog] img').length === 3")

            shoot(admin, "admin", "kyc-detail", (open_modal, lambda pg: pg.keyboard.press("Escape")))
            for name in ("E2E Courier", "E2E Shopkeeper"):
                admin.locator("tbody tr", has_text=name).locator("button").click()
                dlg = admin.locator("[role=dialog]")
                with admin.expect_response(lambda r: "/approve" in r.url) as resp:
                    dlg.locator("textarea").wait_for()
                    dlg.locator("button.h-10").first.click()
                assert resp.value.status == 200, resp.value.text()
                admin.wait_for_selector("[role=dialog]", state="detached")
                gone(admin.locator("tbody tr", has_text=name), f"KYC queue {name}")
                ok(f"admin: approved NID of {name}")

            # approved users apply for the extra roles
            for pg, route, who in ((courier, "/app/apply-delivery", "delivery"), (shopper, "/app/apply-shop", "shop")):
                where["tag"] = f"{who}-apply"
                pg.reload()
                pg.wait_for_timeout(1500)
                go(pg, "/app")
                if who == "delivery":
                    shoot(pg, "user", "active-dashboard")
                pg.locator(f"a[href='{route}']").click()
                pg.wait_for_selector("main textarea")
                pg.wait_for_timeout(700)
                selects = pg.locator("main select")
                area = selects.last
                area.locator("option").nth(1).wait_for(state="attached")
                area.select_option(label="Dhaka")
                if who == "delivery":
                    pg.locator("main textarea").fill("House 1, Road 2, Dhanmondi, Dhaka")
                else:
                    pg.locator("main input.input").first.fill("E2E Book Corner")
                    pg.locator("main textarea").fill("Shop 3, Nilkhet Market, Dhaka")
                with pg.expect_response(lambda r: r.url.endswith("/apply")) as resp:
                    pg.locator("main button.w-full").click()
                assert resp.value.status == 201, resp.value.text()
                pg.wait_for_timeout(600)
                ok(f"{who}: application submitted")
                shoot(pg, "user", f"apply-{who}-submitted")

            go(admin, "/admin/applications")
            admin.wait_for_selector("tbody tr")
            shoot(admin, "admin", "applications-pending")
            for name in ("E2E Courier", "E2E Shopkeeper"):
                row = admin.locator("tbody tr", has_text=name)
                with admin.expect_response(lambda r: "/approve" in r.url) as resp:
                    row.locator("button").first.click()
                assert resp.value.status == 200, resp.value.text()
                gone(row, f"applications {name}")
                ok(f"admin: approved role application of {name}")

            go(admin, "/admin/rules")
            inputs = admin.locator("main input.input")
            inputs.nth(0).fill("E2E delivery rules")
            inputs.nth(1).fill("ডেলিভারি নিয়ম (পরীক্ষা)")
            admin.locator("main textarea").nth(0).fill("Test rule used only in the e2e database.")
            admin.locator("main textarea").nth(1).fill("শুধু পরীক্ষার ডেটাবেসের জন্য নিয়ম।")
            with admin.expect_response(lambda r: r.url.endswith("/delivery-rules") and r.request.method == "POST") as resp:
                admin.locator("main button.h-10").click()
            assert resp.value.status == 201, resp.value.text()
            ok("admin: published delivery rules")

            tour(admin, "admin", [(n or "dashboard", f"/admin/{n}".rstrip("/")) for n in ("", "kyc", "applications", "payments", "payouts", "orders", "users", "reports", "rules", "audit", "admins")])

            courier.reload()
            courier.wait_for_timeout(1500)
            where["tag"] = "switch-delivery"
            courier.set_viewport_size({"width": 1280, "height": 850})
            courier.locator("header select").select_option("delivery")
            courier.wait_for_url("**/delivery")
            ok("courier: switched to delivery workspace")
            tour(courier, "delivery", [("dashboard", "/delivery"), ("requests", "/delivery/requests"), ("jobs", "/delivery/jobs"), ("earnings", "/delivery/earnings"), ("rules", "/delivery/rules")])
            with courier.expect_response(lambda r: r.url.endswith("/rules/ack")) as resp:
                courier.locator("main button.h-12").click()
            assert resp.value.status < 300, resp.value.text()
            ok("courier: acknowledged delivery rules")

            shopper.reload()
            shopper.wait_for_timeout(1500)
            shopper.set_viewport_size({"width": 1280, "height": 850})
            shopper.locator("header select").select_option("shop")
            shopper.wait_for_url("**/shop")
            ok("shop owner: switched to shop workspace")
            tour(shopper, "shop", [("dashboard", "/shop"), ("orders", "/shop/orders"), ("listings", "/shop/listings"), ("sell", "/shop/sell")])

            tour(courier, "user", [(n, p_) for n, p_ in (("orders", "/app/orders"), ("sell", "/app/sell"), ("posts", "/app/posts"), ("posts-new", "/app/posts/new"), ("messages", "/app/messages"), ("kyc-approved", "/app/kyc"), ("profile", "/app/profile"))])

            where["tag"] = "reload-session"
            admin.reload()
            admin.wait_for_timeout(2000)
            ok(f"admin: reload restores session, url={admin.url.replace(BASE, '')}")
        except Exception as e:
            print("FAIL at", where["tag"], repr(e)[:1500], flush=True)
            steps.append(f"FAIL at {where['tag']}: {e!r}"[:800])
            for i, c in enumerate(browser.contexts):
                for pg in c.pages:
                    pg.screenshot(path=str(S / f"fail-{i}.png"))
            raise
        finally:
            (S / "results.json").write_text(json.dumps(dict(steps=steps, metrics=metrics, events=events), indent=1, ensure_ascii=False), encoding="utf-8")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
