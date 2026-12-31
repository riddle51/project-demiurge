"""Open exchange coordinator. Adapted from the frozen hook collector, see README.md."""
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from collect import REPO, SLOTS, NAMES, LABELS, MANIFEST, need, digest, encode, unique, save, read

def pilot(mode, n, data=b""):
    return subprocess.run(["node", "pilot.cjs", mode, n], cwd=HERE, input=data,
                          stdout=subprocess.PIPE, check=True, timeout=20).stdout


def main(root, cmd, *args):
    os.umask(0o077)
    root = Path(root).resolve()
    need(root != REPO and REPO not in root.parents, "private directory must be outside checkout")
    manifest = (HERE / MANIFEST).read_bytes()
    need(digest(manifest) == "aa4554f3dfa8d9c94def8522a5fd94247d15163169ac4edffe45381fe4b03893", "wrong request manifest")
    hashes = {n: h for h, n in (x.split() for x in manifest.decode().splitlines())}
    prompts = {n: (HERE / "inputs" / (n+".txt")).read_bytes() for n in SLOTS}
    need({n: digest(p) for n, p in prompts.items()} == hashes, "request mismatch")
    state = root / "plan"
    need(digest((HERE/"../../../../g22/base.cjs").read_bytes()) ==
         "143c10f8e36420d959dbf849b33bd7c289a4aac86911fe33e3fce81f6dfb18dd", "bench mismatch")
    batch = digest(b"open-exchange-v1" + manifest + (HERE/"pilot.cjs").read_bytes()
                   + (HERE/"orders.json").read_bytes() + (HERE/"rules.txt").read_bytes()
                   + (HERE/"../../../../g21/materials.py").read_bytes())
    if cmd == "init":
        need(not args)
        for n in SLOTS:
            need(pilot("prompt", n) == prompts[n], "pilot mismatch")
        root.mkdir(mode=0o700)
        order = SLOTS.copy()
        secrets.SystemRandom().shuffle(order)
        save(state, {"batch": batch, "hashes": hashes, "order": order, "session": secrets.token_hex(16)})
        return {"initialized": 6}
    need(root.stat().st_mode & 0o077 == 0, "private directory must be 0700")
    plan = read(state)
    need(plan["batch"] == batch and plan["hashes"] == hashes and sorted(plan["order"]) == SLOTS)
    mapping = dict(zip(NAMES, plan["order"], strict=True))

    def ticket(n):
        return digest(encode([plan["session"], n, hashes[n]]))

    def answer(n):
        if not (root / ("answer"+n)).exists():
            return None
        row = read(root / ("answer"+n))
        need(row["ticket"] == ticket(n) == read(root / ("issue"+n))["ticket"])
        if row["raw"] is not None:
            need(digest(row["raw"].encode()) == row["sha"], "answer changed")
        return row

    if cmd in ("issue", "record", "missing"):
        need(len(args) == (1 if cmd == "issue" else 2) and args[0] in SLOTS)
        n = args[0]
        issue = root / ("issue"+n)
        if cmd == "issue":
            save(issue, {"ticket": ticket(n), "request": hashes[n]})
            return {"ticket": ticket(n), "sha256": hashes[n], "file": str(HERE/"inputs"/(n+".txt"))}
        need(args[1] == ticket(n) == read(issue)["ticket"], "wrong ticket")
        raw = sys.stdin.buffer.read() if cmd == "record" else None
        save(root / ("answer"+n), {"ticket": ticket(n),
             "raw": None if raw is None else raw.decode("utf8"),
             "sha": None if raw is None else digest(raw)})
        return {"slot": n, "sealed": cmd}
    if cmd == "status":
        return {n: ("unissued" if not (root / ("issue"+n)).exists() else
                    {"pending": ticket(n)} if answer(n) is None else
                    "missing" if answer(n)["raw"] is None else "recorded") for n in SLOTS}
    if cmd == "deck":
        return {k: prompts[n].decode() for k,n in mapping.items()}
    if cmd in ("predict", "review"):
        need(len(args) == 1 and args[0] in ("1","2"))
        rows = json.loads(sys.stdin.buffer.read(), object_pairs_hook=unique)
        need(type(rows) is dict and set(rows) == set(NAMES))
        for k,row in rows.items():
            need(type(row) is dict and set(row) == {"label","reason"})
            need(type(row["reason"]) is str and row["reason"].strip())
            if cmd == "predict":
                need(row["label"] in LABELS)
            else:
                need((root/"revealed").exists(), "answers not revealed")
                missing = answer(mapping[k])["raw"] is None
                need(row["label"] in ({"missing"} if missing else {"pass","fail","uncertain"}))
        save(root/(cmd+args[0]), rows)
        return {"sealed": cmd}
    need(cmd in ("reveal","settle") and not args)
    for i in ("1","2"):
        need((root/("predict"+i)).exists(), "predictions incomplete")
    answers = {n: answer(n) for n in SLOTS}
    need(all(answers.values()), "unresolved slot")
    if cmd == "reveal":
        if not (root/"revealed").exists():
            save(root/"revealed", {n: row["sha"] for n,row in answers.items()})
        return {k: {"prompt": prompts[n].decode(), "answer": answers[n]["raw"]}
                for k,n in mapping.items()}
    need(all((root/("review"+i)).exists() for i in ("1","2")), "reviews incomplete")
    need(read(root/"revealed") == {n: row["sha"] for n,row in answers.items()})
    key_bytes = (HERE/"labels.json").read_bytes()
    need(digest(key_bytes) == "05d11583b14515a6a31bc44f0c1753afbde4533fa5fdad2f2bee5c86701b215f",
         "wrong label key")
    labels = json.loads(key_bytes, object_pairs_hook=unique)
    result = {}
    for k,n in mapping.items():
        raw = answers[n]["raw"]
        key = labels[n]
        outcome = {"verdict":"missing"} if raw is None else json.loads(pilot("settle",n,raw.encode()))
        match = outcome["verdict"] == key
        functional = (all(outcome.get(field) is True for field in
                          ("bound","conserved","replay","success")) if key=="accept"
                      else outcome.get("bound") is False)
        result[n] = {"expected":key, "outcome":outcome, "label_match":match,
                     "fixture_pass":bool(match and outcome.get("legal") and functional),
                     "false_accept":key!="accept" and outcome["verdict"]=="accept",
                     "blind":[[read(root/(stage+i))[k]["label"] for stage in ("predict","review")]
                              for i in ("1","2")]}
    return {"source":"operator supplied, identity unverified","slots":result}


if __name__ == "__main__":
    try:
        print(encode(main(*sys.argv[1:])).decode())
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError):
        raise SystemExit("collection failed; check status and inputs without reissuing") from None
