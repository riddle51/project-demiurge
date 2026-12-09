import errno
import io
import os
import socket
import ssl
from unittest.mock import patch
from urllib.error import URLError
from urllib.parse import urlsplit
from tools.post_swm_swi_stage1 import send_maas
from stage1 import ENDPOINT, direct_sender

TARGET = urlsplit(ENDPOINT).hostname
PROXY = "fixture-proxy.invalid"
BODY = b'{"fixture":true}'
KEY = "offline-placeholder"
MATRIX = [
    ("HTTPS_PROXY only", {"HTTPS_PROXY": f"http://{PROXY}:3128"}, PROXY),
    ("https_proxy only", {"https_proxy": f"http://{PROXY}:3128"}, PROXY),
    ("NO_PROXY matches", {"HTTPS_PROXY": f"http://{PROXY}:3128", "NO_PROXY": TARGET}, TARGET),
    ("HTTP_PROXY only", {"HTTP_PROXY": f"http://{PROXY}:3128"}, TARGET),
    ("proxy unset", {}, TARGET),
]
for label, env, want in MATRIX:
    found = []
    def resolve(host, *args, **kwargs):
        found.append(host)
        raise socket.gaierror(socket.EAI_AGAIN, "synthetic")
    with patch.dict(os.environ, env, clear=True), patch("socket.getaddrinfo", resolve), patch("socket.socket", side_effect=AssertionError("real network forbidden")):
        for sender in (send_maas, direct_sender):
            try:
                sender(KEY)(BODY, lambda _: None)
            except (URLError, OSError): pass
            else: raise AssertionError("simulated DNS error not raised")
    assert found == [want, TARGET], found
    print(label, "urllib=" + ("proxy" if found[0] == PROXY else "target"), "direct=target")

HTTP_OK = b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n{}"
HTTP_REDIRECT = b"HTTP/1.1 302 Found\r\nLocation: https://elsewhere.invalid/\r\nContent-Length: 0\r\n\r\n"
class FakeSock:
    def __init__(self, reply):
        self.reply = reply
        self.writes = []
    def makefile(self, *args, **kw):
        return io.BytesIO(self.reply)
    def sendall(self, data):
        self.writes.append(bytes(data))
    def close(self): pass
    def setsockopt(self, *args): pass

for label, connect_response, target_response, tls_failure, expect_status in [
    ("proxy 200 then target 200", 200, HTTP_OK, False, [200]),
    ("proxy 403", 403, HTTP_OK, False, []),
    ("proxy 200 then TLS failure", 200, HTTP_OK, True, []),
    ("proxy 200 then target redirect 302", 200, HTTP_REDIRECT, False, [302]),
]:
    tunnel = FakeSock(f"HTTP/1.1 {connect_response} Fixture\r\n\r\n".encode())
    target = FakeSock(target_response)
    connections, tls, statuses = [], [], []
    def connect(address, *args, **kwargs):
        connections.append(address)
        return tunnel
    def wrap(ctx, stream, *, server_hostname):
        assert stream is tunnel
        tls.append(server_hostname)
        if tls_failure:
            raise ssl.SSLCertVerificationError("synthetic")
        return target
    with patch.dict(os.environ, {"HTTPS_PROXY": f"http://{PROXY}:3128"}, clear=True), patch("socket.create_connection", connect), patch("socket.socket", side_effect=AssertionError("real network forbidden")), patch.object(ssl.SSLContext, "wrap_socket", wrap):
        try:
            send_maas(KEY)(BODY, statuses.append)
        except URLError:
            assert not expect_status
    clear = b"".join(tunnel.writes)
    encrypted = b"".join(target.writes)
    assert connections == [(PROXY, 3128)]
    assert clear.startswith(b"CONNECT " + TARGET.encode() + b":443 ")
    assert KEY.encode() not in clear and BODY not in clear
    assert tls == ([TARGET] if connect_response == 200 else [])
    assert statuses == expect_status
    assert encrypted.count(b"POST ") == bool(expect_status)
    if expect_status:
        assert encrypted.endswith(BODY) and (b"Bearer " + KEY.encode()) in encrypted
    print(label, "dial_attempts=1", "target_POST=" + str(bool(encrypted)), "callback=" + str(statuses))

with open("/proc/net/route") as f:
    routes = f.read().splitlines()[1:]
print("visible_ipv4_default_route:", any(row.split()[1]=="00000000" and (int(row.split()[3],16)&1) for row in routes if len(row.split())>=4))

# Counterfactual: the same low-level client reaches a proxy if explicitly configured.
from http.client import HTTPSConnection
sim_proxy = FakeSock(b"HTTP/1.1 200 Connection Established\r\n\r\n")
sim_target = FakeSock(HTTP_OK)
peers = []
def dial(address, *args, **kwargs):
    peers.append(address)
    return sim_proxy
def verify_tls(ctx, stream, *, server_hostname):
    assert stream is sim_proxy and server_hostname == TARGET
    return sim_target
with patch("socket.create_connection", dial), patch.object(ssl.SSLContext, "wrap_socket", verify_tls), patch("socket.socket", side_effect=AssertionError("real network forbidden")):
    c = HTTPSConnection(PROXY, 3128, timeout=60)
    try:
        c.set_tunnel(TARGET, 443)
        c.connect()
    finally:
        c.close()
assert peers == [(PROXY, 3128)] and b"".join(sim_proxy.writes).startswith(b"CONNECT ")
assert not sim_target.writes
print("explicit set_tunnel: same HTTPSConnection now selects configured proxy, no target POST")

# Reproduce the historical loss of information, not the historical network failure.
from tempfile import TemporaryDirectory
from pathlib import Path
from http.client import RemoteDisconnected
import stage1
deck = stage1.load_deck()
failures = [
    ("dns", socket.gaierror(socket.EAI_AGAIN, "synthetic")),
    ("tcp", ConnectionRefusedError(errno.ECONNREFUSED, "synthetic")),
    ("tls", ssl.SSLCertVerificationError("synthetic")),
    ("request_write", BrokenPipeError(errno.EPIPE, "synthetic")),
    ("response_wait", RemoteDisconnected("synthetic")),
]
with patch("socket.socket", side_effect=AssertionError("no socket")), TemporaryDirectory() as temp:
    for phase, error in failures:
        def send(_, on_status):
            raise error
        path = stage1.campaign(Path(temp) / phase, deck, "fixture", send, "offline-dry-run")
        row = stage1.analyze(path, deck)["terminal"]
        assert row == {"event": "stopped", "slot": 1, "reason": "send_outcome_uncertain"}, row
        print(phase, "=>", row["reason"])
