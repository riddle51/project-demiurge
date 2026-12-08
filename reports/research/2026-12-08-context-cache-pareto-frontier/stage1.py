"""Operator-run Cache Attribution Stage 1.

Adapted from MAAS_CHAT and the pinned post_swm_swi_stage1.py single-route reservation, and
candidate native_tools.py's Wake controls and strict response decoding.
Frozen requests are never changed by a response. Only explicit run mode
can use an operator-injected credential, after an independent admission.
The paired deck and consent gate are original Project Demiurge research code.
"""

import argparse
from collections import Counter, defaultdict
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
import gzip
from hashlib import sha256
from http.client import HTTPSConnection, HTTPException
import os
from pathlib import Path
import re
from statistics import median
from time import monotonic_ns
from urllib.parse import urlsplit

from demiurge.actions import valid_action
from demiurge.native_tools import MAAS_MODEL, MAAS_RESIDENT, decode_call, definitions, safe_packet, text_result, wire_json
from demiurge.text_adapter import MAX_RESPONSE_BYTES
from demiurge.world import canonical, strict_json
from tools.post_swm_swi_stage1 import ENDPOINT

DECK_HASH = "ba5a345b298e75a18f34cdf81fdc901b881b8ccdd6e04ec66257ae9c4b5384bf"
CANDIDATE = "85cccf50b980c69dd2db70696b650518fdaac907"
STAGE = Path(__file__).resolve().with_name("stage1-cache-attribution")
KEY_VAR = "DEMIURGE_CONTEXT_CACHE_STAGE1_QWEN_API_KEY"
LIMIT = 36
TIER_CAP = 32_000
OUTPUT_CAP = 500
BILLING_OUTPUT_BOUND = OUTPUT_CAP + 10  # MAAS_CHAT documents up to 10 tokens of variance.


def require(ok, detail):
    if not ok:
        raise ValueError(detail)


def sha(raw):
    return sha256(raw).hexdigest()


def load(path):
    return strict_json(path.read_text(encoding="ascii"))


def packed(value):
    return (canonical(value) + "\n").encode("ascii")


def write_new(path, value):
    with path.open("xb") as output:
        output.write(packed(value))


def load_deck():
    raw = gzip.decompress((STAGE / "deck.json.gz").read_bytes())
    require(sha(raw) == DECK_HASH, "frozen deck digest mismatch")
    deck = strict_json(raw.decode("ascii"))
    manifest = load(STAGE / "manifest.json")
    require(manifest["requests"] == deck["slots"] and manifest["deck_sha256"] == DECK_HASH,
            "deck differs from published manifest")
    require(deck["route"] == ENDPOINT and deck["model"] == MAAS_MODEL and deck["source_commit"] == CANDIDATE,
            "route, model or provenance mismatch")
    require([row["slot"] for row in deck["slots"]] == list(range(1, LIMIT + 1)), "unexpected slot sequence")
    require(Counter(row["type"] for row in deck["slots"]) == {"repeat": 18, "growth": 18},
            "unexpected experiment split")
    require(set(deck["bodies"]) == {row["body_sha256"] for row in deck["slots"]}, "body coverage differs")
    arms_by_round = defaultdict(list)
    for row in deck["slots"]:
        body = deck["bodies"][row["body_sha256"]]
        payload = strict_json(body)
        controls = {k: v for k, v in payload.items() if k not in
                    {"model", "messages", "tools", "tool_choice", "parallel_tool_calls"}}
        require(wire_json(payload) == body and len(body.encode()) == row["body_B"]
                and sha(body.encode()) == row["body_sha256"] and controls == MAAS_RESIDENT
                and controls["max_completion_tokens"] == OUTPUT_CAP and payload["model"] == MAAS_MODEL,
                "body, model or frozen Wake controls changed")
        native = row["arm"] != "S0"
        require((native and payload.get("tools") == definitions() and payload.get("tool_choice") == "auto" and
                 payload.get("parallel_tool_calls") is False) or
                (not native and not {"tools", "tool_choice", "parallel_tool_calls"} & payload.keys()),
                "frozen schema changed")
        require(row["local_token_screen"] <= TIER_CAP and row["fits_escaped_hard_budget"]["C2"],
                "frozen body failed local triage")
        arms_by_round[row["case"], row["round"]].append(row["arm"])
    require(len(arms_by_round) == 12 and all(set(arms) == {"S0", "S1", "S2"} and len(arms) == 3
                                             for arms in arms_by_round.values()), "unbalanced deck")
    return deck


def amount(value, label):
    try:
        require(isinstance(value, str), f"{label} must be a decimal string")
        result = Decimal(value)
        require(result.is_finite() and 0 <= result <= 1_000_000, f"invalid {label}")
        return result
    except InvalidOperation as exc:
        raise ValueError(f"invalid {label}") from exc


def admission(review, deck):
    require(isinstance(review, dict) and review.get("deck_sha256") == DECK_HASH
            and review.get("endpoint") == ENDPOINT and review.get("request_model") == MAAS_MODEL,
            "review must identify this exact deck, MAAS endpoint and model")
    require(review.get("account_route") == "qwen-maas-pay-as-you-go" and review.get("approved") is True,
            "independent MAAS account approval required")
    for key in ("reviewer", "checked_at_utc", "region", "account_route_evidence", "billing_evidence",
                "rounding_evidence", "token_count_evidence"):
        require(isinstance(review.get(key), str) and review[key].strip(), f"missing {key}")
    version = review.get("effective_model_version")
    require(isinstance(version, str) and re.fullmatch(r"qwen3\.7-flash-\d{4}-\d{2}-\d{2}", version),
            "effective route snapshot must be verified")
    require(review.get("cached_usage_field") == "usage.prompt_tokens_details.cached_tokens"
            and review.get("pricing_tier_prompt_cap") == TIER_CAP,
            "billing field or admitted pricing tier does not match")
    require(review.get("token_method") in {"provider_full_request_count", "provider_confirmed_full_request_upper_bound"},
            "token evidence must cover the service-rendered request")
    bounds = review.get("prompt_token_upper_bounds")
    require(isinstance(bounds, dict) and set(bounds) == set(deck["bodies"]) and all(
        type(v) is int and 0 < v <= TIER_CAP for v in bounds.values()), "missing or unsafe per-hash token bound")
    tariff = review.get("tariff_CNY_per_million")
    require(isinstance(tariff, dict) and set(tariff) == {"input", "cache_hit", "output"}, "incomplete MAAS tariff")
    rates = {key: amount(tariff[key], f"{key} rate") for key in tariff}
    require(0 <= rates["cache_hit"] <= rates["input"] and rates["input"] > 0 and rates["output"] > 0,
            "inconsistent MAAS tariff")
    fee = amount(review.get("max_rounding_and_fees_CNY_per_request"), "request rounding and fees bound")
    budget = amount(review.get("approved_budget_CNY"), "approved budget")
    worst = sum((rates["input"] * bounds[r["body_sha256"]] + rates["output"] * BILLING_OUTPUT_BOUND)
                / 1_000_000 + fee for r in deck["slots"])
    require(0 < worst <= budget, "approved budget does not cover no-cache worst case")
    return {"review_sha256": sha(packed(review)), "effective_model_version": version,
            "approved_budget_CNY": str(budget), "admitted_no_cache_upper_CNY": str(worst),
            "rates": rates, "bounds": bounds}


class Ledger:
    def __init__(self, folder):
        folder.mkdir(mode=0o700)
        self.path = folder / "ledger-redacted.jsonl"
        self.path.touch(mode=0o600, exist_ok=False)
        for directory in (folder, folder.parent):
            fd = os.open(directory, os.O_RDONLY | os.O_DIRECTORY)
            try:
                os.fsync(fd)
            finally:
                os.close(fd)

    def append(self, row):
        with self.path.open("ab") as out:
            out.write(packed(row))
            out.flush()
            os.fsync(out.fileno())


def elapsed_ms(now, prior):
    return round((now - prior) / 1_000_000, 3) if prior is not None else None


def direct_sender(credential):
    """POST directly over TLS to the single pinned MAAS route without redirects."""
    route = urlsplit(ENDPOINT)

    def send(body, on_status):
        connection = HTTPSConnection(route.hostname, timeout=60)
        try:
            connection.request("POST", route.path, body, {"Authorization": "Bearer " + credential,
                "Content-Type": "application/json", "Accept": "application/json"})
            with connection.getresponse() as response:
                on_status(response.status)
                return response.read(MAX_RESPONSE_BYTES + 1)
        finally:
            connection.close()

    return send


def nonnegative(value):
    return value if type(value) is int and value >= 0 else None


def response_receipt(raw, body, slot, approved):
    if len(raw) > MAX_RESPONSE_BYTES:
        return {"response_envelope": "oversized", "response_bytes_lower_bound": len(raw), "stop": "response_limit"}
    try:
        decoded = strict_json(raw.decode("utf-8"))
    except (ValueError, RecursionError):
        decoded = None
    info = decoded if isinstance(decoded, dict) else {}
    # Keep usage even for a bad choice envelope. Decode before redacting; never retain content, IDs or reasoning text.
    supplied = info.get("usage")
    supplied = supplied if isinstance(supplied, dict) else {}
    details = supplied.get("prompt_tokens_details")
    output = supplied.get("completion_tokens_details")
    p = nonnegative(supplied.get("prompt_tokens"))
    h = nonnegative(details.get("cached_tokens")) if isinstance(details, dict) else None
    o = nonnegative(supplied.get("completion_tokens"))
    total = nonnegative(supplied.get("total_tokens"))
    reason_n = nonnegative(output.get("reasoning_tokens")) if isinstance(output, dict) else None
    packet = safe_packet(raw)
    if slot["arm"] == "S0":
        action, failure = text_result(packet, decision=True)
        failure = failure or (None if valid_action(action, 3) else "invalid_action")
    else:
        ids = {call["id"] for message in strict_json(body)["messages"] for call in message.get("tool_calls", [])}
        _, _, failure = decode_call(packet, ids, require_id=slot["arm"] == "S2")
    finish = packet.get("finish_reason")
    safe_finish = finish if finish in ("stop", "tool_calls", "length", "content_filter", None) else "other"
    model = info.get("model")
    allowed_models = (MAAS_MODEL, approved["effective_model_version"])
    safe_model = model if model in allowed_models else None
    stop = None
    if safe_model is None:
        stop = "response_model_unconfirmed"
    if None in (p, h, o) or h > p or (total is not None and total != p + o) or (reason_n is not None and reason_n > o):
        stop = "usage_missing_or_inconsistent"
    elif p > approved["bounds"][slot["body_sha256"]] or o > BILLING_OUTPUT_BOUND:
        stop = "token_bound_exceeded"
    return {"response_bytes": len(raw), "usage": {"prompt_tokens": p, "cached_tokens": h, "completion_tokens": o,
                      "total_tokens": total, "reasoning_tokens": reason_n},
            "reported_model": safe_model, "protocol_valid": failure is None, "protocol_error": failure,
            "finish_reason": safe_finish, "response_sha256": sha(raw), "stop": stop}


def campaign(folder, deck, approved, send, mode):
    ledger = Ledger(folder)
    ledger.append({"event": "campaign", "mode": mode, "route": ENDPOINT, "deck_sha256": DECK_HASH,
                   "request_limit": LIMIT, "review_sha256": approved["review_sha256"],
                   "admitted_no_cache_upper_CNY": approved["admitted_no_cache_upper_CNY"],
                   "rates_CNY_per_million": {k: str(v) for k, v in approved["rates"].items()}})
    sent = {}
    last = None
    last_actor = {}
    last_growth = {}
    for slot in deck["slots"]:
        now = monotonic_ns()
        digest = slot["body_sha256"]
        matches = sent.get(digest, [])
        group = slot["case"], slot["arm"]
        attempt = slot["slot"]
        body = deck["bodies"][digest]
        ledger.append({"event": "reserved", "slot": attempt, "body_sha256": digest, "case": slot["case"],
                       "arm": slot["arm"], "round": slot["round"], "type": slot["type"],
                       "actor": slot["actor"], "tick": slot["tick"], "epoch": slot["epoch"],
                       "started_utc": datetime.now(timezone.utc).isoformat(), "previous_global_gap_ms": elapsed_ms(now, last),
                       "previous_actor_gap_ms": elapsed_ms(now, last_actor.get(slot["actor"])),
                       "previous_growth_gap_ms": elapsed_ms(now, last_growth.get(group)) if slot["type"] == "growth" else None,
                       "same_hash_prior": [{"slot": old["slot"], "arm": old["arm"], "case": old["case"],
                                            "type": old["type"], "gap_ms": elapsed_ms(now, before)}
                                           for old, before in matches]})
        sent.setdefault(digest, []).append((slot, now))
        last = last_actor[slot["actor"]] = now
        if slot["type"] == "growth":
            last_growth[group] = now
        status = None

        def headers(value):
            nonlocal status
            status = value
            ledger.append({"event": "headers", "slot": attempt, "http_status": status,
                           "headers_latency_ms": elapsed_ms(monotonic_ns(), now)})

        try:
            raw = send(body.encode("utf-8"), headers)
        except (OSError, HTTPException):
            ledger.append({"event": "stopped", "slot": attempt,
                           "reason": "response_read_failed" if status is not None else "send_outcome_uncertain"})
            break
        if status != 200:
            ledger.append({"event": "stopped", "slot": attempt, "reason": "non_200_response",
                           "http_status": status, "latency_ms": elapsed_ms(monotonic_ns(), now)})
            break
        receipt = response_receipt(raw, body, slot, approved)
        ledger.append({"event": "receipt", "slot": attempt, "http_status": status,
                       "latency_ms": elapsed_ms(monotonic_ns(), now), **receipt})
        if receipt["stop"]:
            ledger.append({"event": "stopped", "slot": attempt, "reason": receipt["stop"]})
            break
    else:
        ledger.append({"event": "complete", "slots": LIMIT})
    return ledger.path


def analyze(path, deck):
    lines = path.read_bytes().splitlines()
    records = [strict_json(line.decode("ascii")) for line in lines]
    require(records and records[0]["event"] == "campaign" and records[0]["deck_sha256"] == DECK_HASH
            and records[0]["mode"] in {"offline-dry-run", "live"},
            "unexpected ledger")
    reserves, receipts, headers = {}, {}, {}
    expected_slot = 0
    phase = "ready"
    terminal = None
    for record in records[1:]:
        slot = record.get("slot")
        event = record["event"]
        require(terminal is None, "ledger has records after terminal event")
        if event == "reserved":
            require(phase == "ready" and type(slot) is int and slot == expected_slot + 1 and slot <= LIMIT and
                    record["body_sha256"] == deck["slots"][slot - 1]["body_sha256"], "bad reservation sequence")
            reserves[slot] = record
            expected_slot = slot
            phase = "sent"
        elif event == "headers":
            require(phase == "sent" and slot == expected_slot, "bad header sequence")
            headers[slot] = record
            phase = "headers"
        elif event == "receipt":
            require(phase == "headers" and slot == expected_slot and headers[slot]["http_status"] == 200
                    and record["http_status"] == 200, "bad receipt sequence")
            receipts[slot] = record
            phase = "must_stop" if record["stop"] else "ready"
        elif event == "stopped":
            require(expected_slot == slot and phase in {"sent", "headers", "must_stop"}, "bad stop")
            terminal = record
        elif event == "complete":
            require(expected_slot == LIMIT and len(receipts) == LIMIT and phase == "ready", "incomplete campaign")
            terminal = record
        else:
            raise ValueError("unknown ledger event")
    by_slot = []
    for planned in deck["slots"]:
        slot = planned["slot"]
        rx = receipts.get(slot, {})
        reservation = reserves.get(slot, {})
        by_slot.append({**planned, "outcome": "receipt" if rx else "reserved_without_receipt" if reservation else "unrun",
                        "http_status": headers.get(slot, {}).get("http_status"),
                        "latency_ms": rx.get("latency_ms"), "protocol_valid": rx.get("protocol_valid"),
                        "usage": rx.get("usage"), "observed_same_hash_prior": reservation.get("same_hash_prior")})
    by_group = defaultdict(list)
    for row in by_slot:
        by_group[row["type"], row["arm"]].append(row)
    rates = {key: amount(value, f"{key} rate")
             for key, value in records[0]["rates_CNY_per_million"].items()}
    summaries = {}
    for key, values in by_group.items():
        covered = [r["usage"] for r in values if r["usage"] and None not in
                   (r["usage"]["prompt_tokens"], r["usage"]["cached_tokens"], r["usage"]["completion_tokens"])]
        p = sum(v["prompt_tokens"] for v in covered)
        h = sum(v["cached_tokens"] for v in covered)
        o = sum(v["completion_tokens"] for v in covered)
        eligible = covered and all(v["cached_tokens"] <= v["prompt_tokens"] <= TIER_CAP and
                                   v["completion_tokens"] <= BILLING_OUTPUT_BOUND for v in covered)
        estimate = (rates["input"] * (p - h) + rates["cache_hit"] * h + rates["output"] * o) / 1_000_000
        latencies = [r["latency_ms"] for r in values if r["latency_ms"] is not None]
        summaries["/".join(key)] = {"planned": len(values), "usage_coverage": len(covered), "P": p, "H": h,
                                   "O": o, "receipt_based_estimate_CNY": str(estimate) if eligible else None,
                                   "weighted_hit": h / p if p else None, "positive_requests": sum(v["cached_tokens"] > 0 for v in covered),
                                   "protocol_valid": sum(r["protocol_valid"] is True for r in values),
                                   "protocol_observed": sum(r["protocol_valid"] is not None for r in values),
                                   "median_latency_ms": median(latencies) if latencies else None}

    def comparison(a, b):
        a_row, b_row = by_slot[a - 1], by_slot[b - 1]
        a_usage, b_usage = a_row["usage"] or {}, b_row["usage"] or {}
        return {"from": a, "to": b, "same_hash": a_row["body_sha256"] == b_row["body_sha256"],
                **{f"delta_{short}": None if None in (a_usage.get(key), b_usage.get(key)) else b_usage[key] - a_usage[key]
                   for short, key in (("P", "prompt_tokens"), ("H", "cached_tokens"), ("O", "completion_tokens"))}}

    round_groups = defaultdict(dict)
    arm_groups = defaultdict(list)
    for row in by_slot:
        round_groups[row["case"], row["round"]][row["arm"]] = row["slot"]
        arm_groups[row["case"], row["arm"]].append(row["slot"])
    contrasts = {"matched_arm_round": [{"case": k[0], "round": k[1], "S0_to_S1": comparison(v["S0"], v["S1"]),
                                        "S1_to_S2": comparison(v["S1"], v["S2"])} for k, v in round_groups.items()],
                 "within_case_arm": [{"case": k[0], "arm": k[1],
                                       "consecutive": [comparison(a, b) for a, b in zip(v, v[1:])]}
                                      for k, v in arm_groups.items()]}
    return {"mode": records[0]["mode"], "terminal": terminal, "requests_reserved": len(reserves),
            "receipts": len(receipts), "unrun": LIMIT - len(reserves),
            "potentially_billable_without_receipt": sorted(reserves.keys() - receipts.keys()),
            "summaries": summaries, "contrasts": contrasts, "slots": by_slot}


def dry_run(folder, deck):
    # Exercise the production campaign and parser through a fixture transport.
    # All counters are synthetic; no local credential lookup or sockets.
    fixture_review = {"review_sha256": "dry-run-no-review", "effective_model_version": "qwen3.7-flash-2026-07-15",
                      "admitted_no_cache_upper_CNY": "0", "rates": dict.fromkeys(("input", "cache_hit", "output"), Decimal(0)),
                      "bounds": dict.fromkeys(deck["bodies"], TIER_CAP)}
    count = 0

    def send(body, headers):
        nonlocal count
        count += 1
        expected = deck["slots"][count - 1]
        require(sha(body) == expected["body_sha256"], "fixture received a different body")
        headers(200)
        text = expected["arm"] == "S0"
        response = {"role": "assistant", "content": '{"kind":"wait"}' if text else None}
        if not text:
            response["tool_calls"] = [{"id": f"dry-response-{count}", "type": "function",
                                       "function": {"name": "wait", "arguments": "{}"}}]
        return packed({"model": MAAS_MODEL,
                       "choices": [{"finish_reason": "stop" if text else "tool_calls", "message": response}],
                       "usage": {"prompt_tokens": 2000, "completion_tokens": 42, "total_tokens": 2042,
                                 "prompt_tokens_details": {"cached_tokens": 1024 if expected["prior_same_hash_slots"] else 0}}})

    path = campaign(folder, deck, fixture_review, send, "offline-dry-run")
    result = analyze(path, deck)
    require(count == LIMIT and result["terminal"]["event"] == "complete", "dry campaign did not complete")
    write_new(folder / "analysis.json", result)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_subparsers(dest="verb", required=True)
    check = modes.add_parser("check", help="offline deck and, optionally, independent account admission check")
    check.add_argument("--review", type=Path)
    dry = modes.add_parser("dry-run", help="run all frozen slots against a local fixture transport")
    dry.add_argument("--out", type=Path, required=True)
    run = modes.add_parser("run", help="operator-only live request entry")
    run.add_argument("--review", type=Path, required=True)
    report = modes.add_parser("analyze", help="read a redacted ledger and recompute attribution")
    report.add_argument("--ledger", type=Path, required=True)
    report.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    try:
        deck = load_deck()
        if args.verb == "check":
            evidence = {"requests": len(deck["slots"]), "distinct": len(deck["bodies"]), "deck_sha256": DECK_HASH,
                        "max_request_B": max(r["body_B"] for r in deck["slots"]),
                        "max_local_token_screen": max(r["local_token_screen"] for r in deck["slots"]),
                        "live_admitted": False}
            if args.review:
                approved = admission(load(args.review), deck)
                evidence.update(live_admitted=True, admitted_no_cache_upper_CNY=approved["admitted_no_cache_upper_CNY"])
            print(canonical(evidence))
        elif args.verb == "dry-run":
            analyzed = dry_run(args.out, deck)
            print(canonical({"mode": analyzed["mode"], "receipts": analyzed["receipts"], "model_requests": 0}))
        elif args.verb == "analyze":
            write_new(args.out, analyze(args.ledger, deck))
        else:
            approved = admission(load(args.review), deck)
            folder = args.review.resolve().parent / f"stage1-live-{DECK_HASH[:12]}"
            require(not folder.exists(), "campaign output already exists; do not resume or repeat")
            credential = os.environ.get(KEY_VAR)
            require(credential and not any(ch.isspace() for ch in credential), "operator credential not injected")
            path = campaign(folder, deck, approved, direct_sender(credential), "live")
            result = analyze(path, deck)
            write_new(folder / "analysis.json", result)
            print(canonical({"ledger": str(path), "reserved": result["requests_reserved"], "receipts": result["receipts"]}))
            if result["terminal"]["event"] != "complete":
                parser.exit(2, "campaign halted; reconcile the ledger before any further decision\n")
    except (OSError, ValueError, KeyError, TypeError) as error:
        parser.exit(2, f"{error}\n")


if __name__ == "__main__":
    main()
