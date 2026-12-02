"""Optional Chromium check for the local Web UI. Run the web server first."""

import argparse
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


def check(page, url, screenshot):
    errors = []
    page.on("pageerror", lambda event: errors.append(str(event)))
    page.goto(url)
    expect(page.get_by_role("heading", name="模拟总览")).to_be_visible()
    expect(page.locator("#metric-tick")).to_have_text("19 / 120")
    expect(page.locator("#metric-living")).to_have_text("4 / 4")
    expect(page.locator("#world-map")).to_be_visible()
    assert page.locator("#world-map").evaluate("(canvas) => canvas.getContext('2d').getImageData(50, 50, 1, 1).data[3]") == 255
    if screenshot:
        page.screenshot(path=screenshot, full_page=True)

    page.get_by_role("button", name="石斧 ×1", exact=True).click()
    expect(page.locator("#object-events")).to_contain_text("制作完成")
    expect(page.locator("#object-events")).to_contain_text("使用工具能力")
    page.get_by_role("button", name="关闭物品详情").click()
    page.get_by_role("button", name="Bo", exact=True).click()
    page.get_by_role("button", name="居民视角").click()
    expect(page.locator("#map-caption-title")).to_contain_text("Bo")
    page.get_by_text("完整 Context", exact=False).click()
    expect(page.locator("#resident-detail")).to_contain_text("You are resident bo")
    page.get_by_role("button", name="下一个 tick").click()
    expect(page.locator("#metric-tick")).to_have_text("20 / 120")
    page.get_by_role("button", name="播放", exact=True).click()
    expect(page.locator("#metric-tick")).not_to_have_text("20 / 120")
    page.get_by_role("button", name="暂停", exact=True).click()

    page.get_by_role("button", name="事件归档", exact=True).click()
    page.locator("#event-search").fill("刻写")
    expect(page.locator("#archive-events")).to_contain_text("刻写笔记")
    page.get_by_role("button", name="T16", exact=True).click()
    expect(page.locator("#metric-tick")).to_have_text("16 / 120")
    page.get_by_role("button", name="规则注册表", exact=True).click()
    expect(page.locator("#registry-list")).to_contain_text("石斧")
    page.get_by_role("button", name="工艺提案被拒绝", exact=True).click()
    expect(page.locator("#judgments .event-detail")).to_contain_text("provider_rejected")
    page.get_by_role("button", name="实验结果", exact=True).click()
    expect(page.locator("#experiment-list tr")).to_have_count(17)
    page.get_by_role("button", name="长程恢复", exact=True).click()
    expect(page.locator("#experiment-detail")).to_contain_text("10,000 ticks")
    with page.expect_download() as got:
        page.get_by_role("button", name="下载指标", exact=True).click()
    assert got.value.suggested_filename == "demiurge-r1-metrics.json"

    page.locator("#import-file").set_input_files({"name": "broken.json", "mimeType": "application/json", "buffer": b"{}"})
    expect(page.locator("#notice")).to_have_class("notice error")
    page.locator("#import-file").set_input_files("runs/demo/trace.json")
    expect(page.locator("#source")).to_have_text("已导入 · 本地")
    with page.expect_download() as got:
        page.get_by_role("button", name="下载当前轨迹").click()
    assert got.value.suggested_filename == "demiurge-42-trace.json"

    page.get_by_role("button", name="新建模拟", exact=True).click()
    page.locator("#run-seed").fill("7")
    page.locator("#run-ticks").fill("24")
    page.locator("#run-mode").select_option("fixed")
    page.get_by_role("button", name="运行模拟", exact=True).click()
    expect(page.locator("#source")).to_have_text("新生成 · 离线")
    expect(page.locator("#page-subtitle")).to_contain_text("Seed 7")
    expect(page.locator("#metric-rules")).to_have_text("2")
    for width in (1024, 768, 390):
        page.set_viewport_size({"width": width, "height": 900})
        assert not page.evaluate("document.documentElement.scrollWidth > innerWidth"), f"overflow at width {width}"
    assert not errors, errors


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--url", default="http://127.0.0.1:3000")
    parser.add_argument("--screenshot", type=Path)
    args = parser.parse_args()
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path="/usr/bin/chromium", args=["--no-sandbox"])
        check(browser.new_page(viewport={"width": 1440, "height": 1010}), args.url, args.screenshot)
        print(f"Chromium {browser.version}: playback, resident scope, Context, rule details, experiment metrics, import, export, offline run, and responsive layout passed")
