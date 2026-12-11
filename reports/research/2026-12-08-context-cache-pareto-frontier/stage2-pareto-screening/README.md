# Stage 2 controlled boundary screen

Prepared offline on 2026-12-11 from the frozen candidate `85cccf50b980c69dd2db70696b650518fdaac907` and Stage 0 traces. The Stage 1 archive is `7a3b6314d6ff060203bfe59d17afe36b100951f2`. No new external model requests were made by preparation.

## Frozen scope

- C1/C2 × S0/S2 × seeds 7 and 42. Each condition/seed has four low, four near and four post-Dream Wakes, one per existing Creature per phase. The near Wake is the last observed Wake before the first capacity-forced Dream. The post Wake is the first wake on that forced Dream's boundary. The 32 post trials each use one Dream before their scored Wake. Total cap **128 calls** (96 Wake, 32 Dream). None of the four unused ancillary slots is a retry allowance. C4 remains deferred and S1 remains attribution-only.
- At each matched seed, owner and phase, the four cells get the same task text and a legal shared affordance. The tape supplies the preceding authorized state with no paid prelude; analyzed boundaries may occur at different absolute world ticks. Each trial replays its pinned prefix and takes one forked tick. The 96 exact-action slots cover inspect (24), move (24) and gather (48), and cannot measure all 15 actions. A wrong action, refusal or format failure stays scored. A failed paid Dream is recorded once and censors its one scheduled Wake without rescue. The full planned denominator remains 96. Whole-lifecycle cost per 100 world ticks and behavioral generalization require later matched natural trajectories.
- The deck pins the authorized as-of observation digest, matched action, and exact offline boundary hashes. The actual post-Dream Wake validates the same renderer except for the Dream string and is checked against both budgets before dispatch. The 128 synthetic boundary slots use 112 distinct request bodies. The complete body corpus is in [fixture-wires.json.gz](fixture-wires.json.gz). This exact offline corpus includes mock Dreams. Live Dream text changes the resulting post-Dream body digest and is recorded from that run. The briefing and all other body segments remain frozen.
- Blinded continuity evidence includes the authorized Dream input, matched atoms at the last observation evidenced in every one of the four condition histories, and the visible Dream. Each matched group has five or six such atoms. Assess correct, partial, omitted or contradicted and separately record action-changing mistakes. Withhold the ledger and slot mapping from the independent rater. Fixture-sourced and live model history remain annotated. The shared atoms and identical task do not imply identical complete worlds or absolute tick times.

## Runtime and admission

From a clean copy of this research revision, apply the [archived continuation patch](../stage1-cache-attribution/continuation-2026-12-10/stage1-continuation.patch) **locally** to recover the proven standard-library proxy sender for import. Existing operator study worktrees with the verified proxy sender already in `stage1.py` can use it directly. Use the [candidate restore instructions](../README.md), then run from the pinned candidate worktree. The live entry is `stage2.py run`. The archived Stage 1 CLI has no role in this run.

Set STUDY_DIR to the absolute path of this research directory, SOURCES to a new output directory, STAGE0_TRACES to the Stage 0 traces directory (or an absent path to reconstruct all eight from the tape), and DECK to the frozen file.

~~~bash
export PYTHONPATH="$PWD" PYTHONDONTWRITEBYTECODE=1
python "$STUDY_DIR/stage2.py" sources --stage0-traces "$STAGE0_TRACES" --out "$SOURCES"
DECK="$STUDY_DIR/stage2-pareto-screening/deck.json"
python "$STUDY_DIR/stage2.py" check --deck "$DECK"
python "$STUDY_DIR/stage2.py" mock --deck "$DECK" --sources "$SOURCES" --out "$NEW_MOCK_OUT"
python "$STUDY_DIR/stage2.py" review-template --deck "$DECK" > "$REVIEW"
~~~

The frozen deck state digest is `e9f5ec9f18b9db200cbaed43aee74dcc637dc02e1d2a4845daa490157edfc0e8`. The full local Stage 0 proxy plus 4,096 extra units peaked at **24,779**; all 128 initial bodies pass this screen and the appropriate request bytes plus reserve gates. The largest fixture Wake/Dream were 38,149/35,289 B. Stage 1's deliberately more restrictive short-request proxy was scoped to its 20 exact bodies. This Stage 2 risk model explicitly includes role wrappers, tool schema and a margin. The served tokenizer and exact service-shaped input are unverified. Dynamic post-Dream requests are screened again. The admitted receipts must satisfy the actual 32,000 prompt cap and the 510/8,202 Wake/Dream completion guards. The wire fields are still 500/8,192 with Wake thinking budget 128 and no Dream thinking-effort override.

The coordinator records the actual Stage 2 operational monetary cap in the matching review and acknowledges public tariffs and the bounded local Token proxy. The zero-cache whole-deck reference is **CNY 1.06833920** at the public low tier. With the separately retained Stage 1 unresolved reserve and one new worst-attempt reserve, the admission requirement is **CNY 4.72663040**. The cap check is arithmetic and does not assume any billed Stage 1 result for slot 1. In the operator environment, after secure credential injection, validate the review and use the one-shot entry:

~~~bash
python "$STUDY_DIR/stage2.py" check --deck "$DECK" --review "$REVIEW" &&
python "$STUDY_DIR/stage2.py" run --deck "$DECK" --sources "$SOURCES" --review "$REVIEW"
~~~

The fixed output path is `stage2-paired-live/` at the existing project work root. It is created once by durable reservation of the campaign. There is no retry, reopening, direct fallback, redirect, or recovery of the unresolved Stage 1 slot. A post-Dream Wake cannot be sent when its one Dream fails. Store the blinded outputs locally until reviewed. Publish only redacted scores and counters. The currently known historical receipts remain CNY 0.06899460. If all planned Stage 2 requests reached both low-tier guards, the cumulative nominal amount would be CNY 1.13733380 excluding unknown charges and reserves.

## Verified offline

The normal fixture traversed all 128 metered boundaries with 96 exact and authorized Kernel settlements. A different valid Dream generated 32 different post-Dream Wake hashes, with unchanged other request hashes. Invalid-Dream faults censored exactly 32 Wakes and did not retry. A first-attempt timeout reserved one attempt, stopped, and retained both its risk amount and the original Stage 1 risk amount. The configured kernel and research journal produced the frozen requests. Candidate `demiurge replay` and `inspect` ran on the seed-7 C2/S2 source. The main thread must perform live operation and blinded semantic review before selecting Stage 3 configurations. No empirical Pareto frontier has been computed.
