import argparse
import json
from collections import Counter
from decimal import Decimal
from hashlib import sha256
from pathlib import Path

LEDGER = "e9f05cf89a407317f2091f504d9a03aa21900f70e1055b3a7036b0e3ba7ddda8"
DECK = "e9f5ec9f18b9db200cbaed43aee74dcc637dc02e1d2a4845daa490157edfc0e8"
RESERVE = Decimal("1.8291456")
PRIOR = Decimal("0.06899460")
DIMENSIONS = ("seed", "phase", "capacity", "arm", "owner")


def require(condition, label):
    if not condition:
        raise ValueError(label)


def cost(prompt, cached, completion):
    # Integer units of 0.00000001 CNY at the preregistered low tier.
    return Decimal(20 * (prompt - cached) + 4 * cached + 80 * completion).scaleb(-8)


def audit(ledger_path, deck_path):
    raw = ledger_path.read_bytes()
    require(sha256(raw).hexdigest() == LEDGER, "ledger digest")
    deck = json.loads(deck_path.read_bytes())
    canonical = json.dumps(deck, sort_keys=True, ensure_ascii=True, separators=(",", ":"))
    require(sha256(canonical.encode()).hexdigest() == DECK, "deck digest")
    rows = [json.loads(line) for line in raw.splitlines()]
    events = Counter(row["event"] for row in rows)
    require(events == {"campaign": 1, "reserved": 27, "headers": 26,
                       "receipt": 26, "scored": 26, "send_uncertain": 1}, "event coverage")
    campaign = rows[0]
    require(campaign["event"] == "campaign" and campaign["mode"] == "live"
            and campaign["deck_sha256"] == DECK and campaign["cap_requests"] == 128
            and campaign["scored_wakes"] == len(deck["specimens"]) == 96
            and campaign["dream_calls"] == deck["planned_dreams"] == 32
            and Decimal(campaign["stage1_unresolved_reserve_CNY"]) == RESERVE
            and Decimal(campaign["budget_CNY"]) == Decimal("4.90"), "campaign metadata")
    paid = zero = Decimal(0)
    tokens = Counter()
    coverage = {}
    for specimen in deck["specimens"]:
        key = "/".join(str(specimen[k]) for k in DIMENSIONS[:-1])
        counters = coverage.setdefault(key, dict(planned=0, observed=0, protocol_valid=0,
                                                 exact_kernel_success=0))
        counters["planned"] += 1

    for request in range(1, 28):
        specimen = deck["specimens"][request - 1]
        offset = 1 + 4 * (request - 1)
        group = rows[offset:offset + 4]
        expected = ("reserved", "headers", "receipt", "scored") if request < 27 else (
            "reserved", "send_uncertain")
        require(tuple(row["event"] for row in group) == expected, f"event order {request}")
        for event in group:
            require(event["case"] == request, f"case identity {request}")
            if event["event"] == "scored":
                continue
            require(event["request"] == request and event["operation"] == "decide"
                    and event["body_sha256"] == specimen["gates"]["decide"]["sha256"],
                    f"wire identity {request}")
        reserved = Decimal(group[0]["required_CNY"])
        require(reserved == 2 * RESERVE + zero <= Decimal(campaign["budget_CNY"]),
                f"reserve gate {request}")
        if request == 27:
            failure = group[1]["transport"]
            require(failure["stage"] == "proxy_connect"
                    and failure["exception_type"] == "RemoteDisconnected"
                    and failure["http_request_bytes_possible"] is False, "transport outcome")
            break
        _, headers, receipt, scored = group
        require(headers["status"] == receipt["status"] == 200
                and receipt["model"] == "qwen3.7-flash", f"receipt identity {request}")
        prompt, cached, completion = (receipt[k] for k in ("P", "H", "O"))
        require(all(type(v) is int for v in (prompt, cached, completion))
                and 0 <= cached <= prompt <= 32000 and 0 <= completion <= 510,
                f"usage bounds {request}")
        actual = cost(prompt, cached, completion)
        uncached = cost(prompt, 0, completion)
        require(actual == Decimal(receipt["public_CNY"])
                and uncached == Decimal(receipt["zero_CNY"]), f"receipt pricing {request}")
        paid += actual
        zero += uncached
        tokens.update(P=prompt, H=cached, O=completion)
        require(all(scored[k] == specimen[k] for k in DIMENSIONS)
                and scored["calls"] == ["decide"] and scored["dream_ok"] is None,
                f"score join {request}")
        key = "/".join(str(specimen[k]) for k in DIMENSIONS[:-1])
        coverage[key]["observed"] += 1
        coverage[key]["protocol_valid"] += scored["protocol_valid"]
        coverage[key]["exact_kernel_success"] += scored["exact_action"] and scored["kernel_ok"]

    return {
        "ledger_sha256": LEDGER,
        "deck_sha256": DECK,
        "event_counts": dict(events),
        "coverage_seed_phase_capacity_protocol": coverage,
        "usage": dict(tokens),
        "stage2_cache_aware_CNY": str(paid),
        "stage2_zero_cache_CNY": str(zero),
        "prior_usable_CNY": str(PRIOR),
        "cumulative_usable_CNY": str(PRIOR + paid),
        "stage1_unresolved_reserve_CNY": str(RESERVE),
        "stage2_unresolved_reserve_CNY": str(RESERVE),
        "reserved_plus_stage2_zero_cache_CNY": str(reserved),
        "stage2_gate_headroom_after_stop_CNY": str(Decimal(campaign["budget_CNY"]) - reserved),
        "stage2_request_27": failure,
        "stage2_admitted_for_downstream": False,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Verify the immutable redacted Stage 2 ledger offline.")
    parser.add_argument("--ledger", type=Path, default=Path(__file__).with_name("ledger-redacted.jsonl"))
    parser.add_argument("--deck", type=Path, default=Path(__file__).resolve().parents[1] / "deck.json")
    args = parser.parse_args()
    print(json.dumps(audit(args.ledger, args.deck), indent=2, sort_keys=True))
