# Genesis Creature 离线睡眠桥接研究

基线 `83da2f2d575f65860ade324be10d2f9d1592ef08`，Windows PowerShell、Node v24.22.3、内置 SQLite、单所有者、本地固定模拟服务。在 `genesis` 下执行下列命令。第一条只跑新场景。

```powershell
node --test tests/sleep-bridge.test.cjs
node --test tests/sleep-bridge.test.cjs tests/compact-rest.test.cjs tests/sleep-gate.test.cjs tests/hunger-rc.test.cjs tests/intake.test.cjs tests/hunger-projection.test.cjs tests/creature-manufacture.test.cjs tests/manual-control.test.cjs tests/manual-ledger.test.cjs tests/durable-history.test.cjs tests/native-run.test.cjs tests/persistent-runtime.test.cjs tests/unified-runtime.test.cjs tests/cell-capacity.test.cjs
```

## 基线可达性

- `creature-dispatcher.cjs` 的 reserve、deliver、tick 已能分开处理 Wake、编译与物理任务。tick 仍需宿主调用。同步 responder 自身若阻塞同一个 JS 线程，原入口不会自动产生后台时钟。原有 bush 边沿只替换 sent Wake。
- `creature-logos.cjs` 的 stepRuntime 对空任务保留 idle，支持自然语言前端的函数体返回。原生只有 run 工具。基线返回字符串 sleep 只会结束 VM。新测试对未打开研究的 manual.v2 重现这一点。
- `creature-world.cjs` 已按 Tick 衰减 S、进食即时增加 E 和 S、按 C 裁剪、处理死亡，hungerProjection 只在饥饿时发 hungry。基线没有深睡收入项。旧 compact-rest、sleep-gate、hunger-rc、intake 测试各自定义了局部模拟，无法连通原生回合、接管、恢复和世界回放。

## 本次明确选择

只在新库启用 `config.sleepStudy`，同时要求 manufacturing、hungerProjection、manualControl 和 ledger。研究 dispatcher 格式为 `genesis.creature.sleep-study.v1`，内层世界另有 .world 标记。旧库无迁移。三体夹具在 tests/sleep-bridge.test.cjs 的 open、begin 中定义。A 的原生 Python 函数体 `return "sleep"` 是本研究自愿请求约定，仅由新结算的原生 turn 触发。人类 run 继续遵循原接管协议，不会自动发起 Compact。

1. A 在 Tick 1 结算后浅睡。请求绑定本次 Wake 完整 key 和该体截至返回的全部已闭合 native 消息的规范 UTF-8 字节数及摘要。dispatchMockCompact 在独立 SQLite 事务生成固定协议结果，重复读取返回原结果。宿主延迟把结果交给 tick 的 sleepInput.replies 即可重现等待。无回执保持 pending。failed、unknown 隔离，无自动重试。跨库、旧轮、篡改和重复递交不产生额外结算。
2. B 从 x=5 连续走到 2，C 由人工向东移动。A 在第 3 Tick 收到 ok 时 E 仍为 60，此后 70、80，第 5 Tick 正常醒来。只对已过去的深睡区间计入 restored，饱腹照常下降，死亡优先。恢复限制在当前 C 与入睡时 C × ratio 之内，避免 C 缩水造成虚假达标。食物账目独立。目标过高可能一直不可达。
3. 每个结算边界按同一个严格大于阈值判断本地听觉样本和 hungry 布尔映射，饥饿同强时优先记录，强刺激优先于正常醒来。身体醒来后，待处理或隔离的认知任务仍阻止新 Wake 与人工程序。接管请求可以排队，晚到 ok 只解除等待。弱输入不累积。听觉由可信宿主提供，尚无声音传播、连续时间采样或正式跨模态标度。原 bush 机制保持独立。
4. 夹具显式使用 ratio=0.8、recovery=10、threshold=1、hungerStrength=2，等阈测试改为 1。后面三个值只为分辨时序与大小关系，无生产默认值。需另定上限基准、恢复量、刺激尺度与时间、故障解锁权限、Context 预算测量和激活条件。

## 证据范围与来源

- 本项目原创桥接。Adapted from 基线 tests/compact-rest.test.cjs 的区间结算、sleep-gate.test.cjs 的严格门限和 intake.test.cjs 的独立恢复设计。沿用 manual-ledger.test.cjs 的 run 夹具结构，项目内重写，无外部代码或依赖。未采用燃料、期限、额外伤害或强制定时睡眠。
- Compared against 本地 SWM 的 demiurge/runtime.py 的 compact、research_dream.py 和 genesis/experiments/flash.py 的 sleep/Dream 分支。前者检查输入和输出预算、成功替换记忆，后者校验 JSON 编码的 1024 UTF-8 字节上限并以记忆和当前观察重建下一轮。REFERENCES.md 的 SWI_POST、DREAM_G1 仅为待核索引，历史对象 4ca4181 本地缺失，未联网复核。没有更改或调用这些实现。
- 模拟 ok 仅证明回执协议。消息字节数没有换算为模型 token 或认知损伤。没有生成 Dream、缩短下一轮原生请求、验证语义或变更预算。未调用模型、凭据或网络。
- 恢复使用现有 SQLite head、原生 ledger 和 recover。replayControl 逐 Tick 重算世界、睡眠和能量，与完整世界 checkpoint 精确比较。未重放模型、数据库随机标识生成或人工操作时间线。新格式读写会重新核对世界回放，读取还核对入睡前缀，适用于短实验。原容量限制仍在，未做长程吞吐、并发所有者、真实远端故障验证。请从 dispatcher 进入，底层世界回放输入只供可信宿主使用。

本机实测新场景 9/9 通过，以上 14 文件合计 188/188 通过，跳过 0。
