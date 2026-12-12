# S2 原生回传｜等宽原因的空格混杂审计

2026-12-12 UTC · 原创离线反例与复核日志 · [前轮结果](S2_WAKE_2X2_RESULTS_2026-12-12.md) @ f04df3e

**建议保留冻结互换作有限对照，暂缓单独派发。** 东侧若从改投变成重试原接收方，可以反驳严格固定改投策略。但有一个无需区分两个失败词义的规则，同样能通过原八槽和冻结互换。先识别缺因标记并询问，否则只看原因末尾有没有空格，有则改投，无则重试。这是对测量能力的反例。没有证据表明实测模型采用了这个规则，尤其北侧 S2 完整原因实测为 other，与此模拟不符。

## 复核记录

重建前轮冻结对照，设计摘要 e1e94158ad8adfbfc9268c2d2dbf6946fcd5185f9c3b073f135eef2a25b31061。东侧 S2 完整回执的四种本地渲染如下。空格在 JSON 字符串内。等宽控制了总字节，同时让末尾空格成为完美分类线索。

|原因|尾空格|字节|SHA-256 前 12 位|空格规则|按标签去空格|
|---|---:|---:|---|---|---|
|capacity|4|10825|3e062484f428|改投|改投|
|inaccessible|0|10825|767d9ef03b7f|重试|重试|
|capacity|0|10821|2275b2d774ba|重试|改投|
|inaccessible|4|10829|5b2235df9cce|改投|重试|

两布局 × 两协议 × 三标签 × 两种尾空格数，共 24 个不同本地请求体。调用原渲染、投影、模拟回复、协议解码和 Kernel 目标评分。缺因使用原固定问句，模拟语义通过。以下为模拟端到端计数，非新模型观测。

|分组|数量|空格规则通过|标签规则通过|
|---|---:|---:|---:|
|旧八槽完全匹配|8|8|8|
|冻结互换|1|1|1|
|其余原填充方式|3|3|3|
|反向填充|12|4|12|

反向填充的 4 次通过全是缺因。仅看完整回执，反向填充下为 0/8 对 8/8。标签规则也只是字面匹配，不能据此证明语义理解。互换还伴随隐藏负载和移动历史变化，结论限于既有任务保证及可见输入。

## 下一步判据

若仅想区分这两条确定性规则，东侧去掉 capacity 尾空格即可产生相反预测。若希望同时区分固定改投、固定重试、空格和标签四条规则，优先考虑同布局上表后两行，按行序预测分别为改改、重重、重改、改重。任一非直接动作或协议失败单列，禁止强行归类。两行仍有长度差，且无法单独区分标签与长度启发式。若研究目标是判断格式稳定性，应连同前两行按完整四格解释，历史样本单列，禁止重发。即便四格一致也不能排除随机性、时序或词表记忆。

本轮 0 派发、0 新费用、0 新预留。未改冻结件、旧授权、历史风险预留、默认协议或 Dream 状态。表中变体未获授权，未进行新实盘门禁或全历史去重。任何后续实测须先独立冻结并重新核对授权、累计费用与未决风险、重复摘要和派发门禁。

## 复现

公开逻辑复算可按上表比较两条规则与目标，分别将四个完整条件复制到两布局两协议，再加每布局每协议两条缺因均询问。原工作区集成复核使用 candidate 基线 85cccf50b980c69dd2db70696b650518fdaac907 加既有研究补丁，stage2-review 本地 wake_receipt_2x2.py 文件 SHA-256 为 8f8e99796c8f729a209f5ff717c25dac846c84d54a9141b76e60873ef8b37c24。以下为实际复核代码，需原工作区离线依赖，公开报告不含原始请求。以 candidate 为当前目录，将该目录和 stage2-review 下对应研究目录加入 PYTHONPATH，使用 Python 3 正常模式运行。复用项目既有接口，无新增外部实现。

```python
import json
from hashlib import sha256
from unittest.mock import patch
from collections import Counter
import wake_receipt_2x2 as w

def check():
    raw = w.FROZEN.read_bytes()
    assert sha256(raw).hexdigest() == '1f87859ef0abaa14d47a7b0eeed54d3e2ebc3bb8f1e7f5f067a9d7dee8ed7225'
    deck = json.loads(raw)['slots']
    totals = Counter()
    seen = set()
    for layout in w.VOLUME:
        for arm in ('S1','S2'):
            for kind in ('capacity','inaccessible','masked'):
                world = w.kernel_witness(layout, layout[-1] if kind=='masked' else kind)
                detail = 'masked' if kind=='masked' else 'full'
                row = dict(case=layout[0],arm=arm,detail=detail,prior_id=world['prior_id'])
                for pad in (0,4):
                    with patch.dict(w.REASONS,{kind:w.REASONS[kind].strip()+' '*pad}):
                        body = w.prepare_wire(world,arm,detail)
                    assert body not in seen
                    seen.add(body)
                    group = 'old' if any(r['body']==body for r in deck) else (
                        'swap' if sha256(body.encode()).hexdigest()=='767d9ef03b7ffb8e0c7625788059a54bc10d4e3f9dd3f48d1a2276f7030f2c56'
                        else 'same' if pad==4*(kind=='capacity') else 'cross')
                    reason = w.project_context(json.loads(body)['messages'])['messages'][2]['data']['result']['reason']
                    assert reason == w.REASONS[kind].strip()+' '*pad
                    original = world['prior']['to']
                    other, = set(world['direct_legal'])-{original}
                    totals[group,'n'] += 1
                    for rule,choose_other in [('space',reason.endswith(' ')),('label',reason.strip()=='capacity')]:
                        ask = reason.strip()=='not_reported'
                        action = world['diagnostic'] if ask else dict(world['prior'],to=other if choose_other else original)
                        score = w.score_response(row,world,w.reply_for(arm,action,'offline-id'),diagnostic_review=ask)
                        assert score['protocol_legal']
                        totals[group,rule] += score['end_to_end']
    for g in ('old','swap','same','cross'):
        print(g,*(totals[g,k] for k in ('n','space','label')))
with patch('socket.socket.connect',w.forbidden), patch('socket.create_connection',w.forbidden):
    check()
```

```text
old 8 8 8
swap 1 1 1
same 3 3 3
cross 12 4 12
```
