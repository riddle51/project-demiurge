"""Offline Chromium QA with disposable saves. Adapted from check.py."""
import json
import tempfile
from http.client import HTTPConnection
from urllib.parse import urlsplit
from orchard import isolated, local, loopback


def security(url):
    u = urlsplit(url)
    origin = "http://" + u.netloc
    cmd = json.dumps(dict(op="step", id="A", tick=0, token=None, version=0))

    def post(status, path=u.path, host=u.netloc, site=origin, method="POST"):
        conn = HTTPConnection(u.hostname, u.port, timeout=5)
        try:
            headers = {"Host": host, "X-Command": cmd}
            if site:
                headers["Origin"] = site
            conn.request(method, path, headers=headers)
            reply = conn.getresponse()
            assert reply.status == status, reply.status
            assert not reply.getheader("Access-Control-Allow-Origin")
            reply.read()
        finally:
            conn.close()

    post(403, site=None)
    post(403, site="http://other.invalid")
    post(403, host="other.invalid")
    post(403, path="/")
    post(403, method="OPTIONS")
    post(200)
    post(409)


def play(browser, mobile):
    size = (390, 844) if mobile else (1366, 850)
    page = browser.new_page(viewport=dict(zip(("width", "height"), size)),
                            has_touch=mobile, is_mobile=mobile)
    page.set_default_timeout(15000)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.route("**/*", loopback)

    def load(url):
        page.goto(url, wait_until="commit")
        page.wait_for_selector("body[data-version]")

    def click(label):
        b = page.get_by_role("button", name=label, exact=True)
        version = int(page.locator("body").get_attribute("data-version"))
        b.tap() if mobile else b.click()
        page.wait_for_selector(f'body[data-version="{version+1}"]')
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        return page.evaluate("data")

    with tempfile.TemporaryDirectory() as folder:
        with local(folder, "cross") as url:
            security(url)
            load(url)
            assert click("接管")["controls"][0]["waiting"] == "vm_active"
            click("推进一拍")
            snapshot = click("东")
            assert snapshot["view"]["self"]["x"] == 1
            page.locator("summary").nth(1).click()
            assert all(s in page.inner_text("#log") for s in ("人工", "模拟"))
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        with local(folder, "cross") as url:
            load(url)
            assert json.loads(page.text_content("#local")) == snapshot["view"]
            assert click("交还")["token"] is None
            click("推进一拍")
            assert click("推进一拍")["global"]["settlements"][-1]["tick"] == 5
        with local(folder, "crowd") as url:
            load(url)
            click("接管")
            click("推进一拍")
            label = page.get_by_text("取遗体内纤维").inner_text()
            assert click(label)["view"]["self"]["items"][0]["qty"] == 3
        with local(folder, "inventory") as url:
            load(url)
            assert page.inner_text("#name") == "库存取放"
            assert click("接管")["view"]["self"]["bagUsed"] == 4

            def select(label):
                cell = page.get_by_role("button", name=label, exact=True)
                cell.tap() if mobile else cell.click()
                assert cell.get_attribute("aria-pressed") == "true"

            other = browser.new_page()
            other.route("**/*", loopback)
            other.goto(url, wait_until="commit")
            other.wait_for_selector("body[data-version]")
            select("北地面 1/1")
            full = click(page.locator("#places button").first.inner_text())
            assert full["view"]["self"]["last"]["reason"] == "full"
            with other.expect_response(lambda r: r.request.method == "POST") as result:
                other.locator("#step").click()
            assert result.value.status == 409
            other.close()
            assert "格已满" in page.inner_text("#last")
            click("推进一拍")
            select("西堆 1/4")
            snapshot = click(page.locator("#places button").first.inner_text())
            assert snapshot["view"]["self"]["bagUsed"] == 3
            assert "当前可见 (-1,0)" in page.inner_text("#last")
            assert snapshot["global"]["settlements"][-1]["tick"] >= 2
        with local(folder, "inventory") as url:
            load(url)
            assert json.loads(page.text_content("#local")) == snapshot["view"]
            click("推进一拍")
            select("西堆 2/4")
            label = page.get_by_text("取纤维×3").inner_text()
            back = click(label)
            assert any(i["qty"] == 3 for i in back["view"]["self"]["items"])
            assert click("交还")["token"] is None
    assert not errors, errors
    page.close()
    print(size, "passed")


with isolated(True) as browser:
    print("Browser", browser.version)
    for mobile in (False, True):
        play(browser, mobile)
