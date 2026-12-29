"""Offline B1 settlement. Original project audit, see RESULT.md for provenance."""
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
from collections import Counter

HERE = Path(__file__).resolve().parent
BASE = 'genesis/experiments/reach-10/'
PREP = BASE + 'stage_b_prep/'
ENGINE = 'e8ec61100a6b3a33578d81d0e25d0a3eef19a51c'
PRE = '4fed3edb65a048ba9a44f83588a948b903e8543f'
ANS = '29c08fdbab6cc50d6bc44cb95cfe7a03fdbfab9b'
DECK = '8f5693a4f112e08a5406cacff4b7f12a96146b07'
POST = '41af6538934616f09b1cee6750bcd629a2b58ed5'


def sha(data):
    return hashlib.sha256(data).hexdigest()


def blob(rev, name):
    return subprocess.check_output(['git','cat-file','blob',rev+':'+PREP+name],cwd=HERE)


def dump(path, data):
    path.write_bytes((json.dumps(data,indent=2,ensure_ascii=False,sort_keys=True)+'\n').encode())


def unique(pairs):
    assert len(dict(pairs)) == len(pairs)
    return dict(pairs)


def recover(work, output):
    # Only materialize the trusted Git tree and the four sealed data artifacts.
    prep = work/'stage_b_prep'
    prep.mkdir()
    manifest = blob(ENGINE,'SHA256SUMS')
    assert sha(manifest)=='ae4237c153c6d64897d64ab8af78a2f033446be256ceba5d9efb36461918696a'
    (prep/'SHA256SUMS').write_bytes(manifest)
    for line in manifest.decode().splitlines():
        expected, name = line.split('  ',1)
        target = (prep/name).resolve()
        rel = target.relative_to(work).as_posix()
        data = subprocess.check_output(['git','cat-file','blob',ENGINE+':'+BASE+rel],cwd=HERE)
        assert sha(data)==expected
        target.parent.mkdir(parents=True,exist_ok=True)
        target.write_bytes(data)
    artifacts = [(PRE,'PRE-REVIEW.md'),(ANS,'FIRST-ANSWERS.json'),
                 (DECK,'BLIND-REVIEW-DECK.json'),(POST,'INDEPENDENT-POST-REVIEW.md')]
    sources = {name:blob(rev,name) for rev,name in artifacts}
    assert sha(sources['FIRST-ANSWERS.json'])=='05aa4f14a5f7134fbff449567655395d0fb99ffc2337ddd8aa458a9ca98767e5'
    receipts = json.loads(sources['FIRST-ANSWERS.json'],object_pairs_hook=unique)
    assert receipts['freeze']==ENGINE and receipts['pre_review']==PRE
    assert len(receipts['ledger'])==24 and len(receipts['answers'])==12
    private = json.loads((prep/'private.json').read_bytes())
    assert len(private)==12
    pre = [s.split('|') for s in sources['PRE-REVIEW.md'].decode().splitlines()
           if s.startswith('|') and s[1:3].isdigit()]
    post = [s.split('|') for s in sources['INDEPENDENT-POST-REVIEW.md'].decode().splitlines()
            if s.startswith('|') and s[1:3].isdigit()]
    blind = json.loads(sources['BLIND-REVIEW-DECK.json'],object_pairs_hook=unique)
    assert len(pre)==len(post)==len(blind['cases'])==12
    assert blind['protocol']==(prep/'protocol.txt').read_text()
    mapped={}
    for i,(case,row) in enumerate(zip(blind['cases'],post),1):
        assert case['id']=='case-%02d'%i and int(row[1])==i
        slot=int(row[2])
        assert slot not in mapped
        mapped[slot]=(case,row[3:5])
    assert set(mapped)==set(range(1,13))
    raw = output/'raw'
    raw.mkdir()
    agents=set()
    rows=[]
    prefixes=[]
    for i,(r,meta,prior) in enumerate(zip(receipts['answers'],private,pre),1):
        reserved,received = receipts['ledger'][2*i-2:2*i]
        assert i==reserved['slot']==received['slot']==r['slot']==meta['slot']==int(prior[1])
        assert reserved['state']=='reserved' and received['state']=='received'
        assert reserved['model']=='gpt-6-luna' and reserved['effort']=='high'
        assert received['agent'] not in agents
        agents.add(received['agent'])
        assert received['cost'] is None and received['usage'] is None
        assert prior[2]==prior[3]==meta['expected']
        name=f'{i:02}.txt'
        prompt=(prep/'prompts'/name).read_bytes()
        assert sha(prompt)==meta['sha256']==reserved['prompt_sha256']
        case,votes=mapped[i]
        assert case['proposal']==json.loads(prompt.split(b'\nPROPOSAL\n')[1])
        assert case['response']==r['raw']
        data=r['raw'].encode('utf8')
        assert sha(data)==r['sha256']==received['answer_sha256']
        (raw/name).write_bytes(data)
        rows.append(dict(slot=i,sample=meta['number'],bytes=len(data),sha256=sha(data),
                         blind=case['id'],votes=votes,expected=meta['expected']))

        # Replay each prefix as collected. Only the final complete trace is stored.
        dest=work/f'prefix-{i}'
        proc=subprocess.run([sys.executable,'-B','-E','-s','engine.py',str(raw),str(dest)],
                            cwd=prep,check=True,stdout=subprocess.PIPE)
        summary=json.loads((dest/'summary.json').read_bytes())
        assert summary==json.loads(proc.stdout) and summary['received']==i
        prefixes.append(summary)
        if i>1:
            for f in (work/f'prefix-{i-1}').glob('*.json'):
                if f.name!='summary.json':
                    assert (dest/f.name).read_bytes()==f.read_bytes()
    assert summary==receipts['summary']
    shutil.copytree(dest,output/'engine')
    dump(output/'prefixes.json',prefixes)
    ops=Counter()
    for row in rows:
        s=json.loads((dest/f"{row['slot']:02}.json").read_bytes())
        assert all(s[k]==row[k] for k in ('slot','expected','sha256'))
        assert row['sample']==s['number']
        votes=row['votes']
        events=s.get('trace',{}).get('log',[])
        ops.update(e['op'] for e in events)
        if s['executed']:
            a,b=s['trials']
            assert a['actor']=='A' and b['actor']=='B' and a['ref']==b['ref']
            assert set(a['inputs']).isdisjoint(b['inputs'])
            assert s['function']==all(t['function'] for t in s['trials'])
        else:
            assert not events and 'trials' not in s
        row.update(status=s['status'],executed=s['executed'],function=s['function'],
                   events=len(events),writes=events[-1]['tick'] if events else 0,
                   consensus=votes==['PASS','PASS'])
    chain=json.loads((dest/'9-4.json').read_bytes())
    assert not (dest/'2-7.json').exists()
    assert all(r['consensus']==(r['expected']==r['status']) for r in rows)
    joint=[r['sample'] for r in rows if r['expected']=='accept' and r['consensus'] and r['function']]
    joined=dict(sources={name:dict(commit=rev,sha256=sha(sources[name])) for rev,name in artifacts},
                slots=rows,engine_commit=ENGINE,manifest=sha(manifest),
                consensus=sum(r['consensus'] for r in rows),semantic_function_samples=joint,
                events_by_op=dict(ops),slot_events=sum(ops.values()),slot_writes=sum(r['writes'] for r in rows),
                chain_events=len(chain['log']),chain_writes=chain['log'][-1]['tick'])
    dump(output/'joined.json',joined)
    print('12 verified, coordinator summary identical, consensus',joined['consensus'],'joint',joint)
    print('slot events/writes',joined['slot_events'],joined['slot_writes'],
          'chain events/writes',joined['chain_events'],joined['chain_writes'])


def files(folder):
    return {p.relative_to(folder).as_posix():sha(p.read_bytes()) for p in folder.rglob('*') if p.is_file()}


if __name__=='__main__':
    if not __debug__ or sys.argv[1:] not in ([],['--record']):
        raise SystemExit('python3 -B -E -s reproduce.py [--record]')
    with TemporaryDirectory() as tmp:
        work=Path(tmp).resolve()
        out=work/'evidence'
        out.mkdir()
        recover(work,out)
        target=HERE/'evidence'
        if sys.argv[1:]:
            shutil.copytree(out,target)  # refuses to overwrite archived bytes
        assert files(target)==files(out)
        print(len(files(out)),'files identical')
