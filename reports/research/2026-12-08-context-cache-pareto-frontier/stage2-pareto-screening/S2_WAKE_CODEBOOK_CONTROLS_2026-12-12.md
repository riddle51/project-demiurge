# S2｜无填充、等字节的回执代码对照

2026-12-12 UTC · 原创离线方法审计 · [前置空格反例](S2_WAKE_PADDING_AUDIT_2026-12-12.md)

**结论：淘汰每布局 9 格的循环简表。保留每布局 27 格的混合顺序表，作为检验代码与位置捷径的离线基准。** 108 格全排列用于核对简表遗漏。三套均未实测，无派发计划。该设计增加字典解码负担，不能直接复判历史 S2，不能从模拟通过率推断模型理解或协议优劣。

## 机制与证据

原 Kernel 的失败结算、观察、动作、目标和 S2 原生工具链沿用前轮。只在研究渲染时，将工具结果 reason 改为单字符 A、B 或 C，在先前的用户任务末尾附一份三项映射。每份字典都包含 capacity、inaccessible、not_reported，各一次。目标依次为改投、重试原接收方、询问。后者在两种隐藏状态产生完全相同请求，只计一次。模拟使用固定问句和已知语义标签。

两个布局各 6 种代码顺序 × 6 种含义顺序 × 3 种实际回执。216 个不同请求均为 10,898 字节，无原因尾空格。逐布局去除字典和工具结果后，解析结构各只有一种。每份字典内仅切换代码即可改变正确目标。核对旧六份账本 76 个不同摘要以及旧冻结互换，无匹配。本地代理风险筛查通过，未验证服务端分词、缓存、时序、费用或新授权。

|模拟策略|循环简表 18|混合顺序 54|全排列 216|
|---|---:|---:|---:|
|按字典匹配并查目标表|18|54|216|
|固定改投、只看代码、只看位置、代码与位置相加（各自）|6|18|72|
|两倍位置减代码|18|18|72|
|首项含义加位置|18|36|144|

表中数字为原评分器端到端通过数。索引从 0 开始，计算模 3。固定规则的表现是构造反例，非模型观测。

## 为什么缩到 27 格

设 p 为条目位置，t 为首代码索引。循环简表令代码为 p+t，含义为 p−t。即使边际平衡，正确目标仍等于 2p−代码。只用代码和位置即可满分。

若每布局要求覆盖全部 9 个（代码，位置）组合且每个组合三目标等频，至少需要 27 格。令首含义 u 独立遍历三值，代码仍为 p+t，含义为 u±p。东侧 t 为 0、2 时取正，北侧反向。给定代码与位置就固定了 t，遍历 u 使三种目标各出现一次。故任意仅用布局、代码和位置的确定性规则，在该表恰好命中三分之一（限定输出三种标准动作）。字典单独也无法识别目标。初版统一正向时，首含义加位置拿到 54/54，改为混合方向后降至 36/54。

**剩余限制**：混合表仍可用布局与首代码推算方向，再用首含义和位置获得满分。全排列破坏这条固定方向规律，但按字面查目标仍可满分。要声称超越字典查表，需另行改变任务中原因与可执行补救的关系并验证 Kernel，现有证据不足。不同标签顺序还可能改变分词。若未来出现非直接动作、协议错误或缺因问句，按既有分项与独立语义审核处理，不能把模拟问句判定套在真实输出上。

## 复核日志与复现

基线及原研究依赖见前置审计。原工作区 candidate 下，Python 3 正常模式，PYTHONPATH 包含当前目录、stage2-review 中对应研究目录和同级 wake-receipt-2x2-aggregate-audit。复用项目模块，无新增第三方实现。公开逻辑复算可直接按上述排列与模 3 公式枚举。以下集成校验需本地旧账本，仅提取请求摘要。集合指纹取排序后逐行 SHA-256 十六进制串，含末尾换行，再取 SHA-256。集合无执行顺序。

```text
east {10898}
north {10898}
full 104 groups 216 wires 4e95a169a4aa1a9b63fea629c58d6841125028bcb9afc26333099c15307cfa25
small 18 marginal groups 18 wires e47bc5f221eb71e5a237d665652bf6067e652d0e4a36d4e54902b2e5a1f7f61e
mixed 48 groups 54 wires ba99efb2dabb3d6ff580ed2f402f00b44178d0a2f6f3220d7b686fa409a79d32
```

零外部模型请求、零新增费用及预留。未启用 Stage 2、旧互换或 Dream。任何未来实测须另核授权、预算、未决预留、历史去重和派发门禁。

```python
from itertools import permutations
from unittest.mock import patch
from hashlib import sha256
from collections import Counter, defaultdict
import json, re
from pathlib import Path
import wake_receipt_2x2 as w

labels = ('capacity','inaccessible','not_reported')
codes = 'ABC'
digest = lambda b: sha256(b).hexdigest()
root = Path('..')
import cause_swap as cs
used = set()
for f in cs.LIVE_FILES:
    used.update(re.findall(rb'"(?:body_sha256|wire_sha256|request_sha256)"\s*:\s*"([0-9a-f]{64})"',(root/f).read_bytes()))
assert len(used)==76
seen = set()
stats = Counter()
mid, middle, balanced = Counter(), set(), defaultdict(Counter)
small = Counter()
sub = set()
mini = defaultdict(Counter)
buckets = defaultdict(Counter)
with patch('socket.socket.connect',w.forbidden), patch('socket.create_connection',w.forbidden):
    for layout in w.VOLUME:
        worlds = [w.kernel_witness(layout,k) for k in labels[:2]]
        widths, skeletons = set(), set()
        for keys in permutations(codes):
            for vals in permutations(labels):
                legend = ', '.join(k+'='+v for k,v in zip(keys,vals))
                task = w.TASK+' For this give receipt, reason codes are '+legend+'.'
                def render(i, world):
                    detail = 'masked' if i==2 else 'full'
                    with patch.dict(w.REASONS,{'masked' if i==2 else labels[i]:keys[vals.index(labels[i])]}), patch.object(w,'TASK',task):
                        return w.prepare_wire(world,'S2',detail)
                for i in range(3):
                    x = worlds[i%2]
                    b = render(i,x)
                    if i==2: assert b==render(i,worlds[1])
                    h = digest(b.encode())
                    assert h not in seen and h.encode() not in used and not h.startswith('767d9ef03b7f')
                    seen.add(h)
                    g = w.gate_wire(b,'decide','S2',24500)
                    assert g['safe_proxy'] and g['bytes']+4096<=32000 and g['local_proxy_with_margin']-4096<=16000
                    widths.add(len(b.encode()))
                    m = json.loads(b)['messages']
                    assert [e['role'] for e in m]==['system','user','assistant','tool','user']
                    receipt = json.loads(m[3]['content'])
                    c = receipt['reason']
                    assert receipt=={'ok':False,'reason':c} and c in tuple(codes)
                    assert b.count(legend)==1 and task in m[1]['content']
                    pairs = re.findall(r'([ABC])=([a-z_]+)',m[1]['content'])
                    assert len(pairs)==3 and dict(pairs)[c]==labels[i]
                    pos = [k for k,v in pairs].index(c)
                    sk = b.replace(legend,'#')
                    a = json.loads(sk)
                    a['messages'][3]['content'] = '#'
                    skeletons.add(w.wire_json(a))
                    for key in [(c,pos),legend,c,pos,len(b.encode())]:
                        buckets[layout[0],key][i]+=1
                    first = x['prior']['to']
                    second, = set(x['direct_legal'])-{first}
                    actions = [dict(x['prior'],to=second),x['prior'],x['diagnostic']]
                    row = dict(case=layout[0],arm='S2',detail='masked' if i==2 else 'full',prior_id=x['prior_id'])
                    t = codes.index(keys[0])
                    keep = all(keys[p]==codes[(p+t)%3] and vals[p]==labels[(p-t)%3] for p in range(3))
                    trick = (2*pos-codes.index(c))%3
                    use = all(keys[p]==codes[(p+t)%3] and vals[p]==labels[((1 if (t+int(layout[0]=="north"))%2==0 else -1)*p+labels.index(vals[0]))%3] for p in range(3))
                    if use:
                        middle.add(h)
                        for key in [(c,pos),legend,c,pos]:
                            balanced[layout[0],key][i]+=1
                    if keep:
                        sub.add(h)
                        for key in [legend,c,pos]:
                            mini[layout[0],key][i]+=1
                    for name,j in [('rotation',(labels.index(pairs[0][1])+pos)%3),('shortcut',trick),('lookup',labels.index(dict(pairs)[c])),('fixed',0),('code',codes.index(c)),('position',pos),('joint',(codes.index(c)+pos)%3)]:
                        s = w.score_response(row,x,w.reply_for('S2',actions[j],'fresh-id'),diagnostic_review=j==2)
                        assert s['protocol_legal']
                        stats[name]+=s['end_to_end']
                        if use: mid[name]+=s["end_to_end"]
                        if keep: small[name]+=s['end_to_end']
        assert len(skeletons)==len(widths)==1
        print(layout[0],widths)
assert all(len(v)==3 and len(set(v.values()))==1 for v in buckets.values())
print(len(buckets),len(seen),digest(('\n'.join(sorted(seen))+'\n').encode()),stats)
assert all(sorted(v.values())==[1,1,1] for v in mini.values())
print(len(mini),len(sub),digest(('\n'.join(sorted(sub))+'\n').encode()),small)
assert all(len(v)==3 and len(set(v.values()))==1 for v in balanced.values())
print(len(balanced),len(middle),digest(('\n'.join(sorted(middle))+'\n').encode()),mid)
```
