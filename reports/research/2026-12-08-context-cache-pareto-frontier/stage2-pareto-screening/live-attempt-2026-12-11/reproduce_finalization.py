"""Reproduce both exit shapes through the Stage 2 mock CLI with sockets blocked."""

import json
from contextlib import redirect_stdout
from http.client import RemoteDisconnected
from io import StringIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import stage2


def run(deck, sources, folder, interrupt):
    exchange = stage2.Campaign.exchange
    append = stage2.Ledger.append
    diagnostic = stage2.TransportFailure("proxy_connect", RemoteDisconnected(), 54.68)

    def fault(_body, _status):
        raise diagnostic

    def inject(campaign, specimen, operation, body):
        campaign.sender = fault
        return exchange(campaign, specimen, operation, body)

    def append_then_interrupt(ledger, row):
        append(ledger, row)
        if interrupt and row["event"] == "send_uncertain":
            raise KeyboardInterrupt

    argv = ["stage2.py", "mock", "--deck", str(deck), "--sources", str(sources), "--out", str(folder)]
    with patch("sys.argv", argv), patch.object(stage2.Campaign, "exchange", inject), \
            patch.object(stage2.Ledger, "append", append_then_interrupt), redirect_stdout(StringIO()):
        try:
            stage2.main()
        except KeyboardInterrupt:
            assert interrupt, "unexpected interruption in normal stop test"
        else:
            assert not interrupt, "interruption did not propagate"
    rows = [json.loads(line) for line in (folder / "ledger-redacted.jsonl").read_text().splitlines()]
    assert rows[2]["transport"] == diagnostic.details
    events = [row["event"] for row in rows]
    summary = folder / "summary.json"
    expected = ["campaign", "reserved", "send_uncertain"] + ([] if interrupt else ["stopped"])
    assert events == expected and summary.exists() != interrupt
    if summary.exists():
        value = json.loads(summary.read_text())
        assert value["attempts"] == 1 and value["dreams"] == 0
        assert value["stop"] == "transport outcome uncertain"
        assert value["new_pending_CNY"] == value["historical_pending_CNY"] == "1.8291456"
    print(json.dumps({"interrupt_after_durable_failure": interrupt, "events": events,
                      "summary": summary.exists(), "transport": diagnostic.details}))


if __name__ == "__main__":
    import sys

    deck, sources = (Path(arg).resolve() for arg in sys.argv[1:])
    with TemporaryDirectory(prefix="stage2-finalization-") as temp:
        for interrupt in (False, True):
            run(deck, sources, Path(temp) / str(interrupt), interrupt)
