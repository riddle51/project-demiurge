"""Optional Chromium smoke check. The simulator itself only uses the standard library."""

import argparse
from pathlib import Path
import tempfile

from playwright.sync_api import expect, sync_playwright

from demiurge.experiment import run_experiment, write_experiment
from demiurge.providers import ScriptedResidentProvider
from demiurge.world import load_scenario


PAYLOAD = '</script><script>document.body.dataset.injected="yes"</script>'


class TextProvider(ScriptedResidentProvider):
    def decide(self, context, tool_schema):
        view = context["messages"][-1]["data"]
        if view["self"]["id"] == "ada" and view["tick"] == 1:
            note = next(item for item in view["items"] if item["type"] == "field_note")
            return {"kind": "write", "item": note["id"], "text": PAYLOAD}
        return {"kind": "wait"}


def open_export(page, path):
    # Managed Chromium can block file URLs. Load the actual self-contained file's bytes
    # in a fresh offline page so the smoke check requires no preview server.
    page.set_content(path.read_text(encoding="utf-8"))


def check(browser, demo, screenshot):
    page = browser.new_page(viewport={"width": 1440, "height": 1050})
    page.context.set_offline(True)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    open_export(page, demo)
    expect(page.get_by_role("heading", name="Valley")).to_be_visible()
    expect(page.locator("#mode")).to_have_text("Offline fixture")
    expect(page.locator("#map button")).to_have_count(144)
    expect(page.locator("#tick")).to_have_text("14")
    expect(page.locator("#events")).to_contain_text("cutting applied")
    expect(page.locator("#perception")).to_contain_text("Ground items")
    page.get_by_role("button", name="Next tick").click()
    expect(page.locator("#tick")).to_have_text("15")
    page.get_by_role("button", name="Previous tick").click()
    expect(page.locator("#tick")).to_have_text("14")
    page.get_by_role("button", name="Play", exact=True).click()
    expect(page.locator("#tick")).not_to_have_text("14")
    page.get_by_role("button", name="Pause", exact=True).click()
    page.get_by_role("button", name="First tick").click()
    expect(page.locator("#tick")).to_have_text("0")
    page.locator("#timeline").focus()
    page.keyboard.press("End")
    expect(page.locator("#tick")).to_have_text("120")
    page.get_by_role("combobox", name="Select resident").select_option("bo")
    expect(page.locator("#inventory")).to_contain_text("Stone hatchet")
    expect(page.locator("#dream")).to_contain_text("Recipe: stone=1 wood=2; shape,bind")
    page.get_by_role("combobox", name="Filter events").select_option("rule")
    expect(page.locator("#rules")).to_contain_text("1 reuse")
    hit = page.get_by_role("button", name="bo · Registry hit", exact=False)
    expect(hit).to_be_visible()
    hit.click()
    expect(page.locator("#tick")).to_have_text("36")
    assert page.evaluate("""() => {
        const noteTop = document.querySelector(".dream-note").getBoundingClientRect().top;
        return Array.from(document.querySelectorAll(".dream-text"))
            .every((text) => text.getBoundingClientRect().bottom <= noteTop);
    }"""), "Dream text overlaps the compact metrics"
    if screenshot:
        page.screenshot(path=screenshot, full_page=True)
    for width in (820, 390, 320):
        page.set_viewport_size({"width": width, "height": 820})
        assert page.evaluate("document.documentElement.scrollWidth === innerWidth"), f"overflow at {width}px"
    assert not errors, errors
    page.close()


def check_authored_text(browser):
    with tempfile.TemporaryDirectory() as folder:
        trace, snapshot = run_experiment(load_scenario(), 42, 2, resident_provider=TextProvider())
        write_experiment(folder, trace, snapshot)
        page = browser.new_page()
        page.context.set_offline(True)
        open_export(page, Path(folder) / "index.html")
        page.get_by_role("button", name="Next tick").click()
        expect(page.locator("#events")).to_contain_text(PAYLOAD)
        assert page.locator("body").get_attribute("data-injected") is None
        page.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--browser", default="/usr/bin/chromium")
    parser.add_argument("--demo", type=Path, default=Path("runs/demo/index.html"))
    parser.add_argument("--screenshot")
    args = parser.parse_args()
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=args.browser, args=["--no-sandbox"])
        check(browser, args.demo, args.screenshot)
        check_authored_text(browser)
        print(f"Chromium {browser.version}: self-contained export, offline controls, observations, Dream, rule drill-down, three responsive widths and inert authored text passed")
