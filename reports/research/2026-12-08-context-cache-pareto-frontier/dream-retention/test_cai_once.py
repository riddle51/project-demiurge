"""Local failure-injection tests only. No credential or network."""
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
import socket
import cai_once as c

def exercise(base):
    review=c.template()
    print("approval template",c.wire(review))
    review.update(approval_reference="FAKE_TEST_ONLY",cap=str(c.MIN),explicit_approval=True,
                  accept_tariff_and_proxy=True,history_current_and_exclusive=True)
    assert c.FIRST==c.D("5.5984420") and c.MIN==c.D("5.6373268")
    def fails(fn):
        try:fn()
        except (ValueError,RuntimeError,FileExistsError):return
        raise AssertionError("unexpected success")
    for k,v in dict(cap="5.6373267",history="other",entry="bad",explicit_approval=False,
                    history_current_and_exclusive=False,accept_tariff_and_proxy=False,
                    max_attempts=4,slots=["A","B1"],model="other",approval_reference="").items():
        fails(lambda:c.approve(dict(review,**{k:v})))
    fails(lambda:c.run_once(review,lambda *_:None))
    assert any(getattr(k,"co_name",None)=="send" and k.co_argcount==2 for k in c.stage1.proxy_sender.__code__.co_consts)
    assert not c.OUT.exists()
    assert c.valid("中"*340+"ab") and not c.valid("中"*341)
    assert c.valid(chr(92)*511) and not c.valid(chr(92)*512)
    with patch.object(c,"FIXED",dict(c.FIXED,A="changed")):
        fails(c.preflight)
    with patch.object(c,"FILES",dict(c.FILES,**{next(iter(c.FILES)):"bad"})):
        fails(c.preflight)
    calls=[]
    def fake(body,status):
        req=c.strict_json(body.decode())
        assert req["max_completion_tokens"]==8192 and "reasoning_effort" not in req and "thinking_budget" not in req
        src=c.strict_json(req["messages"][1]["content"])
        assert src["budget_bytes"]==1024 and len(src["epoch_messages"])==[47,21,26][len(calls)]
        assert src["previous_dream"]==("b"*1022 if len(calls)==2 else "")
        calls.append(c.digest(body))
        if fault=="timeout":raise TimeoutError("NOT_FOR_LOG")
        if fault=="missing_status":return b""
        status(503 if fault=="503" else 200)
        if fault=="twice":status(200)
        u=dict(prompt_tokens=32000,completion_tokens=8202,total_tokens=40202,prompt_tokens_details=dict(cached_tokens=1))
        if fault=="cache":u.pop("prompt_tokens_details")
        if fault=="bool":u["prompt_tokens"]=True
        if fault=="tier":u.update(prompt_tokens=32001,total_tokens=40203)
        if fault=="tokens":u.update(completion_tokens=8203,total_tokens=40203)
        if fault=="total":u.update(total_tokens=0)
        dream=["a","b"*1022,"c"][len(calls)-1]
        if fault=="empty":dream=" "
        if fault=="long":dream="中"*341
        text=c.wire(dict(dream=dream))
        if fault=="duplicate":text='{"dream":"a","dream":"b"}'
        if fault=="extra":text='{"dream":"a","note":"b"}'
        msg=dict(role="assistant",content=text,reasoning_content="NOT_FOR_LOG")
        if fault=="tools":msg["tool_calls"]=[{}]
        model=c.nt.MAAS_MODEL
        if fault=="model":model="unknown"
        if fault=="drift" and len(calls)>1:model=c.stage1.OFFICIAL_SNAPSHOTS[0]
        if fault=="large":return b"a"*(c.ta.MAX_RESPONSE_BYTES+1)
        if fault=="invalid":return b"not-json"
        return c.wire(dict(model=model,usage=u,choices=[dict(message=msg,
            finish_reason="length" if fault=="cut" else "stop")])).encode()
    fake._fake_test=True
    fault=None
    out=base/"success"
    assert c._execute(review,fake,out)=="0.0388848"
    assert len(set(calls))==3
    fails(lambda:c._execute(review,fake,out))
    packet=c.strict_json((out/"review-only.json").read_text())
    assert len(packet)==3 and all(set(r)=={"summary","id","evidence"} for r in packet)
    assert all("NOT_FOR_LOG" not in p.read_text() for p in out.iterdir())
    fails(lambda:c.lock_review({},out))
    grades={}
    for r in packet:
        facts=dict.fromkeys(["food_location","fiber_location","fiber_gathered"],"correct")
        if len(r["evidence"])==47:facts.update(moved_to_stone="partial",stone_gathered="omitted")
        grades[r["id"]]=dict(facts=facts,unsupported=[],action_errors=[])
    c.lock_review(grades,out)
    fails(lambda:c.lock_review(grades,out))
    assert len(c.strict_json((out/"joined.json").read_text())["retained"])==3
    for fault in ("timeout","missing_status","503","twice","cache","bool","tier","tokens","total","empty",
                  "long","duplicate","extra","tools","model","drift","large","invalid","cut"):
        calls.clear()
        dest=base/fault
        fails(lambda:c._execute(review,fake,dest))
        assert len(calls)==(2 if fault=="drift" else 1)
        log=(dest/"ledger-redacted.jsonl").read_text()
        assert 'NOT_FOR_LOG' not in log and '"reserved"' in log and not (dest/"review-only.json").exists()
        assert c.strict_json(log.splitlines()[-1])["event"] in ("invalid","uncertain")
    fault=None
    for s,prior,n in [("A","",0),("B1","",0),("B2","b"*1022,2)]:
        calls.clear()
        collision=c.build(s,c.inputs(),prior)[1]["sha256"]
        with patch.object(c,"history",return_value=c.history()|{collision}):
            fake_review=dict(review,unique=len(c.history()))
            fails(lambda:c._execute(fake_review,fake,base/("collision"+s)))
            assert len(calls)==n
    assert not c.OUT.exists()
    print("PASS pins, sender signature, approvals, 1024B boundary, dynamic dependency, receipts, exclusive create, blind lock, 19 faults, 3 collisions")

if __name__=="__main__":
    with TemporaryDirectory() as temp, patch("socket.socket.connect",side_effect=AssertionError), patch("socket.create_connection",side_effect=AssertionError):
        exercise(Path(temp))
