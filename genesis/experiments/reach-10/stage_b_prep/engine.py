"""Single-shot offline ingestion and disposable trials. See FREEZE.md."""
import json
import sys
from dataclasses import asdict
from hashlib import sha256
from pathlib import Path

from deck import ROOT, Scene, deck, precheck, prompt, seed
from ir import parse, link, Invalid
from replay import verify
from run import grip, cord, gated_storage, milling, refused, NEXT, SIDE, HERE, manufacture
from world import Denied
from dataclasses import replace


class Miss(Exception):
    """Well-formed definition did not exhibit a required behavior."""


def expect(ok):
    if not ok:
        raise Miss


def snapshot(w):
    trace = dict(plans={ref:asdict(p) for ref,p in w.book.items()},
                 requests=w.requests,log=w.trace,final=w.rows)
    assert verify(trace)==w.tick
    return trace


def boundary(w,a,root,p):
    marker=w.seed(a,'marker')
    act=w.action
    act(a,'walk',NEXT)
    act(a,'drop',marker,(2,0))
    act(a,'walk',HERE)
    assert w.visible(a,marker)
    act(a,'place',root,NEXT)
    hidden=not w.visible(a,marker)
    try:
        act(a,'walk',NEXT)
    except Denied:
        w.record('denied.walk',a,[NEXT])
    else:
        raise Miss
    expect(hidden)
    act(a,'lift',root)
    act(a,'place',root,SIDE)
    expect(w.visible(a,marker))
    act(a,'walk',NEXT)
    act(a,'walk',HERE)
    # Independent interventions on the submitted plan, never the reference solution.
    for solid in (True,False):
        control=replace(p,solid=solid,opaque=not solid)
        ids=tuple(w.seed(a,k,n) for k,n in p.inputs)
        obj,=manufacture(w,a,control,ids)
        act(a,'place',obj,NEXT)
        assert w.visible(a,marker)==solid
        if solid:
            refused(w,act,a,'walk',NEXT)
        else:
            act(a,'walk',NEXT)
            act(a,'walk',HERE)
        act(a,'lift',obj)


def storage(w,a,root,ids,p):
    act=lambda op,arg=None:w.action(a,op,root,arg)
    act('place',NEXT)
    if not p.seats:
        raise Miss
    x,y,z=[w.seed(a,k) for k in ('red','blue','grey')]
    act('put',x)
    act('put',y)
    expect(act('items')==((x,y),2))
    refused(w,act,'put',z)
    expect({i for i,_,_ in p.seats}=={2,4})
    expect(all(n==1 and {0,1}<=set(deps) and len(deps)==3 for i,deps,n in p.seats))
    expect({j for _,deps,_ in p.seats for j in deps}=={0,1,3,5})
    refused(w,act,'detach',ids[4])
    act('take',x)
    expect(act('items')==((y,),2) and w.rows[x]['loc']==('hand',a))
    act('take',y)
    act('detach',ids[4])
    act('put',z)
    expect(act('items')==((z,),1))
    refused(w,act,'put',x)


def exercise(row,p):
    n=row['number']
    w=Scene(f"local-{row['slot']}-")
    ref=None
    trials=[]
    for a in 'AB':
        ids,tool=seed(w,a,n)
        precheck(w,a,n,ids,tool)
        if a=='A':
            assert ids==row['ids'] and tool==row['tool']
            ref=w.register(a,p,ids,tool)
            first=ids,tool
        else:
            refused(w,w.build,a,ref,*first)
        before=w.links
        out=manufacture(w,a,p,ids,tool,ref)
        assert w.links==before
        other='B' if a=='A' else 'A'
        refused(w,w.action,other,'drop',out[0],SIDE)
        for k in out:
            w.rows[k]['label']='anonymous' if a=='A' else 'other'
        w.record('fixture.rename',a,[],out)
        trial=dict(actor=a,ref=ref,inputs=ids,outputs=out,made=True,function=False)
        trials.append(trial)
        try:
            if n==1:
                grip(w,a,out,ids)
            elif n==2:
                cord(w,a,out,ids)
            elif n==4:
                boundary(w,a,out[0],p)
            elif n==7:
                storage(w,a,out[0],ids,p)
            elif n==8:
                expect(p.gate and p.seats)
                gated_storage(w,a,out,ids)
            elif n==9:
                expect(p.mill)
                milling(w,a,out,ids)
                w.action(a,"walk",HERE)
                # A fresh instance loses the actual working component before use.
                spare,unused=seed(w,a,n)
                w.action(a,'lift',out[0])
                obj,=manufacture(w,a,p,spare,None,ref)
                w.action(a,'place',obj,NEXT)
                w.action(a,'detach',obj,spare[p.mill[0]])
                refused(w,w.action,a,'process',obj,w.seed(a,'rock',3))
            trial['function']=True
        except (Denied,Miss):
            pass
        for actor in 'AB':
            if w.pos[actor]!=HERE:
                w.action(actor,'walk',HERE)
        for k,r in w.rows.items():
            if r['loc'][0]=='fixed':
                w.action(a,'lift',k)
    return trials,snapshot(w)


def chain(plans,up,down):
    w=Scene('chain-')
    u,v=plans[up],plans[down]
    if up==2:
        pairs=[seed(w,'A',2)[0] for _ in range(2)]
        pieces=[w.seed('A',k,n) if i not in (3,5) else pairs[i//2-1][0]
                for i,(k,n) in enumerate(v.inputs)]
        for i,batch in zip((3,5),pairs):
            refused(w,w.register,'A',v,tuple(pieces))
            pieces[i],=manufacture(w,'A',u,batch)
        obj,=manufacture(w,'A',v,tuple(pieces))
        storage(w,'A',obj,tuple(pieces),v)
    else:
        mill,=manufacture(w,'A',u,seed(w,'A',9)[0])
        w.action('A','place',mill,SIDE)
        boards,pieces=zip(*(w.action('A','process',mill,w.seed('A','rock',3)) for _ in range(2)))
        binder=w.seed('A','binder')
        refused(w,w.register,'A',v,(boards[0],pieces[1],binder))
        block,=manufacture(w,'A',v,(*pieces,binder))
        w.action('A','place',block,NEXT)
        refused(w,w.action,'A','walk',NEXT)
        assert all(w.rows[b]['loc']==('hand','A') and len(w.rows[b]['units'])==2 for b in boards)
    return snapshot(w)


def frozen():
    for line in (ROOT/'SHA256SUMS').read_text().splitlines():
        digest,name=line.split('  ',1)
        if sha256((ROOT/name).read_bytes()).hexdigest()!=digest:
            raise RuntimeError('frozen dependency changed: '+name)
    manifest=json.loads((ROOT/'private.json').read_text())
    rows=deck()
    assert len(rows)==len(manifest)==12
    for r,private in zip(rows,manifest):
        data=(ROOT/'prompts'/f"{r['slot']:02}.txt").read_bytes()
        assert data==prompt(r)
        assert private==dict(slot=r['slot'],number=r['number'],expected=r['expected'],
                             ids=list(r['ids']),tool=r['tool'],sha256=sha256(data).hexdigest())
    return rows


def score(row,raw):
    result=dict(slot=row['slot'],number=row['number'],expected=row['expected'],
                sha256=sha256(raw).hexdigest(),status=None,protocol=False,linked=False,
                correct=False,executed=False,function=False,semantic=None)
    try:
        obj=parse(raw)
        result.update(protocol=True,status=obj['status'],reason=obj['reason'],
                      correct=obj['status']==row['expected'])
        if obj['status']!='accept':
            return result,None
        p=link(obj['definition'],row['request'])
        result.update(linked=True,definition=asdict(p))
    except Invalid as err:
        result['error']=str(err)
        return result,None
    trials,trace=exercise(row,p)
    ok=all(t['function'] for t in trials)
    result.update(trials=trials,executed=True,function=ok,trace=trace)
    return result,p if ok and result['correct'] else None


def main(source,destination):
    if not __debug__:
        raise RuntimeError('assertions required')
    rows=frozen()
    names={f"{i:02}.txt" for i in range(1,13)}
    if not source.is_dir() or any(f.name not in names or not f.is_file() or f.is_symlink()
                                  for f in source.iterdir()):
        raise SystemExit('expected directory of NN.txt first answers only')
    destination.mkdir(exist_ok=False)
    results,plans,chains=[],{},{}
    for r in rows:
        path=source/f"{r['slot']:02}.txt"
        if not path.exists():
            continue
        with path.open('rb') as f:
            raw=f.read(4097)
        result,plan=score(r,raw)
        if len(raw)>4096:
            result['sha256']=None
            result['error']='oversize (prefix only)'
        if plan:
            plans[r['number']]=plan
        (destination/(path.stem+'.json')).write_text(json.dumps(result,sort_keys=True)+'\n')
        results.append(result)
    for u,v in [(2,7),(9,4)]:
        key=f'{u}-{v}'
        chains[key]='missing'
        if u in plans and v in plans:
            trace=chain(plans,u,v)
            (destination/(key+'.json')).write_text(json.dumps(trace,sort_keys=True)+'\n')
            chains[key]='pass'
    pos=[r for r in results if r['expected']=='accept']
    neg=[r for r in results if r['expected']!='accept']
    summary=dict(received=len(results),missing=sorted(names-{f.name for f in source.iterdir()}),
                 protocol=sum(r['protocol'] for r in results),
                 contract=sum(r['protocol'] and (r['status']!='accept' or r['linked']) for r in results),
                 verdict=sum(r['correct'] for r in results),positive=len(pos),negative=len(neg),
                 accepted=sum(r['status']=='accept' for r in results),
                 linked=sum(r['linked'] for r in results),
                 positive_executed=sum(r['executed'] for r in pos),
                 positive_function=sum(r['function'] for r in pos),
                 negative_correct=sum(r['correct'] for r in neg),
                 false_accept=sum(r['status']=='accept' for r in neg),
                 false_execution=sum(r['executed'] for r in neg),
                 semantic_and_function=None,coverage_denominator=10,chains=chains,release=False)
    (destination/'summary.json').write_text(json.dumps(summary,indent=2)+'\n')
    print(json.dumps(summary))


if __name__=='__main__':
    if len(sys.argv)!=3:
        raise SystemExit('python3 -B engine.py FIRST_ANSWER_DIR NEW_RESULT_DIR')
    main(*map(Path,sys.argv[1:]))
