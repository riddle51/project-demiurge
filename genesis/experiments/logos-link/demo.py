"""Mock compiler fixtures, explicitly scripted. There is no model transport."""
from pathlib import Path
import argparse
import json
from link import World, Linker, AB, BA, VAGUE, ENTRY, HEADER, source, persist, encode


class Mock:
    def __init__(self):
        self.calls = 0

    def answer(self, request):
        self.calls += 1
        text = request["description"]
        order = {AB: "ab", BA: "ba"}.get(text)
        if order is None:
            return {"status":"clarify" if text==VAGUE else "reject"}
        return {"status":"accept","body":[["mark",k,"ink"] for k in order]}


DIRECT = HEADER + "    a.mark(ink)\n    b.mark(ink)\n\n" + ENTRY


def invoke(linker, compiler, nonce, actor, binding, src, ref=None):
    request = linker.request(nonce,actor,binding,src,ref)
    if request["status"]!="pending":
        return request
    return linker.resolve(request["ticket"],compiler.answer(request))


def run(directory):
    directory=Path(directory)
    directory.mkdir(exist_ok=False)
    report={}
    for name,src in (("ab",source(AB)),("ba",source(BA)),("known",DIRECT),
                     ("vague",source(VAGUE)),("impossible",source("Create ink from nothing."))):
        w=World()
        left=w.station("one",0)
        right=w.station("two",1)
        compiler=Mock()
        result=invoke(Linker(w),compiler,"original","one",left,src)
        row=dict(status=result["status"])
        (directory/(name+".txt")).write_text(src,encoding="utf-8")
        if "artifact" in result:
            path=directory/(name+".json")
            manifest=persist(path,result["artifact"])
            row.update(trusted_digest=manifest,ref=result["ref"])
            w.advance()
            w.advance()
            restored=Linker(w)
            ref=restored.restore(path,manifest)
            invoke(restored,compiler,"reused","two",right,ENTRY,ref)
            w.advance()
            w.advance()
        row.update(mock_calls=compiler.calls,tick=w.tick,energy=w.energy,
                   states={k:v["state"] for k,v in w.things.items()},trace=w.trace)
        report[name]=row
    (directory/"audit.json").write_text(encode(report),encoding="utf-8")
    return report


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("directory")
    args=parser.parse_args()
    print(json.dumps(run(args.directory),sort_keys=True,indent=2))
