"""Recompute redacted usage and analyze the Stage 0 offline archive."""
import argparse
from collections import Counter
from itertools import pairwise
from pathlib import Path
from statistics import median
from profile import ARMS, CAPACITY, SEEDS, cost, dump, jsonl, read, require, strict_json


def records(path):
    return [strict_json(line) for line in path.read_text().splitlines()]


def totals(rows):
    covered = [row for row in rows if None not in (row["P"], row["H"], row["O"])]
    p, h, o = (sum(row[key] for row in covered) for key in ("P", "H", "O"))
    return {"slots": len(rows), "complete_usage": len(covered), "missing_P": sum(row["P"] is None for row in rows),
            "missing_H": sum(row["H"] is None for row in rows), "missing_O": sum(row["O"] is None for row in rows),
            "P": p, "H": h, "P_minus_H": p - h, "O": o, "weighted_H": h / p if p else None,
            "requests_with_H": sum(row["H"] > 0 for row in covered),
            "protocol_valid": sum(row.get("protocol") is True for row in rows) if
            any("protocol" in row for row in rows) else None,
            "kernel_expected": sum(row.get("expected") is True for row in rows) if
            any("expected" in row for row in rows) else None,
            "conditional_CNY_for_covered_rows": cost(p, h, o)}


def usage(row):
    info = row.get("usage") or {}
    p, h, o = info.get("prompt_tokens"), (info.get("prompt_tokens_details") or {}).get("cached_tokens"), info.get(
        "completion_tokens")
    require(all(x is None or (type(x) is int and x >= 0) for x in (p, h, o))
            and (None in (p, h) or h <= p), "invalid archived usage")
    return {"P": p, "H": h, "O": o}


def historical(bundles, out):
    stage2 = bundles / "stage2-qwen"
    result = read(stage2 / "result.json")
    ledger = records(stage2 / "ledger-redacted.jsonl")
    reservations = {r["attempt"]: r for r in ledger if r["event"] == "reserved"}
    replies = {r["attempt"]: r for r in ledger if r["event"] == "result"}
    stage2_rows = []
    for row in result["rows"]:
        score, receipt = row["score"], row["receipt"]
        i = receipt["attempt"]
        reservation, reply = reservations[i], replies[i]
        require((reservation["card"], reservation["arm"]) == (row["card"], row["arm"]) and
                reservation["request"] == {"bytes": receipt["request_bytes"], "sha256": receipt["request_sha256"]} and
                receipt["usage"] == reply["visible_packet"]["usage"] and
                receipt["http_status"] == reply["http_status"], "archive join mismatch")
        stage2_rows.append({"study": "stage2", "card": row["card"], "arm": row["arm"], "attempt": i,
                            "body_B": receipt["request_bytes"], "body_sha256": receipt["request_sha256"],
                            "fixture_history_pairs": receipt["fixture_history_pairs"],
                            "response_shape": receipt["response_shape"], "protocol_reason": score["protocol_failure"],
                            "protocol": score["protocol_valid"], "expected": score["kernel_expected"],
                            "elapsed_ms": reply["elapsed_ms"], **usage(receipt)})
    arms = {arm: totals([r for r in stage2_rows if r["arm"] == arm]) for arm in ARMS}
    require([(a["P"], a["H"], a["O"], a["protocol_valid"], a["kernel_expected"]) for a in arms.values()]
            == [(13713, 0, 1445, 8, 5), (25535, 5120, 1455, 7, 4), (25660, 12800, 1243, 7, 5)],
            "Stage 2 handoff totals differ")
    by_card = {(r["card"], r["arm"]): r for r in stage2_rows}
    cards = [r["card"] for r in stage2_rows if r["arm"] == "S2" and r["fixture_history_pairs"]]
    subset = {arm: totals([by_card[card, arm] for card in cards]) for arm in ("S1", "S2")}
    controls = [{"card": card, **{arm: by_card[card, arm] for arm in ("S1", "S2")}}
                for card in dict.fromkeys(r["card"] for r in stage2_rows)
                if by_card[card, "S1"]["body_sha256"] == by_card[card, "S2"]["body_sha256"]]
    require({row["card"] for row in controls} == {"G1", "C1", "W1", "D1"} and set(cards) == {"I1", "R1", "P1", "P2"},
            "Stage 2 control inventory differs")
    previous = []
    for row in records(bundles / "stage1-qwen/attempts-redacted.jsonl"):
        previous.append({"study": "stage1", "arm": row["arm"], "tick": row["tick"],
                         "operation": row["operation"], "attempt": row["attempt"], "body_B": row["request_bytes"],
                         "elapsed_ms": row["elapsed_ms"], "body_sha256": row["request_sha256"], **usage(row)})
    resume = read(bundles / "stage1-qwen/s2-resume/evidence.json")
    for row in resume["attempts"]:
        previous.append({"study": "stage1_resume", "arm": "S2", "attempt": row["stage1_attempt"],
                         "tick": row["tick"], "operation": row["operation"], "body_B": row["wire_bytes"],
                         "body_sha256": row["wire_sha256"], **usage(row)})
    s2_wakes = [r for r in previous if (r["arm"], r["operation"]) == ("S2", "decide")]
    require(len(s2_wakes) == 5 and totals(s2_wakes)["H"] == 10496, "Stage 1 S2 Wake total differs")
    dream_rows = []
    dream_study = bundles / "dream-default-validation"
    dream_ledger = records(dream_study / "raw/ledger.jsonl")
    dream_outcomes = [r for r in dream_ledger if r["event"] == "outcome"]
    dream_results = [r for r in dream_ledger if r["event"] == "result"]
    require(len(dream_outcomes) == len(dream_results) == 6, "incomplete Dream study ledger")
    for row, outcome in zip(dream_results, dream_outcomes, strict=True):
        dream_rows.append({"study": "dream_default", "attempt": row["attempt"], "operation": "compact",
                           "elapsed_ms": row["elapsed_ms"], "protocol": outcome["format_valid"],
                           **usage(row["visible_packet"])})
    require(totals(dream_rows)["P"] == 12588 and totals(dream_rows)["O"] == 13499, "Dream receipt total differs")
    s0, s2 = arms["S0"], arms["S2"]
    summary = {"stage2": arms, "native_pairs_fixture_cards": cards, "native_pair_subset": subset,
               "same_hash_controls": controls, "stage1_s2_wakes": totals(s2_wakes),
               "stage1_s2_wake_order": s2_wakes,
               "stage1_s2_compactions": [r for r in previous if (r["arm"], r["operation"]) == ("S2", "compact")],
               "dream_default_study": totals(dream_rows),
               "dream_default_semantic_gate": read(dream_study / "scored.json")["passed"],
               "s2_percent_over_s0": 100 * (s2["conditional_CNY_for_covered_rows"] /
                                            s0["conditional_CNY_for_covered_rows"] - 1),
               "s2_break_even_fraction": [
                   {"s0_cache_fraction": h, "s2_required": (cost(s2["P"], 0, s2["O"]) -
                    cost(s0["P"], h * s0["P"], s0["O"])) / (s2["P"] * 0.16 / 1_000_000)}
                   for h in (0, 0.25, 0.5, 0.75)],
               "archive_usage_scope": "Stage 2 scored Wakes, original Stage 1 ledger, S2 resume, six separate study Dreams"}
    dump(out / "historical.json", summary)
    jsonl(out / "historical-receipts.jsonl", [*stage2_rows, *previous, *dream_rows])
    return summary


def analysis(out):
    matrix = read(out / "matrix.json")
    fixed = records(out / "fixed-history.jsonl")
    requests = records(out / "requests.jsonl")
    epochs = records(out / "epochs.jsonl")
    rows = [r for r in requests if r["operation"] != "adjudicate"]
    pairs = []
    for seed in SEEDS:
        for arm in ARMS:
            for old, new in pairwise(CAPACITY):
                low, high = (matrix[f"{seed}-{c}-{arm}"] for c in (old, new))
                wake_delta = high["separate_wake_CNY_zero"] - low["separate_wake_CNY_zero"]
                dream_saved = low["dream_count"] - high["dream_count"]
                pairs.append({"seed": seed, "arm": arm, "from": old, "to": new,
                              "saved_dreams": dream_saved, "additional_Wake_CNY_zero": wake_delta,
                              "dream_cost_saved_CNY_zero": low["separate_dream_CNY_zero"] -
                              high["separate_dream_CNY_zero"],
                              "uniform_Dream_cost_break_even_CNY": wake_delta / dream_saved if dream_saved > 0 else None,
                              "net_CNY_delta_by_scenario": {
                                  key: high["projection_CNY"][key] - low["projection_CNY"][key]
                                  for key in high["projection_CNY"]}})
    screens = {}
    grouped = {(c, a): [r for r in rows if (r["capacity"], r["arm"]) == (c, a)]
               for c in CAPACITY for a in ARMS}
    for (cap, arm), run in grouped.items():
        wake = [r for r in run if r["operation"] == "decide"]
        same_epoch = [r for r in wake if r.get("previous_same_actor", {}).get("operation") == "decide"
                      and r["previous_same_actor"]["epoch"] == r["epoch"]]
        post = [r for r in wake if r.get("previous_same_actor", {}).get("operation") == "compact"]
        cross = [r for r in wake if "previous_global" in r and r["actor"] != r["previous_global"]["actor"]]
        screens[f"{cap}-{arm}"] = {
            "previous_actor_same_epoch_median_wire_LCP": median(r["previous_same_actor"]["bytes"] for r in same_epoch),
            "first_changed_actor_same_epoch": dict(Counter(
                "/".join(r["previous_same_actor"]["first_changed"]) for r in same_epoch)),
            "previous_actor_post_dream_median_wire_LCP": median(r["previous_same_actor"]["bytes"] for r in post),
            "previous_global_other_actor_median_wire_LCP": median(r["previous_global"]["bytes"] for r in cross),
            "guard_32k_exceeded_wake": sum(r["tier_screen_proxy"] > 32_000 for r in wake),
            "guard_32k_exceeded_dream": sum(r["tier_screen_proxy"] > 32_000 for r in run if r["operation"] == "compact"),
            "wake_over_2100_B_reserve": sum(r["reserve_B"] > 2100 for r in wake),
            "median_complete_epoch_Wake_growth_lexical_proxy": median(
                r["wake_proxy_growth"] for r in epochs if r["run"].endswith(f"-{cap}-{arm}") and
                r["completed"] and r["wake_proxy_growth"] is not None),
            "median_complete_epoch_wakes": median(
                r["wakes"] for r in epochs if r["run"].endswith(f"-{cap}-{arm}") and r["completed"])}
    grouped_fixed = {"without_pairs": [r for r in fixed if not r["native_pairs"]],
                     "with_pairs": [r for r in fixed if r["native_pairs"]]}
    ctrl = {}
    for label, batch in grouped_fixed.items():
        ctrl[label] = {"requests": len(batch),
                       "S1_S2_same_body": sum(r["s1_s2"]["same_body_sha256"] for r in batch),
                       "S1_S2_median_S2_minus_S1_B": median(
                           r["arms"]["S2"]["bytes"] - r["arms"]["S1"]["bytes"] for r in batch),
                       "S0_S1_median_S1_minus_S0_B": median(
                           r["arms"]["S1"]["bytes"] - r["arms"]["S0"]["bytes"] for r in batch),
                       "S1_S2_first_changed": dict(Counter("/".join(r["s1_s2"]["first_changed"]) for r in batch)),
                       "hard_fits": {arm: {cap: sum(r["arms"][arm]["fits_hard"][cap] for r in batch)
                                           for cap in CAPACITY} for arm in ARMS}}
    dump(out / "paired-analysis.json", {"same_content_renderer": ctrl, "lifecycle_capacity_pairs": pairs,
                                       "prefix_and_tier": screens})
    dump(out / "tariff-and-budget.json", {"currency": "CNY", "units": "per million tokens",
         "verified_public_bailian_reference": "https://help.aliyun.com/zh/model-studio/qwen3-7-flash",
         "maas_public_model_page": "https://www.qianwenai.com/models/qwen3.7-flash",
         "maas_tariff_source": "https://platform.qianwenai.com/docs/developer-guides/getting-started/model-prices",
         "maas_cache_source": "https://platform.qianwenai.com/docs/developer-guides/run-and-scale/context-cache",
         "maas_documented_cached_input_fraction": 0.2, "maas_documented_cache_min_tokens": 1024,
         "maas_endpoint": "https://maas.qianwenaiapi.com/compatible-mode/v1/chat/completions",
         "maas_exact_rate_rounding_region_snapshot_and_discount_unverified": True,
         "tariff_scenarios": [{"max_prompt_tokens_screen": 32000, "input": 0.2, "cache_hit": 0.04, "output": 0.8},
                              {"max_prompt_tokens_screen": 256000, "input": 0.6, "cache_hit": 0.12, "output": 2.4}],
         "limits_are_proposed_unapproved": True,
         "conditional_zero_cache_planning_amounts": {
             "stage1_36_wakes": 36 * cost(32000, 0, 500),
             "stage2_144_wakes_plus_36_dreams": 144 * cost(32000, 0, 500) + 36 * cost(32000, 0, 8192),
             "stage3_360_all_at_dream_guard": 360 * cost(32000, 0, 8192)},
         "tier_screen": "max(ceil(exact_wire_bytes / 2), decoded_lexical_proxy) + 1024; no service bound",
         "prefix_scenarios": {"zero": "no cache", "half_global_prefix": "half of previous global byte share",
                              "idealized_same_actor_prefix": "entire previous actor byte share; not a service bound"},
         "projection_output_tokens": {"wake": 173, "dream": 2250, "demiurge": "local fixture; no provider billing"},
         "source_unknowns": ["service tokenizer and serialization", "routing and deployed snapshot",
                             "cache scope minimum and lifetime", "discount mapping and billing rounding",
                             "any unverified future Demiurge route and tariff"]})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bundles", required=True, type=Path)
    parser.add_argument("--out", required=True, type=Path)
    args = parser.parse_args()
    historical(args.bundles, args.out)
    analysis(args.out)


if __name__ == "__main__":
    main()
