"""Offline tests for the Stage 1 transport and durable stop ledger."""

import errno
from http.client import RemoteDisconnected
from pathlib import Path
import socket
import ssl
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import MagicMock, patch
from urllib.parse import urlsplit

import stage1 as runner

ADDRESS = ("192.0.2.25", 443)
FAULT_TEXT = "private fixture exception text"
AUTH_MARKER = "fixture-value-not-a-live-secret"
FAULTS = (
    ("dns", socket.gaierror(socket.EAI_AGAIN, FAULT_TEXT), "dns_error"),
    ("tcp_connect", ConnectionRefusedError(errno.ECONNREFUSED, FAULT_TEXT), "io_error"),
    ("tls_handshake", ssl.SSLCertVerificationError(1, FAULT_TEXT), "certificate_error"),
    ("request_send", BrokenPipeError(errno.EPIPE, FAULT_TEXT), "io_error"),
    ("await_response", RemoteDisconnected(FAULT_TEXT), "http_error"),
    ("response_read", TimeoutError(errno.ETIMEDOUT, FAULT_TEXT), "timeout"),
)


class TestTransport(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.deck = runner.load_deck()

    def exercise(self, stage=None, problem=None, http_status=200):
        root = Path(self.enterContext(TemporaryDirectory(prefix="stage1-transport-fixture-")))
        events = []
        plain = MagicMock(name="plain_fixture_socket")
        secured = MagicMock(name="secured_fixture_socket")
        response = MagicMock(name="fixture_response")
        response.status = http_status
        response.__enter__.return_value = response

        def step(label, value=None):
            def call(*_args, **_kwargs):
                events.append(label)
                if stage == label:
                    raise problem
                return value
            return call

        resolve = self.enterContext(patch.object(socket, "getaddrinfo", side_effect=step(
            "dns", [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ADDRESS)])))
        self.enterContext(patch.object(socket, "socket", return_value=plain))
        plain.connect.side_effect = step("tcp_connect")
        tls = self.enterContext(patch.object(ssl.SSLContext, "wrap_socket",
                                            side_effect=step("tls_handshake", secured)))
        conn = runner.ObservedDirectHTTPSConnection
        request = self.enterContext(patch.object(conn, "request", side_effect=step("request_send")))
        getresponse = self.enterContext(patch.object(conn, "getresponse", side_effect=step("await_response", response)))
        exact = self.deck["slots"][0]["body_sha256"]
        response.read.side_effect = step("response_read", b"fixture")
        send = runner.direct_sender(AUTH_MARKER)
        path = runner.campaign(root / "fixture-campaign", self.deck, "fixture", send, "offline-dry-run")
        raw = path.read_text(encoding="ascii")
        self.assertNotIn(FAULT_TEXT, raw)
        self.assertNotIn(AUTH_MARKER, raw)
        rows = [runner.strict_json(line) for line in raw.splitlines()]
        answer = runner.analyze(path, self.deck)
        self.assertEqual(answer["requests_reserved"], 1)
        self.assertEqual(answer["unrun"], 35)
        self.assertEqual(answer["budget"]["pending_slots"], [1])
        self.assertEqual(answer["budget"]["pending_reserved_CNY"], "1.8291456")
        self.assertEqual([r["body_sha256"] for r in rows if r["event"] == "reserved"], [exact])
        target = urlsplit(runner.ENDPOINT)
        resolve.assert_called_once_with(target.hostname, 443, type=socket.SOCK_STREAM)
        if tls.called:
            self.assertEqual(tls.call_args.kwargs, {"server_hostname": target.hostname})
        if request.called:
            method, route, body, headers = request.call_args.args
            self.assertEqual((method, route, runner.sha(body)), ("POST", target.path, exact))
            self.assertEqual(headers["Authorization"], "Bearer " + AUTH_MARKER)
        self.assertLessEqual(request.call_count, 1)
        self.assertLessEqual(getresponse.call_count, 1)
        with self.assertRaises(FileExistsError):
            runner.campaign(root / "fixture-campaign", self.deck, "fixture", send, "offline-dry-run")
        return answer, events, rows

    def check_fault(self, stage, problem, category):
        answer, events, rows = self.exercise(stage, problem)
        stages = [x[0] for x in FAULTS]
        self.assertEqual(events, stages[:stages.index(stage) + 1])
        terminal = answer["terminal"]
        self.assertEqual(terminal["reason"], "response_read_failed" if stage == "response_read"
                         else "send_outcome_uncertain")
        details = terminal["transport"]
        self.assertEqual(details["stage"], stage)
        self.assertEqual(details["exception_type"], type(problem).__name__)
        self.assertEqual(details["errno"], getattr(problem, "errno", None))
        self.assertEqual(details["category"], category)
        self.assertGreaterEqual(details["stage_elapsed_ms"], 0)
        self.assertGreaterEqual(terminal["elapsed_ms"], details["stage_elapsed_ms"])
        self.assertEqual(details["http_request_bytes_possible"], stages.index(stage) >= 3)
        self.assertEqual([r["http_status"] for r in rows if r["event"] == "headers"],
                         [200] if stage == "response_read" else [])

    def test_dns(self):
        self.check_fault(*FAULTS[0])

    def test_tcp_connect(self):
        self.check_fault(*FAULTS[1])

    def test_tls(self):
        self.check_fault(*FAULTS[2])

    def test_request_send(self):
        self.check_fault(*FAULTS[3])

    def test_await_response(self):
        self.check_fault(*FAULTS[4])

    def test_response_read(self):
        self.check_fault(*FAULTS[5])

    def test_redirect_has_no_second_request(self):
        answer, events, _ = self.exercise(http_status=302)
        self.assertEqual(answer["terminal"]["reason"], "non_200_response")
        self.assertEqual(answer["terminal"]["http_status"], 302)
        self.assertEqual(events.count("request_send"), 1)


if __name__ == "__main__":
    unittest.main(verbosity=2)
