"""Synthetic responses only. No provider. See FREEZE.md."""
import json
import subprocess
import sys
import tempfile
from pathlib import Path
from copy import deepcopy
from deck import ROOT, Scene, seed, precheck
from world import Denied
from engine import frozen
from replay import verify

ROWS=frozen()
MOCK={
  1:([['split',0,[['rigid',1],['rigid',1]]]],[]),
  2:([['form',0,'flex']],[]),
  4:([['bind',[0,2]],['bind',[1]]],[['place',True,True]]),
  7:([['bind',[1,0]],['bind',[3,2]],['bind',[5,4]]],
     [['place',False,False],['store',[[4,[5,1,0],1],[2,[0,3,1],1]]]]),
  8:([['bind',[0,2]],['bind',[1]]],
     [['store',[[0,[2],1]]],['shift',1,2],['place',False,False]]),
  9:([['bind',[1,0]],['bind',[2]]],
     [['process',1,['rock',3],[['plate',2],['masonry',1]],2],['place',False,False]])}


def mock(row,force=False):
    status='accept' if force else row['expected']
    answer=dict(status=status,reason='synthetic control only')
    if status=='accept':
        build,methods=deepcopy(MOCK[row['number']])
        req=row['request']
        answer['definition']=dict(version=1,inputs=req['inputs'],borrow=req['borrow'],build=build,methods=methods)
    return answer


def drive(folder,batch):
    src=folder/'first'
    src.mkdir(parents=True)
    for slot,obj in batch.items():
        (src/f'{slot:02}.txt').write_bytes(obj if type(obj) is bytes else json.dumps(obj).encode())
    out=folder/'result'
    cmd=[sys.executable,'-B','-E','-s',str(ROOT/'engine.py'),str(src),str(out)]
    subprocess.run(cmd,check=True)
    return json.loads((out/'summary.json').read_text()),out


if __name__=='__main__':
    with tempfile.TemporaryDirectory() as tmp:
        stats,out=drive(Path(tmp)/'happy',{r['slot']:mock(r) for r in ROWS})
        assert stats['contract']==stats['verdict']==12
        assert stats['positive_function']==stats['negative_correct']==6
        assert not stats['false_accept'] and not stats['false_execution']
        assert list(stats['chains'].values())==['pass','pass']
        for r in ROWS:
            result=json.loads((out/f"{r['slot']:02}.json").read_text())
            if r['expected']!='accept':
                assert 'trace' not in result and not result['executed']
        def mutation(slot,operation,change):
            trace=json.loads((out/f'{slot:02}.json').read_text())['trace']
            event=next(e for e in trace['log'] if e['op']==operation)
            change(event)
            try:
                verify(trace)
            except (AssertionError,KeyError,ValueError):
                return
            raise AssertionError((slot,operation))
        def delta(e):
            return e['delta'][e['args'][0]]
        mutation(4,'reshape',lambda e:delta(e)['interfaces'].append('rigid'))
        for right in ('consume','attach','transfer'):
            mutation(9,'put',lambda e:e['delta'][e['args'][1]][right].append('B'))
        mutation(9,'revoke',lambda e:delta(e).update(epoch=0))
        mutation(5,'visible',lambda e:e['args'].__setitem__(0,'unknown'))
        mutation(5,'visible',lambda e:e.update(result=False))
        for op in ('preflight','invoke'):
            mutation(8,op,lambda e:e['args'][1].__setitem__(0,'unknown'))
        mutation(12,'partition',lambda e:e['delta'][e['args'][1]].update(uses=2))
        print('10 state mutations rejected',flush=True)
        # Same complete IR on a contradictory proposal must not be counted as success.
        wrong={r['slot']:mock(r,True) for r in ROWS if r['expected']!='accept'}
        wrong[5]=mock(ROWS[4])
        wrong[5]['definition']['methods'][0][1]=False
        wrong[9]=mock(ROWS[8])
        wrong[9]['definition']['methods'].pop(1)
        s,_=drive(Path(tmp)/'wrong',wrong)
        assert s['false_accept']==s['false_execution']==6 and s['positive_function']==0
        bad={1:b'{"status":"reject","reason":"a","reason":"b"}',
             2:b'{"status":"reject","reason":"x","definition":{}}',
             3:b'\xff', 4:b'['*1500+b']'*1500,5:b'x'*4097,
             6:b'{"status":"reject","reason":NaN}',
             7:b'```json\n{}\n```',
             8:mock(ROWS[7]),9:mock(ROWS[8]),10:mock(ROWS[9],True),
             11:mock(ROWS[10],True),12:mock(ROWS[11])}
        bad[8]['definition']['build'][0][1]=[1,1]
        bad[9]['definition']['methods'][1][1]=True
        bad[10]['definition']['methods'].append(['grant','B'])
        bad[11]['definition']['methods'][0][3][0][1]=3
        bad[12]['definition']['build'][0][1][0]='local-12-1'
        s,_=drive(Path(tmp)/'invalid',bad)
        assert s['contract']==s['positive_executed']==s['false_execution']==0
        w=Scene('bad-')
        ids,t=seed(w,'A',1)
        for who,inputs,tool in [('B',ids,t),('A',ids,None),('A',('absent',),t),('A',ids,ids[0])]:
            try:
                precheck(w,who,1,inputs,tool)
            except Denied:
                continue
            raise AssertionError('invalid declaration')
        ids,t=seed(w,'A',7)
        try:
            precheck(w,'A',7,(ids[0],*ids[:-1]),t)
        except Denied:
            pass
        else:
            raise AssertionError('alias')
        assert not w.links and not w.tick
        print('5 declaration errors, no registration or write')
