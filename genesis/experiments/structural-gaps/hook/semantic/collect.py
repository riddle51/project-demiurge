"""Original offline first-answer collector. No transport. See COLLECTION.md."""
import hashlib
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[4]
SLOTS = list("123456")
NAMES = list("ABCDEF")
LABELS = {"accept", "clarify", "reject"}
MANIFEST = "requests.sha256"


def need(ok, message="invalid input"):
    if not ok:
        raise SystemExit(message)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def encode(value):
    return json.dumps(value, ensure_ascii=True, sort_keys=True, allow_nan=False).encode()


def unique(pairs):
    result = dict(pairs)
    need(len(result) == len(pairs), "duplicate key")
    return result


def save(path, value):
    # Durable create-only publication. Racing writers cannot replace a first answer.
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        f.write(encode(value))
        f.flush()
        os.fsync(f.fileno())
    try:
        os.link(f.name, path)
        fd = os.open(path.parent, os.O_RDONLY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)
    except FileExistsError:
        raise SystemExit("already sealed")
    finally:
        Path(f.name).unlink(missing_ok=True)


def read(path):
    return json.loads(path.read_bytes(), object_pairs_hook=unique)


def pilot(mode, n, data=b""):
    return subprocess.run(["node", "pilot.cjs", mode, n], cwd=HERE, input=data,
                          stdout=subprocess.PIPE, check=True, timeout=20).stdout


def main(root, cmd, *args):
    os.umask(0o077)
    root = Path(root).resolve()
    need(root != REPO and REPO not in root.parents, "private directory must be outside checkout")
    manifest = (HERE / MANIFEST).read_bytes()
    need(digest(manifest) == "a01b052b2ac3eda5ce7ee1ba667a9a41437af120400558f749acfb12f26bafe4", "wrong request manifest")
    hashes = {n: h for h, n in (x.split() for x in manifest.decode().splitlines())}
    prompts = {n: (HERE / "inputs" / (n+".txt")).read_bytes() for n in SLOTS}
    need({n: digest(p) for n, p in prompts.items()} == hashes, "request mismatch")
    state = root / "plan"
    if cmd == "init":
        need(not args)
        for n in SLOTS:
            need(pilot("prompt", n) == prompts[n], "pilot mismatch")
        root.mkdir(mode=0o700)
        order = SLOTS.copy()
        secrets.SystemRandom().shuffle(order)
        save(state, {"hashes": hashes, "order": order, "session": secrets.token_hex(16)})
        return {"initialized": 6}
    need(root.stat().st_mode & 0o077 == 0, "private directory must be 0700")
    plan = read(state)
    need(plan["hashes"] == hashes and sorted(plan["order"]) == SLOTS)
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
    key_bytes = (HERE/"fixed-oracle.json").read_bytes()
    need(digest(key_bytes) == "2edefb381c39abab54e98f0f88a2eabe38a3eb27e2abbeeb9181da1511799753",
         "scoring key mismatch")
    oracle = json.loads(key_bytes, object_pairs_hook=unique)
    result = {}
    for k,n in mapping.items():
        raw = answers[n]["raw"]
        key = oracle[hashes[n]]["status"]
        outcome = {"verdict":"missing"} if raw is None else json.loads(pilot("settle",n,raw.encode()))
        ok = (outcome["verdict"] == key and outcome.get("replay") is True and
              outcome["bound"] == (key=="accept") and
              outcome["uses"] == outcome["consumed"] == (2 if key=="accept" else 0))
        result[n] = {"expected":key, "outcome":outcome, "fixture_pass":ok,
                     "false_binding":key!="accept" and outcome.get("bound",False),
                     "blind":[[read(root/(stage+i))[k]["label"] for stage in ("predict","review")]
                              for i in ("1","2")]}
    return {"source":"operator supplied, identity unverified","slots":result}


if __name__ == "__main__":
    try:
        print(encode(main(*sys.argv[1:])).decode())
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError):
        raise SystemExit("collection failed; check status and inputs without reissuing") from None
