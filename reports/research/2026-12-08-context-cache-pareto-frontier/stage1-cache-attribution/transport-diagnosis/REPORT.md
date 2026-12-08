# Stage 1 transport diagnosis

## Finding

In the current execution context, the direct path fails before TCP or TLS. Two system lookups for `maas.qianwenaiapi.com` returned `socket.gaierror`, `EAI_AGAIN` (errno −3), in 2.035 ms and 0.022 ms. A third connection-only probe through the patched sender classified the same errno in the DNS phase at 1.515 ms. Both UDP and TCP/53 controls against public recursive DNS servers returned `ENETUNREACH` (errno 101), and the process reported no visible IPv4 default route. The target never produced an address for a direct TCP handshake. As a result, end-to-end TCP and TLS to MaaS are unverified in this execution context. All probes stopped before HTTP.

The proxy difference is a plausible explanation for a successful historical path and a failed direct path. It does not identify the exception on the original slot, reconstruct the historical egress, or show that the provider never received the original POST.

| Item | Previously successful SWI sender | Halted Stage 1 sender |
|---|---|---|
| Client | `urllib.request.build_opener(RejectRedirect())` | `http.client.HTTPSConnection` |
| Proxy selection | Standard `ProxyHandler` may honor the HTTPS proxy and bypass list | Direct target connection with no automatic HTTPS proxy or tunnel |
| Endpoint | Same pinned MaaS host and Chat Completions path | Same pinned host and path |
| Timeout | 60 s passed to `OpenerDirector.open` | 60 s passed to `HTTPSConnection` |
| Pre-response observability | Historical archive does not resolve how the route was selected | Exception grouped under `send_outcome_uncertain` without error type, errno or elapsed time |

Uppercase and lowercase HTTPS proxy and bypass variables are present in the current context. The current bypass list does not exempt the MaaS hostname. Proxy endpoints and credentials are not recorded here. An independent CONNECT-only attempt via the environment-selected HTTP proxy timed out before a completed tunnel (about 4,005 ms with a 4-second diagnostic socket timeout). This test did not distinguish reaching the proxy from waiting for CONNECT and did not reach target TLS. It sent no HTTP request to the model service. The sender comparison is a source and runtime configuration observation. The two 60 s socket settings do not establish the timeout behavior of an operating-system resolver. [Python urllib proxy behavior](https://docs.python.org/3.12/library/urllib.request.html#urllib.request.ProxyHandler) · [Python HTTPSConnection and tunnels](https://docs.python.org/3.12/library/http.client.html#http.client.HTTPSConnection)

## Historical slot and cost

The redacted archive at `753b38a8a3749d57cba0ec8165e0ea86e7b89264` contains one durable reservation for slot 1 at `2026-12-08T08:10:59.515815+00:00`, one terminal `send_outcome_uncertain` event, and no HTTP headers or service receipt. The old catch suppressed the exception and omitted a timestamp or duration on the terminal event. The archived summary and the original operator code therefore cannot recover the exception class, errno, phase, duration, or service acceptance. The original local ledger modification time was about 6.15 ms after its recorded reservation timestamp. That is a filesystem-write interval, not an instrumented failure duration, and does not identify the stage. There is no evidence from slot 1 about the model, SWI, Context, or Token gate. The other 35 slots were unrun.

The archived analysis retains **CNY 1.8291456** against slot 1 with **CNY 0** in completed-receipt estimates. Actual billable use remains **unknown**. The account usage console was checked and required sign-in. No account usage rows or invoice entries were accessible. When account evidence becomes available, reconcile the Qwen MaaS metered model around **2026-12-08 16:10:59 UTC+08:00**, using only redacted matching usage or billing details. An absence in the bill alone is not proof a request never reached the service. The original LIVE directory and the historical audit were left untouched. [Historical audit](https://github.com/riddle51/project-demiurge/tree/753b38a8a3749d57cba0ec8165e0ea86e7b89264/reports/research/2026-12-08-context-cache-pareto-frontier/stage1-cache-attribution/live-attempt-2026-12-08)

## Transport-only patch

The [minimal patch](stage1-transport-observability.patch) applies to the exact operator runner recovered by applying the archived Stage 1 risk screen patch to its source at `753b38a`. It reports DNS, TCP connect, TLS handshake, request send, response wait and response read failures. Each record keeps a fixed error category, a standard exception type, numeric errno when available, stage duration, total elapsed time and whether request bytes could have been sent. It omits raw exception text, proxy endpoints, headers, credentials and request/response contents. The existing terminal reason and budget retention still apply. A DNS, TCP or TLS failure in this instrumented path establishes that this attempt reached no HTTP write.

Proxy routing is intentionally a separate question. This patch retains direct TLS, SNI, certificate verification, the single allowlisted target, no HTTP redirects and no second HTTP attempt. The TCP connector preserves the standard same-host address selection before any HTTP bytes are written. If a proxy route is considered later, verify an approved fixed tunnel with a non-model TLS-only probe and review that routing change independently. The 36 slots, 20 exact request bodies, deck digest, gates, model controls and historical audit are untouched.

## Offline verification

The [standalone tests](test_transport.py) inject all six failures through the patched sender. They assert one durable reservation, 35 unrun slots, retained budget, header placement, exact first-body hash, safe error fields and rejection of a second run into a fixture directory. A 302 fixture confirms no redirect or second request. CLI `check` verifies the untouched deck and `analyze` reproduces the archived redacted ledger output byte-for-byte. No credential lookup or model request is involved.

For independent verification, I reconstructed the runner in a fresh directory from the recorded archive, applied the archived risk-screen patch and then the transport patch, and independently reran all seven tests. The frozen deck and manifest stayed byte-identical; the 36-slot CLI check passed and the historical ledger analysis matched byte-for-byte.

After applying both patches to a copy of the archive, set `STUDY_DIR` to the absolute patched study directory. From the existing verified candidate source checkout, use:

~~~sh
export PYTHONPATH="$PWD:$STUDY_DIR" PYTHONDONTWRITEBYTECODE=1
python "$STUDY_DIR/stage1-cache-attribution/transport-diagnosis/test_transport.py"
python "$STUDY_DIR/stage1.py" check
~~~

The review point is transport evidence and account reconciliation. The interrupted model campaign is closed to rerun.
