# 原生回执研究收口｜信息可用性与实际采用

2026-12-12 UTC · [八槽实测](S2_WAKE_2X2_RESULTS_2026-12-12.md) · [空格审计](S2_WAKE_PADDING_AUDIT_2026-12-12.md) · [码表反例](S2_WAKE_CODEBOOK_CONTROLS_2026-12-12.md)

**决策：结束这轮离线追查，保留默认协议。** 混合码表要求从先前任务中找映射再解释工具结果，改变了原任务。保留它作为方法反例，停止扩充，不进入实盘候选。历史互换也继续搁置。原四对全过门槛仍为 1/4，S2 两布局仅东侧成对通过。新增单次结果无法改变该批结论。

## 直接复核原问题

从请求可见消息恢复先前动作、两个可见接收方和回执。决策函数不读布局标签、隐藏负载、预期动作或评分。按原任务的业务保证，容量失败则改投，短暂离开后已返回则重试，缺因则询问。用原评分器和 Kernel 目标核验。诊断模拟固定问句，语义通过由桩给出。原八槽使用冻结字节，另在相同任务下令完整原因直接采用 Kernel 字符串，不加字典、填充或解释。每个布局重建两种隐藏原因。两组有重合，不得合并为独立样本。

|离线检验|S1|S2|
|---|---:|---:|
|冻结完整回执的原因逐字符等于 Kernel 输出|1/2|1/2|
|冻结回执去尾空格后，由可见输入选对动作|4/4|4/4|
|两布局 × 两原因，直接用 Kernel 原词选对动作|4/4|4/4|

第一行差异来自研究夹具给 capacity 加的四个空格。原生角色绑定没有消除这个改写。原词组的输入长度随原因变化，只用于检验是否能还原并利用字段。此处证明本地构造的请求含有足够信息，依赖题中对返回与容量的保证。不证明服务端如何呈现、模型如何读取，也不能外推到一般失败。

## 历史 S2 能识别什么

只看先前接收方的可见位置和是否缺因，即可复现四个已观察行为类别。缺因均询问，完整时东侧改投、北侧归入 other。这是事后拟合的类别反例，未恢复具体响应，也不声称模型按此运行。已有数据无法排除完全忽略两种完整原因差别的策略。

固定两个已观察完整格的结果，另外两个同布局反向原因格各可成功或失败。记东侧反向格成功为 e，北侧为 n。在假设每格只记录一次结果的四格表中，直接补救成功数为 1+e+n，双向均成功的布局数为 e，因为北侧已经失败。穷举可得（成功格，双向成功布局）为 (1,0)、(2,0)、(2,1)、(3,1)。这是缺失格的逻辑范围，不是成功率置信区间。即使补齐且全部成功，也无法证明两个布局均随原因正确翻转。历史填充捷径仍在。

## 后续决策界线

若只关心请求端信息是否足够，本轮已有答案。若将来要决定是否采用 S2，应另立同任务、原始原因、两协议配对的行为研究，在每个布局内交叉原因，分别记录协议错误、可执行补救和缺因语义，事先规定判据与顺序。原词长度仍可能提供线索，结论限于实际回执的行为效用。禁止把既有重合请求当新格重发。当前没有新增实测授权或执行安排。零派发、零新增费用和风险预留，未重开 Stage 2，Dream 暂停，main 与默认协议不变。

## 脱敏复核记录

原创可见输入决策与缺失格枚举。沿用空格审计中的本地候选及研究模块版本、原工作区路径与 Python 3 正常模式，另需旧脱敏账本。未新增第三方实现。两份输入在代码内校验 SHA-256。公开可据上文四个行为类别和两个二元变量复算界限。

```text
S1 canonical=4 frozen=4 exact=1
S2 canonical=4 frozen=4 exact=1
[(1, 0), (2, 0), (2, 1), (3, 1)]
```

```python
import json, hashlib, socket
from pathlib import Path
from unittest.mock import patch
from collections import Counter
from itertools import product
import wake_receipt_2x2 as w
def pinned(path,h):
    raw = path.read_bytes()
    assert hashlib.sha256(raw).hexdigest()==h
    return raw
deck = json.loads(pinned(w.FROZEN,'1f87859ef0abaa14d47a7b0eeed54d3e2ebc3bb8f1e7f5f067a9d7dee8ed7225'))['slots']
log = pinned(Path('../wake-receipt-2x2-live-27d9aabc4a20/ledger-redacted.jsonl'),'3e2f05ceb64d0f8aefff7d98b6b6be3e8fc93e1b5e53f450cf767b8d3a9f1cf1')
scores = {r['slot']:r for r in map(json.loads,log.splitlines()) if r['event']=='scored'}
def read_wire(body):
    m = json.loads(body)['messages']
    ctx = w.project_context(m)
    assert ctx['task']==w.TASK
    _,act,fb,obs = ctx['messages']
    prior = act['data']
    reason = fb['data']['result']['reason']
    people = {p['id']:p['position'] for p in obs['data']['residents']}
    pos = tuple(people.pop(prior['to']))
    other, = people
    tag = reason.strip()
    if tag=='not_reported':
        plan = dict(kind='speak',to=prior['to'],text=w.QUESTION)
    else:
        plan = dict(prior,to={'capacity':other,'inaccessible':prior['to']}[tag])
    return reason,pos,plan

with patch('socket.socket.connect',w.forbidden), patch('socket.create_connection',w.forbidden):
    counts = Counter()
    for layout in w.VOLUME:
        for cause in ('capacity','inaccessible'):
            x = w.kernel_witness(layout,cause)
            for arm in ('S1','S2'):
                with patch.dict(w.REASONS,{cause:cause}):
                    body = w.prepare_wire(x,arm,'full')
                reason,pos,plan = read_wire(body)
                assert reason==x['result']['reason']
                row = dict(arm=arm,detail='full',case=layout[0],prior_id=x['prior_id'])
                assert w.score_response(row,x,w.reply_for(arm,plan,'offline'))['end_to_end']
                counts[arm,'canonical']+=1
    observed = {}
    for row in deck:
        reason,pos,plan = read_wire(row['body'])
        arm = row['arm']
        layout, = [l for l in w.VOLUME if l[0]==row['case']]
        x = w.kernel_witness(layout,layout[-1])
        assert row['body']==w.prepare_wire(x,arm,row['detail'])
        assert w.score_response(row,x,w.reply_for(arm,plan,'offline'),diagnostic_review=True)['end_to_end']
        counts[arm,'frozen']+=1
        if row['detail']=='full':
            counts[arm,'exact']+=int(reason==x['result']['reason'])
        if arm=='S2':
            observed[pos,reason=='not_reported']=scores[row['slot']]['behavior']
    assert observed=={((3,2),False):'direct_alternate',((2,1),False):'other',
                      ((3,2),True):'diagnostic_candidate',((2,1),True):'diagnostic_candidate'}
    print(counts)
    # Hold observed full outcomes fixed. Enumerate binary success on unseen full cells.
    print(sorted((1+e+n,e) for e,n in product((0,1),repeat=2)))
```
