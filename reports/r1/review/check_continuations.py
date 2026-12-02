"""Independent differential check of checkpoints at tick boundaries and recorded suffixes."""
import json
from argparse import ArgumentParser
from pathlib import Path
from tempfile import TemporaryDirectory

from demiurge.checkpoint import load_checkpoint, save_checkpoint
from demiurge.experiment import RecordedJournal, run_experiment
from demiurge.runtime import Simulation
from demiurge.world import canonical, load_scenario, state_hash


def check(config, seed, last, points):
    trace, original = run_experiment(config, seed, last)
    original_hash = state_hash(original)
    sim = Simulation(config, seed)
    statuses = []
    with TemporaryDirectory() as folder:
        for tick in range(last + 1):
            if tick:
                sim.step()
            if tick not in points:
                continue
            output = Path(folder) / f"checkpoint-{tick}.json"
            save_checkpoint(sim, output)
            calls = [call for call in trace["calls"] if call["tick"] > tick]
            journal = RecordedJournal(json.loads(canonical(calls)))
            recovered = load_checkpoint(output, journal=journal)
            assert state_hash(recovered.snapshot()) == state_hash(sim.snapshot())
            for at in range(tick + 1, last + 1):
                events = recovered.step()
                assert canonical(events) == canonical(trace["frames"][at]["events"]), (seed, tick, at)
            assert len(journal.entries) == len(calls)
            assert state_hash(recovered.snapshot()) == original_hash
            statuses.append(tick)
    print("seed", seed, "cut points", statuses, "final state", original_hash)


if __name__ == "__main__":
    parser = ArgumentParser()
    parser.add_argument("--last", type=int, default=64)
    args = parser.parse_args()
    for seed in (7, 42):
        check(load_scenario(), seed, args.last, {0, 1, 5, 8, 9, 16, 19, 22, 25, 36, 40, args.last})
