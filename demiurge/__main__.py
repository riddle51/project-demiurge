import argparse
from pathlib import Path

from .experiment import replay, run_experiment, summary_for, write_experiment
from .world import DEFAULT_SCENARIO, load_scenario, state_hash, strict_json


def positive_int(value):
    result = int(value)
    if result < 1:
        raise argparse.ArgumentTypeError("must be positive")
    return result


def main():
    parser = argparse.ArgumentParser(prog="python -m demiurge")
    commands = parser.add_subparsers(dest="command", required=True)
    demo = commands.add_parser("demo", help="run the offline Valley scenario")
    configured = commands.add_parser("run", help="run with explicitly configured text endpoints")
    for command in (demo, configured):
        command.add_argument("--scenario", type=Path, default=DEFAULT_SCENARIO)
        command.add_argument("--seed", type=int, default=42)
        command.add_argument("--ticks", type=positive_int, default=120)
    demo.add_argument("--out", type=Path, default=Path("runs/demo"))
    configured.add_argument("--out", type=Path, default=Path("runs/configured"))
    configured.add_argument("--providers", type=Path, required=True)
    playback = commands.add_parser("replay", help="reproduce and verify a recorded trace")
    playback.add_argument("--input", type=Path, required=True)
    checkpoint = commands.add_parser("checkpoint", help="advance an offline run and save a tick boundary")
    checkpoint.add_argument("--scenario", type=Path, default=DEFAULT_SCENARIO)
    checkpoint.add_argument("--seed", type=int, default=42)
    checkpoint.add_argument("--ticks", type=positive_int, required=True)
    checkpoint.add_argument("--out", type=Path, required=True)
    resume = commands.add_parser("resume", help="advance a saved offline run by additional ticks")
    resume.add_argument("--input", type=Path, required=True)
    resume.add_argument("--ticks", type=positive_int, required=True)
    resume.add_argument("--out", type=Path, required=True)
    inspect = commands.add_parser("inspect", help="create a researcher-only HTML from a verified recording")
    inspect.add_argument("--input", type=Path, required=True)
    inspect.add_argument("--out", type=Path, required=True)
    options = parser.parse_args()

    try:
        if options.command in ("demo", "run"):
            config = load_scenario(options.scenario)
            providers = {}
            if options.command == "run":
                from .text_adapter import configured_providers

                providers = configured_providers(strict_json(options.providers.read_text(encoding="utf-8")), config)
            trace, snapshot = run_experiment(config, options.seed, options.ticks, **providers)
            write_experiment(options.out, trace, snapshot)
            summary = summary_for(trace, snapshot)
            modes = " / ".join(f"{part}={mode}" for part, mode in summary["modes"].items())
            print(f"{summary['scenario']} / seed {options.seed} / {options.ticks} ticks / {modes}")
            print(f"State SHA-256 {summary['final_state_hash']}")
            print(f"Playback {options.out / 'index.html'}")
        elif options.command in ("checkpoint", "resume"):
            from .checkpoint import load_checkpoint, save_checkpoint
            from .runtime import Simulation

            if options.command == "checkpoint":
                run = Simulation(load_scenario(options.scenario), options.seed)
            else:
                run = load_checkpoint(options.input)
            for _ in range(options.ticks):
                run.step()
            save_checkpoint(run, options.out)
            print(f"Saved tick {run.kernel.world.tick} to {options.out}")
            print(f"State SHA-256 {state_hash(run.snapshot())}")
        elif options.command == "inspect":
            from .experiment import research_viewer_html

            trace = strict_json(options.input.read_text(encoding="utf-8"))
            options.out.write_text(research_viewer_html(trace), encoding="utf-8")
            print(f"Research playback {options.out}")
        else:
            trace = strict_json(options.input.read_text(encoding="utf-8"))
            snapshot = replay(trace)
            print(f"Replay verified through tick {snapshot['world']['tick']}")
            print(f"State SHA-256 {state_hash(snapshot)}")
    except (ValueError, OSError, KeyError, TypeError) as exc:
        parser.exit(1, f"{options.command} failed: {exc}\n")


if __name__ == "__main__":
    main()
