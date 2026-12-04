"""Verify a natural-evaluation trace and attribute its recorded Dream attempts."""
import argparse
from collections import Counter
import json
from pathlib import Path

from demiurge.experiment import replay
from demiurge.world import strict_json


def audit(trace):
    if "dream_every_decisions" in trace["scenario"]["context"]:
        raise ValueError("natural evaluation requires omitting dream_every_decisions")
    replay(trace)
    sleeps = {}
    retries = set()
    recovered = set()
    counts = Counter()
    attempts = []
    for frame in trace["frames"]:
        for event in frame["events"]:
            kind = event["kind"]
            if kind not in ("action", "sleep_recovered", "dream"):
                continue
            resident = event["resident"]
            tick = event["tick"]
            if kind == "action":
                if event["action"]["kind"] == "sleep" and event["result"]["ok"]:
                    cause = ("compact_retry" if resident in retries else "runtime_budget") if event["forced"] else "chosen"
                    sleeps[resident] = (tick, cause)
                    counts["sleep_started"] += 1
            elif kind == "sleep_recovered":
                recovered.add((resident, tick))
                counts["sleep_recovered"] += 1
            else:
                start = sleeps.pop(resident, None)
                if start is None or (resident, tick) not in recovered or event["forced"] != (start[1] != "chosen"):
                    raise ValueError(f"Dream at tick {tick} has no matching attributed Sleep for {resident}")
                counts[start[1]] += 1
                attempts.append({"resident": resident, "sleep_tick": start[0], "dream_tick": tick,
                                 "cause": start[1], "ok": event["ok"]})
                if event["ok"]:
                    retries.discard(resident)
                else:
                    retries.add(resident)
    return {"ticks": trace["ticks"], "state_sha256": trace["final_state_hash"],
            "sleep_started": counts["sleep_started"], "sleep_recovered": counts["sleep_recovered"],
            "dream_attempts": attempts, "dream_causes": {cause: counts[cause]
                              for cause in ("chosen", "runtime_budget", "compact_retry")}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, required=True)
    args = parser.parse_args()
    try:
        result = audit(strict_json(args.input.read_text(encoding="utf-8")))
    except ValueError as exc:
        parser.exit(1, f"{exc}\n")
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
