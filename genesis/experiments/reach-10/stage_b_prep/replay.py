"""Independent state reconstruction for B1. No World calls, old answer or score inputs."""
from collections import Counter
from hashlib import sha256
import json

RIGHTS = ('read','use','consume','attach','transfer')
SOURCE = dict(grain='wood',rigid='wood',loose='fiber',flex='fiber',
              rock='stone',masonry='stone',plate='stone',edge='metal',edge_insert='metal')


def canonical(x):
    return json.dumps(x,sort_keys=True,allow_nan=False)


def verify(data):
    # Normalize tuple wire representations only, never model replies.
    data = json.loads(canonical(data))
    plans, requests = data['plans'], data['requests']
    for ref,p in plans.items():
        assert ref == sha256(canonical(['A1.1',p]).encode()).hexdigest()
    rows, origins, pos, tick = {}, [], {'A':[0,0],'B':[0,0]}, 0
    pending = None
    registered = set()
    observed = set()

    def permitted(r,mode):
        assert r['owner']==a or a in r[mode]

    def local(r):
        mode,target = r['loc']
        assert mode in ('hand','ground','fixed')
        x,y = pos[target] if mode=='hand' else target
        assert abs(x-pos[a][0])+abs(y-pos[a][1])<=1

    def lot(k,spec,mode,read=True):
        r = rows[k]
        local(r)
        permitted(r,mode)
        if read:
            permitted(r,'read')
        assert r['loc'][0] in ('ground','hand') and r['interfaces']==[spec[0]]
        assert len(r['units'])==spec[1] and r['source_material']==SOURCE.get(spec[0],spec[0])

    def fresh(owner,form,units,uses=0):
        return dict(owner=owner,form=form,label=form,units=units,loc=['hand',owner],
                    source_material=SOURCE.get(form,form),uses=uses,epoch=0,
                    interfaces=[] if form=='assembly' else [form],**{k:[] for k in RIGHTS})

    def blocked(cell,flag):
        return any(r['loc']==['fixed',cell] and plans[r['ref']][flag] and
                   len(r['parts'])==len(plans[r['ref']]['inputs']) for r in rows.values())

    def capacity(r,p):
        return sum(n for i,deps,n in p['seats'] if all(str(j) in r['parts'] for j in [i]+deps))

    for idx,e in enumerate(data['log']):
        op,a,args,d = (e[k] for k in ('op','actor','args','delta'))
        cmd = requests.get(str(idx))
        if cmd is not None:
            observed.add(str(idx))
            assert cmd[0]==a
        changed = set()
        expected = None
        if pending:
            assert a==pending[0] and op in ('bind','reshape','partition')
        if op=='seed':
            k, = d
            assert k not in rows
            form = d[k]['form']
            units = [f'{k}/{form}/{i}' for i in range(len(d[k]['units']))]
            assert 1<=len(units)<=32
            origins.extend(units)
            rows[k] = fresh(a,form,units,2 if form in ('edge','edge_insert') else 0)
            changed.add(k)
        elif op in ('invoke','preflight'):
            assert cmd==[a]+args
            ref,ids,tool = args
            p = plans[ref]
            assert len(ids)==len(set(ids))==len(p['inputs']) and tool not in ids
            for k,spec in zip(ids,p['inputs']):
                lot(k,spec,'attach' if p['groups'] else 'consume')
            if tool is not None:
                lot(tool,[p['borrow'],1],'use')
                assert rows[tool]['uses']>0
            else:
                assert not p['borrow']
            if op=='preflight':
                registered.add(ref)
            else:
                assert ref in registered
                pending = (a,ref,ids,tool,0,None)
        elif op=='bind':
            _,ref,ids,tool,step,root = pending
            p = plans[ref]
            key,group = args
            assert group==p['groups'][step]
            if step==0:
                assert key not in rows
                rows[key] = dict(fresh(a,'assembly',[]),ref=ref,parts={})
            else:
                assert key==root
            changed.add(key)
            for i in group:
                k = ids[i]
                rows[k]['loc'] = ['load' if p['load'] and p['load'][0]==i else 'part',key]
                if p['gate'] and p['gate'][0]==i:
                    rows[k]['socket']=0
                rows[key]['parts'][str(i)]=k
                changed.add(k)
            pending = (a,ref,ids,tool,step+1,key) if step+1<len(p['groups']) else None
        elif op=='reshape':
            _,ref,ids,_,_,_ = pending
            assert args==ids and plans[ref]['reshape']=='flex'
            k, = ids
            assert rows[k]['form']=='loose' and len(rows[k]['units'])==2
            rows[k].update(form='flex',interfaces=['flex'],ref=ref,parts={})
            pending = None
            changed.add(k)
        elif op=='partition':
            k,work,parts = args
            if pending:
                _,ref,ids,tool,_,_ = pending
                assert [k]==ids and work==tool and plans[ref]['split']==parts
                assert rows[work]['form']=='edge' and parts==[['rigid',1],['rigid',1]]
                pending = None
            else:
                _,method,root,raw = cmd
                assert method=='process' and k==raw
                r = rows[root]
                permitted(r,'use')
                local(r)
                p = plans[r['ref']]
                slot,kind,cuts,life = p['mill']
                assert r['loc'][0]=='fixed' and len(r['parts'])==len(p['inputs'])
                assert r['parts'][str(slot)]==work and rows[work]['form']=='edge_insert'
                assert life==2 and parts==cuts==[['plate',2],['masonry',1]]
                lot(k,[kind,3],'consume',False)
            original = rows[k]
            units = original['units']
            expected = e['result']
            assert len(expected)==len(parts)
            for out,(form,n) in zip(expected,parts):
                assert out not in rows and len(units)>=n
                rows[out] = fresh(original['owner'],form,units[:n])
                units = units[n:]
            assert not units and rows[work]['uses']>0
            original.update(loc=['spent',None],units=[])
            rows[work]['uses']-=1
            changed.update([k,work,*expected])
        elif op=='visible':
            k, = args
            assert cmd==[a,k] and k in rows
            mode,target = rows[k]['loc']
            expected = False
            if mode in ('ground','fixed'):
                x,y = pos[a]
                u,v = target
                expected = (v==y and 0<=u-x<=3 and
                            not any(blocked([i,y],'opaque') for i in range(x+1,u)))
        elif op=='fixture.rename':
            for k in d:
                rows[k]['label']=d[k]['label']
                changed.add(k)
        elif op.startswith('denied.'):
            assert not d and not cmd
        elif op=='prepare':
            ticket,command,epochs = args
            assert ticket==idx
            for k,version in epochs.items():
                assert rows[k]['epoch']==version
        else:
            assert cmd==[a,op]+args
            k,arg = args
            if op=='walk':
                assert sum(abs(x-y) for x,y in zip(pos[a],k))<=1 and not blocked(k,'solid')
                pos[a]=k
            else:
                r = rows[k]
                permitted(r,'read' if op=='items' else 'use')
                local(r)
                if op!='items':
                    changed.add(k)
                if op in RIGHTS or op=='revoke':
                    assert r['owner']==a
                    if op=='revoke':
                        for name in RIGHTS:
                            r[name]=[b for b in r[name] if b!=arg]
                        r['epoch']+=1
                    elif arg not in r[op]:
                        r[op].append(arg)
                elif op in ('place','drop','lift','give'):
                    assert r['owner']==a
                    if op=='give':
                        r.update(owner=arg,loc=['hand',arg],epoch=r['epoch']+1,**{f:[] for f in RIGHTS})
                    elif op=='lift':
                        r['loc']=['hand',a]
                    else:
                        r['loc']=['fixed' if op=='place' else 'ground',arg]
                else:
                    p = plans[r['ref']]
                    if op=='detach':
                        assert r['owner']==a and arg in r['parts'].values()
                        release = [arg]
                        if p['load'] and any(r['parts'].get(str(j))==arg for j in p['load'][1:]):
                            load = r['parts'].get(str(p['load'][0]))
                            if load:
                                release.append(load)
                        for child in release:
                            rows[child]['loc']=['hand',rows[child]['owner']]
                            rows[child].pop('socket',None)
                            changed.add(child)
                        r['parts']={i:v for i,v in r['parts'].items() if v not in release}
                        if not r['parts']:
                            r['loc']=['spent',None]
                    else:
                        assert r['loc'][0]=='fixed'
                        if p['gate']:
                            cover = r['parts'][str(p['gate'][0])]
                            assert len(r['parts'])==len(p['inputs'])
                            if op=='shift':
                                rows[cover]['socket']^=1
                                changed.add(cover)
                            else:
                                assert rows[cover]['socket']==0
                        inside = [j for j,v in rows.items() if v['loc']==['inside',k]]
                        if op=='items':
                            expected=[inside,capacity(r,p)]
                        elif op=='put':
                            assert rows[arg]['loc']==['hand',a] and len(inside)<capacity(r,p)
                            rows[arg]['loc']=['inside',k]
                            changed.add(arg)
                        elif op=='take':
                            assert arg in inside
                            item=rows[arg]
                            permitted(item,'transfer')
                            item['loc']=['hand',a]
                            if item['owner']!=a:
                                item.update(owner=a,epoch=item['epoch']+1,**{f:[] for f in RIGHTS})
                            changed.add(arg)
                        else:
                            assert op=='shift' and p['gate']
        if op not in ('seed','fixture.rename') and (changed or op=='walk'):
            tick+=1
        assert canonical(e['result'])==canonical(expected)
        assert tick==e['tick']==128-e['energy']<=128
        assert pos==e['positions'] and e['layers']==['soil','roof']
        assert canonical(d)==canonical({k:rows[k] for k in changed})
        assert Counter(origins)==Counter(u for r in rows.values() for u in r['units'])
        fixed = [tuple(r['loc'][1]) for r in rows.values() if r['loc'][0]=='fixed']
        assert len(set(fixed))==len(fixed)
        for parent,n in Counter(r['loc'][1] for r in rows.values() if r['loc'][0]=='inside').items():
            assert n<=capacity(rows[parent],plans[rows[parent]['ref']])
    assert not pending and observed==set(requests) and registered==set(plans)
    assert canonical(data['final'])==canonical(rows)
    return tick
