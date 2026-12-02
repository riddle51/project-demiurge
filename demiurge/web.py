"""Local research web UI for recorded and newly simulated offline runs."""

from argparse import ArgumentParser
from copy import deepcopy
from functools import lru_cache
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Lock

from .experiment import replay, run_experiment
from .world import canonical, load_scenario, strict_json

APP = Path(__file__).with_name("webui")
ROOT = APP.parent.parent
MAX_TICKS = 360


def verified_requests(trace):
    records = []

    def capture(entry, arguments):
        records.append({**deepcopy(entry), "input": deepcopy(arguments[0])})

    replay(trace, on_request=capture)
    return records


@lru_cache(maxsize=1)
def default_recording():
    trace = strict_json((ROOT / "runs/demo/trace.json").read_text(encoding="utf-8"))
    metrics = strict_json((ROOT / "reports/r1/batch/final/metrics.json").read_text(encoding="utf-8"))
    return {"trace": trace, "requests": verified_requests(trace), "experiments": metrics}


def render_app(*, live):
    data = {**default_recording(), "live": live, "max_ticks": MAX_TICKS}
    encoded = canonical(data).replace("&", r"\u0026").replace("<", r"\u003c").replace(">", r"\u003e")
    template = (APP / "index.html").read_text(encoding="utf-8")
    return (template.replace("<!-- STYLES -->", (APP / "styles.css").read_text(encoding="utf-8"))
            .replace("<!-- SCRIPT -->", (APP / "app.js").read_text(encoding="utf-8"))
            .replace("<!-- DATA -->", encoded))


def offline_run(settings):
    if not isinstance(settings, dict) or settings.keys() != {"seed", "ticks", "rule_mode"}:
        raise ValueError("请提供种子、时长和规则模式。")
    seed, ticks = settings["seed"], settings["ticks"]
    if (type(seed) is not int or not -(2**31) <= seed < 2**31
            or type(ticks) is not int or not 1 <= ticks <= MAX_TICKS):
        raise ValueError(f"种子须为 32 位有符号整数，时长须为 1–{MAX_TICKS} ticks。")
    if settings["rule_mode"] not in ("open", "fixed"):
        raise ValueError("未知规则模式。")
    config = load_scenario()
    config["rule_mode"] = settings["rule_mode"]
    trace, snapshot = run_experiment(config, seed, ticks)
    initial_rules = [rule for rule in snapshot["world"]["rules"].values() if rule["source"] == "fixed_fixture"]
    return {"trace": trace, "requests": verified_requests(trace), "initial_rules": initial_rules}


def serve(host, port):
    page = render_app(live=True).encode("utf-8")
    run_lock = Lock()

    class Handler(BaseHTTPRequestHandler):
        def send(self, status, payload, mime="application/json"):
            body = payload if isinstance(payload, bytes) else canonical(payload).encode("ascii")
            self.send_response(status)
            self.send_header("Content-Type", f"{mime}; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            if self.path in ("/", "/index.html"):
                self.send(HTTPStatus.OK, page, "text/html")
            elif self.path == "/health":
                self.send(HTTPStatus.OK, {"status": "ready"})
            else:
                self.send(HTTPStatus.NOT_FOUND, {"error": "未找到页面。"})

        def do_POST(self):
            if self.path != "/api/run":
                self.send(HTTPStatus.NOT_FOUND, {"error": "未找到接口。"})
                return
            if self.headers.get_content_type() != "application/json":
                self.send(HTTPStatus.UNSUPPORTED_MEDIA_TYPE, {"error": "请求格式须为 JSON。"})
                return
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if not 0 < length <= 1024:
                    raise ValueError("请求长度超出允许范围。")
                settings = strict_json(self.rfile.read(length).decode("utf-8"))
                if not run_lock.acquire(blocking=False):
                    self.send(HTTPStatus.TOO_MANY_REQUESTS, {"error": "已有模拟正在运行，请稍后再试。"})
                    return
                try:
                    result = offline_run(settings)
                finally:
                    run_lock.release()
            except (ValueError, RecursionError) as exc:
                self.send(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
                return
            self.send(HTTPStatus.OK, result)

    with ThreadingHTTPServer((host, port), Handler) as http:
        print(f"Demiurge Web UI listening on http://{host}:{http.server_port}", flush=True)
        http.serve_forever()


def main():
    parser = ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    build = sub.add_parser("build", help="build a self-contained offline HTML")
    build.add_argument("--out", type=Path, default=Path("runs/webui/index.html"))
    server = sub.add_parser("serve", help="display recordings and run offline simulations")
    server.add_argument("--host", default="127.0.0.1")
    server.add_argument("--port", type=int, default=3000)
    args = parser.parse_args()
    if args.command == "build":
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(render_app(live=False), encoding="utf-8")
        print(args.out)
    else:
        serve(args.host, args.port)


if __name__ == "__main__":
    main()
