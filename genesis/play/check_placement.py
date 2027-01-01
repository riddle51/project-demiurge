"""Offline file smoke test. Adapted from this project's play/check.py."""
import os
from pathlib import Path

from playwright.sync_api import sync_playwright


def exercise(browser, mobile):
    page = browser.new_page(viewport={"width": 390 if mobile else 1366, "height": 850},
                            is_mobile=mobile, has_touch=mobile)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("request", lambda r: errors.append(r.url) if not r.url.startswith("file:") else None)
    page.set_default_timeout(3000)
    page.goto(Path(__file__).with_name("index.html").resolve().as_uri())
    page.select_option("#mode", label="离线候选 · 满包存取")

    def click(selector, label=""):
        button = page.locator(selector).filter(has_text=label)
        button.tap() if mobile else button.click()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")

    def text(selector):
        return page.locator(selector).inner_text()

    clock = text("#clock")
    click('[aria-label^="3,2 "]')
    click("#bag button", "纤维")
    assert clock == text("#clock") and "1/4" in text("#things")
    assert "4 / 4" in text("#stats")
    click("#actions button", "存入 材料 · 纤维 ×3")
    assert "同拍死亡可能挤移" in text("#feedback") and "3 / 4" in text("#stats")
    click('[aria-label^="3,2 "]')
    assert "2/4" in text("#things")
    click("#actions button", "拾纤维 ×3")
    assert "4 / 4" in text("#stats")
    click('[aria-label^="4,1 "]')
    click("#actions button", "放下 材料 · 纤维 ×3")
    assert "已满" in text("#feedback") and "4 / 4" in text("#stats")
    click('[aria-label^="4,2 "]')
    click("#actions button", "放下 材料 · 纤维 ×3")
    assert "3 / 4" in text("#stats")
    for index in (1, 2):
        page.select_option("#mode", index=index)
        assert "原始帧" in text("#roles") and not page.locator("#actions button").count()
    assert not errors, errors
    print(browser.version, "mobile" if mobile else "desktop", "passed")
    page.close()


with sync_playwright() as api:
    browser = api.chromium.launch(executable_path=os.getenv("PLAY_CHROME"))
    for mobile in (False, True):
        exercise(browser, mobile)
    browser.close()
