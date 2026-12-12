# EVENT2 操作与离线验收

2026-12-12 · [预注册](EVENT2_PREREG_2026-12-12.md) · [一次性入口](event2.py) · [测试](test_event2.py) · [评审规则](EVENT_RETENTION_PREREG_2026-12-12.md)

## 边界与准入

新世界 202612301、202612302，各一个自由居民。原配置、默认 S0、原生 Dream 1024 编码字节、8192 生成上限和原触发逻辑。每世界最多 24 Wake、2 Dream、36 tick，第二次压缩后第一个有效 Wake 结算即停。无额外行为探针、备用种子或引导。首次独立检验首个可核实经历的写入与延续。对自然样本的实际评分尚未发生。

|项目|人民币|
|---|---:|
|项目已知累计，含上次实盘|0.18624000|
|历史两笔未决，单列|3.6582912|
|预留一笔在途|1.8291456|
|派发风险基数|5.67367680|
|48 × 0.006808 加 4 × 0.0129616 的新增上界|0.3786304|
|风险覆盖上界|6.05230720|
|累计硬上限，等于即停|10.00|

每笔按已知累计、两笔历史未决、单笔在途、本组已确认公开价及本组所有剩余槽无缓存上界重新计算，包含当前请求。已结束世界的未用槽作废。超过本组冻结上界或触及累计硬上限均拒绝。按历史公开价每百万 token 未缓存输入 0.20、缓存输入 0.04、输出 0.80 元，R 已含于 O，不另计。计费容差上限 510 / 8202，输入不超过 32000。HTTP、模型、总量、缓存或推理明细未知即停并保留在途。已核费但内容非法另列，不算遗漏。只有模型别名时不能保证底层快照一致。

本入口重验已知的 158 个历史摘要及 CYCLES2 锚定的 29 个保留摘要，合计 187 个。首笔重新渲染互异且均无碰撞，后续在生成时再查，含所有新保留记录。不能感知其他工作区的并发请求或未归档变化。**协调端须保证项目排他窗口、费率仍适用、基数及历史无变化。** 有变化先停并重定基数及历史，不改已消费目录。凭据不交给本研究模块或任何评审。该入口无法自行核实外部授权真伪与账单。

## 运行前只读检查

沿用原 candidate 和私有历史归档。依赖同目录 [cycles2](cycles2.py)、[event_retention](event_retention.py)、[event_observer](event_observer.py) 以及历次固定研究依赖。公开仓库本身不能替代这些历史证据。不要启动任何旧批次。

```bash
D=../valley-discovery-v1
export PYTHONPATH=.:../stage2-review/reports/research/2026-12-08-context-cache-pareto-frontier:../valley-cai-1024-ready:../valley-geometry-v1:$D
sha256sum "$D/event2.py" "$D/test_event2.py"
python -B "$D/event2.py" status
python -B -c 'import event2 as a; print(a.h(a.plan()))'
python -B "$D/test_event2.py"
```

|核对对象|SHA-256|
|---|---|
|入口|fddbd6a78b0af82085ec46603ae431f83534399dc487acfd473e0db79539bdac|
|测试|ba870b409e2a18237faa180115cd74f3c7f9b855ff11ca7d09d28c5581ffbe02|
|未批准计划|7b0ec922209bfb67680ffd87dd8846d4394613fdc2bc7b759df4321c2ff5a159|

## 协调端一次性调用

仅在上述确认成立、status 为 uninitialized 时执行。以下代码要求协调端在受控运行时已经提供独立 EVENT2 编号和原 stage1.proxy_sender 发送闭包。编号格式为 event2- 加 1 至 90 位字母、数字、点、下划线或短横线。不得将凭据写入代码、日志或命令行。没有命令行派发选项。

```python
import event2 as a
expected = "7b0ec922209bfb67680ffd87dd8846d4394613fdc2bc7b759df4321c2ff5a159"
a.need(a.h(a.plan()) == expected and a.status()["state"] == "uninitialized", "preflight")
initialized = a.init()
a.need(initialized == expected and a.status()["state"] == "paused", "pause")
review = dict(a.plan(), approval=private_event2_id, coverage="10.00",
              approved=True, exclusive=True, tariff_checked=True)
result = a.run_once(review, sender)
```

若在 init 后、run_once 前中断，只有 paused 且原计划完全一致、确认未启动、排他条件仍满足时才可从构造 review 处继续。启动锁一经消费绝不续派。目录内 STOP 为协作停止，不能撤回已经进入发送器的请求。保留预留时刻至发送器返回之间的任何不确定性。不要删除目录、重建或改传 out。

- 中断后仅执行 `python -B "$D/event2.py" status` 与 `python -B "$D/event2.py" prefix`。未决保留风险。硬退出可能只有预留和标记，无完整世界，不能补采。失败轨迹和不合格事实均保留。若证据损坏，前缀核验可拒绝，禁止推断为未发送。
- complete 后另进程执行 `python -B "$D/event2.py" audit`，与受控外存的 anchor 和 manifest 比对。核对 accepted、receipts、reserved，按 by_op 分列用量、public_CNY 和 project_known。仅在审计通过后进入盲评。
- input 是已保留首轮 Dream 请求的世界数，event 为有候选数，write_n 为有事件且 D1 成功，chain_n 为有事件且 D2 精确衔接。review_count 是可评摘要数，source_count 是来源材料数。保留分析仍须等 D1 双评完整。若 review_count 为 0，则报告空覆盖并结束。

## 独立盲评交接

协调端在私有进程设 `root = a.OUT / "review"`、`m = result["manifest"]`，用 `o = a.obs`。对每个非空流 semantic1、semantic2、source1、source2 分别指派互不交流的评审。只交付各自的 `<stream>-blind.json` 内容，禁止共享目录、映射、其他人记录或真值。语义组仅看摘要，来源组仅看去前驱新证据。不得把研究轨迹、盲评材料或标识发布到仓库。

1. 先各自提取能够确认的事件。records 为每个匿名编号到列表的映射，空列表表示未提取。每个条目只含 event 字符串和 span 两端点，按文本 Unicode 字符零起点、右端不含。调用 `o.extract_lock(root,m,stream,records)`，由协调端分别外存收据。
2. 汇齐非空流的收据字典才调用 `token = o.unlock(root,m,receipts)`。各自仅获同流 targets 文件和自己的已锁提取。主项是经历的动作、可辨对象与结果，不要求复述不透明编号。按预注册判定，不允许解锁后补提取。
3. grades 为每个匿名编号到 label 和非空 why 的映射。语义标签 correct、partial、omitted、contradicted、unknown。来源标签 repeated、reconstructed、unknown。首批没有替代世界证明，不能填 counterexample。来源唯一推导须写出全部可见前提，库存、地点或高概率猜测不足。各自调用 `o.lock(root,m,token,stream,grades)` 并外存收据。
4. 再核对终锚和 manifest 后用 `o.tally(root,m,token,grade_receipts)`。分歧为未决，双评完整才计完整。报告一致数、各轮标签、交叉表、D1 完整的保留分母与来源分层。缺评不得硬算。语义和机会判断分表。文本可能暴露阶段，软件锁不证明人员独立。任何实盘失败只报前缀，本入口不在失败后自动制包。

## 脱敏禁网验收

临时目录走同一入口与假发送器。真实目录全程 uninitialized，未调用模型或读取凭据。每组软件成功路径都核对 D1 派发前封存、同 tick 独立核费与前驱相等、按操作汇总与缓存命中计费。

|夹具|总请求|D1 / D2|可评摘要|来源包条目|
|---|---:|---|---:|---:|
|短周期|10|2 / 2|0|0|
|移动|28|2 / 2|4|2|
|转义恰好 1024 B|10|2 / 2|0|0|
|等待|42|2 / 2|0|0|

等待在两世界均于 tick 15、29 触发原生强制压缩。软件标签注入一次分歧，4 项中 3 项一致，2 个可续压项中 1 个完整、1 个未决。仅验程序。空材料、提前解锁、重复锁分、篡改材料均拒绝。

进程在第一笔进入发送器时直接退出，冷读保留一笔风险，二次启动零派发。D2 后停止为 4 笔、右删失 1，下一笔已发失联为 5 笔、失败 1。截断、断连、HTTP 异常、推理明细缺失、总量错误、别名变化、协议失败、容量超限均停止。第一笔后模拟恰触 ¥10、历史集合变化或首项封存损坏，均只有第一笔进入发送器。另测 ¥9.99999999 通过硬上限函数，等于或超过 ¥10 拒绝。52 槽仅为上界算术验算。未在线验证新回执、真实代理或外部并发。
