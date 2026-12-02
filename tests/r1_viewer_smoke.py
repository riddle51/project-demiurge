"""Headless browser checks for the researcher-only verified recording."""
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path="/usr/bin/chromium", args=["--no-sandbox"])
    page = browser.new_page(viewport={"width": 1280, "height": 900})
    page.context.set_offline(True)
    errors = []
    page.on("pageerror", lambda event: errors.append(str(event)))
    page.set_content(Path("runs/r1/research.html").read_text(encoding="utf-8"))
    scope = page.get_by_role("combobox", name="Research perspective")
    detail = page.locator("#research-detail")
    expect(detail).to_contain_text("You are resident ada")
    expect(detail).not_to_contain_text("You are resident bo")
    page.locator("#timeline").focus()
    page.keyboard.press("End")
    page.get_by_role("combobox", name="Select resident").select_option("bo")
    expect(detail).to_contain_text("You are resident bo")
    expect(detail).not_to_contain_text("You are resident ada")
    scope.select_option("dream")
    expect(detail).to_contain_text("Recipe: stone=1 wood=2; shape,bind")
    expect(detail).to_contain_text("epoch_after")
    scope.select_option("rule")
    expect(detail).to_contain_text("rule_registered")
    expect(detail).to_contain_text("provider_rejected")
    scope.select_option("object")
    page.get_by_role("combobox", name="Tracked object").select_option("i000008")
    expect(detail).to_contain_text("craft_completed")
    expect(detail).to_contain_text("capability_used")
    page.screenshot(path="runs/r1/research.png", full_page=True)
    assert not errors, errors
    print(f"Chromium {browser.version}: authored context, Dream input and result, both adjudications, and object history verified offline")
