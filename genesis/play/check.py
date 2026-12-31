"""Play through the offline file in Chromium (pip install playwright)."""
import json
import os
from pathlib import Path

from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parent
out = root / "evidence-v3"
out.mkdir(exist_ok=True)


def play(browser, mobile):
    size = (390, 844) if mobile else (1366, 850)
    page = browser.new_page(viewport=dict(zip(("width", "height"), size)),
                            has_touch=mobile, is_mobile=mobile)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("request", lambda r: errors.append(r.url) if not r.url.startswith("file:") else None)
    page.set_default_timeout(3500)
    page.goto((root / "index.html").as_uri())
    text = lambda selector: page.locator(selector).inner_text()

    def click(button):
        if isinstance(button, str):
            button = page.get_by_role("button", name=button, exact=True)
        button.tap() if mobile else button.click()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")

    def shot(name):
        if not mobile:
            page.mouse.move(1, 1)
        page.screenshot(path=out / (name + ".png"), full_page=True)

    assert page.locator(".cell:enabled").count() == 13
    click("交还 · 全局")
    assert page.locator(".cell:enabled").count() == 45
    if not mobile:
        shot("global")
    click(page.locator('[aria-label="4,2 个体 A"]'))
    click(page.locator("#things button").last)
    if mobile:
        click("北")
    else:
        page.keyboard.press("ArrowUp")
    click(page.locator(".cell").nth(13))
    assert page.locator("#things button").count() == 2
    for button in page.locator("#things button").all():
        click(button)
        assert text("#inspect")
    click("采果 (4,0)")
    assert text("#feedback") == "果 +1"
    if mobile:
        shot("mobile")
    click("吃果")
    assert "精力 +" in text("#feedback") and "饱腹" not in text("body")
    click("南")
    click("拾纤维 (4,1)")
    click("拾木枝 (3,2)")
    click("制造采果钩")
    assert "忙碌" in text("#status")
    click("接管 B")
    click("接管 A")
    assert page.locator("#pad button:enabled").count() == 0
    click("一步")
    click("一步")
    assert "采果钩 +1" == text("#feedback")
    if not mobile:
        shot("crafted")
    click(page.locator("#actions button").first)
    assert text("#feedback") == "钩取失败 · 无果"
    assert "饥饿" in text("#status")
    click(page.locator("summary"))
    assert "S" not in json.loads(text("#raw"))["self"]
    click("交还 · 全局")
    with page.expect_download() as download:
        click("导出 JSON")
    data = json.loads(download.value.path().read_text(encoding="utf8"))
    assert len(data["journal"]) == 10
    if not mobile:
        download.value.save_as(out / "play.json")
    else:
        assert data == json.loads((out / "play.json").read_text(encoding="utf8"))
    for i, gap in [(1, 6), (2, 2)]:
        page.select_option("#mode", index=i)
        original = ("continuous" if i == 1 else "one-action")
        source = root.parent / "experiments" / ("multicreature-"+original) / "replay.json"
        world = json.loads(source.read_text())["status"]["world"]
        assert json.loads(text("#raw"))["frame"] == world["start"]
        for row in world["rounds"]:
            click("下一帧")
            assert json.loads(text("#raw"))["frame"] == row["world"]
        click("下一帧")
        assert f"跳拍 T{gap} → T13" in text("#roles")
        assert json.loads(text("#raw"))["frame"] == world["end"]
        click("上一帧")
    page.select_option("#mode", index=0)
    assert "T 10" in text("#clock")
    click("继续")
    page.get_by_text("T 11").wait_for()
    click("接管 C")
    assert "暂停" in text("#clock")
    click("继续")
    click("暂停")
    previous = text("#clock")
    page.wait_for_timeout(1300)
    assert text("#clock") == previous
    page.once("dialog", lambda dialog: dialog.accept())
    click("新局")
    click("北")
    click("采果 (4,0)")
    click("等")
    assert "饥饿" in text("#status")
    click("吃果")
    assert "饥饿" not in text("#status") and "饱腹" not in text("body")
    click(page.locator("summary"))
    page.select_option("#mode", index=3)
    click("一步")
    click(page.locator(".cell").nth(21))
    assert "尸内 4/4" in text("#things")
    assert "未知" in text("#things")
    if mobile:
        shot("corpse")
    click("取尸内纤维 ×3 (3,2)")
    assert text("#feedback")=="纤维 +3" and "1 / 4" in text("#stats")
    click(page.locator(".cell").nth(21))
    assert "尸内 3/4" in text("#things")
    click(page.locator(".cell").nth(23))
    assert "储存格 2/4" in text("#things")
    click("拾纤维 ×2 (5,2)")
    assert text("#feedback")=="纤维 +2" and "2 / 4" in text("#stats")
    click("交还 · 全局")
    click(page.locator(".cell").nth(21))
    assert text("#crowding").count("挤至")==2
    if not mobile:
        shot("crowding")
    click(page.locator("summary"))
    with page.expect_download() as download:
        click("导出 JSON")
    if not mobile:
        download.value.save_as(out / "crowd.json")
    else:
        assert download.value.path().read_bytes()==(out / "crowd.json").read_bytes()
    page.select_option("#mode", index=4)
    assert "T 00" in text("#clock")
    click("北")
    click("采果 (4,0)")
    assert text("#feedback")=="果 +1"
    page.select_option("#mode", index=3)
    assert "T 03" in text("#clock")
    assert not errors, errors
    print(size, data["fingerprint"], "passed")
    page.close()


with sync_playwright() as api:
    browser = api.chromium.launch(executable_path=os.environ.get("PLAY_CHROME"))
    for mobile in (False, True):
        play(browser, mobile)
    browser.close()
