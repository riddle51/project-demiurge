"""Optional isolated Helium window. The Node host owns the save and all commands."""
import argparse
import os
import subprocess
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import Error, sync_playwright

ROOT = Path(__file__).resolve().parent
ARGS = ["--disable-extensions", "--no-proxy-server",
        "--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE 127.0.0.1"]


@contextmanager
def local(folder, mode):
    cmd = ["node", str(ROOT / "serve.cjs"), mode]
    if folder is not None:
        cmd.append(folder)
    process = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                               text=True, encoding="utf-8")
    try:
        save = process.stdout.readline().strip()
        url = process.stdout.readline().strip()
        if not url.startswith("http://127.0.0.1:"):
            raise RuntimeError("Local host failed to start")
        print("Save:", save, flush=True)
        yield url
    finally:
        process.communicate("quit\n", timeout=10)
        if process.returncode:
            raise RuntimeError("Local host exited with an error")


@contextmanager
def isolated(headless):
    helium = Path(os.environ.get("LOCALAPPDATA", "")) / "imput/Helium/Application/chrome.exe"
    binary = os.environ.get("PLAY_CHROME") or (str(helium) if helium.is_file() else None)
    with sync_playwright() as api:
        browser = api.chromium.launch(executable_path=binary, args=ARGS, headless=headless)
        try:
            yield browser
        finally:
            browser.close()


def loopback(route):
    url = urlsplit(route.request.url)
    if url.scheme == "http" and url.hostname == "127.0.0.1":
        route.continue_()
    else:
        route.abort()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=["cross", "crowd", "inventory", "archive"], nargs="?", default="cross")
    parser.add_argument("folder", nargs="?")
    args = parser.parse_args()
    with local(args.folder, args.mode) as url, isolated(False) as browser:
        page = browser.new_page(no_viewport=True)
        page.route("**/*", loopback)
        print("Close the game tab to stop.", flush=True)
        try:
            page.goto(url, wait_until="commit")
            page.wait_for_selector("body[data-version]")
            page.wait_for_event("close", timeout=0)
        except Error:
            if not page.is_closed() and browser.is_connected():
                raise RuntimeError("Game window failed to load") from None


if __name__ == "__main__":
    main()
