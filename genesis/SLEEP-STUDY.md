# Genesis Creature 离线睡眠桥接研究 v2

仅限短程离线研究。基线 83da2f2d575f65860ade324be10d2f9d1592ef08，首次归档 ec40b638ea129921ffa3117142c73f21df68d180。本轮在 Windows、Node v24.22.3、内置 SQLite、单所有者环境从 genesis 目录执行 `node --test tests/sleep-bridge.test.cjs`，15/15 通过。首版的 188 项结果仅适用于首版。本轮未重跑大套件。

## 入口与复现

在新库启用 config.sleepStudy、manufacturing、hungerProjection、manualControl 和 ledger，给允许睡眠的身体显式配置 grants.sleep=true。见测试 open、begin。研究 dispatcher 格式为 genesis.creature.sleep-study.v2，内层世界另有 .world 标记。既有正式格式不迁移。首版研究快照只能用 ec40b63 读取。

真实入口沿用 dispatchNativeWake 或 submitHumanRun → LOGOS VM → Kernel invoke → tick 结算。Python 函数体可写 `return self.sense().self.rest.sleep()`。成功即关闭该次程序，返回 sleep 回执。与 wait 一样不要求尚有剩余体力。Kernel 在干预后复核授权和零参数。人工与 Soul 使用同一物理权限。人工不会新增原生消息，只有可信宿主能另行调用本地 dispatchMockCompact。若人工发起时没有原生历史，模拟输入为明确的空数组，未授权真实压缩。

A 第 1 Tick 进入浅睡。B 从 x=5 连续走到 2，C 受人工控制向东移动。A 第 3 Tick 收到 ok 时 E 仍为 60，之后 70、80，第 5 Tick 正常醒来。恢复只计算已完整经过的深睡区间，以入睡时 C × ratio 为目标并受当前 C 限制。饱腹按原规则下降，进食即时生效，死亡优先。体力恢复单独入账。若 C 缩水，目标可能不可达。

## 对首版审查的修复与反例

以下名称可用 node --test --test-name-pattern 过滤。首版缺陷来自独立审查，当前测试在 v2 上复核。

- P1 ordinary computed labels。首版移动后返回 "sl" + "eep" 或从列表取出 sleep 会误休眠。现普通返回值仅为数据，休眠必须有成功结算的句柄调用。
- P2 explicit grant。原先人工同程序无法休眠。现在两者成功、同拍撤权拒绝和成功后不执行尾部移动都有断言。人工接管仍依赖有效 token、Tick 和等待状态。身体受刺激醒来后，尚未完成的认知任务仍阻止新程序。
- P3 sent gap。首版没有发送前记录。现在每次按 Wake 唯一键保存 sent 和发送时刻，再执行本地模拟并独立记录 ready。正常回执由宿主在 sleepInput.replies 递交。已知 ready 可取回，未发仍 pending，sent 中断后 recover 记为未知并在下一拍隔离，禁止重发。失败、未知、死亡保留状态记录，不引入解锁政策。测试用 afterReserve 抛错模拟事务间断点，未模拟真实外部服务或操作系统断电。
- P4 local senses。B 摘果时，睡眠中的 A 不积累普通 bush 边沿，等阈听觉不留样本。强听觉使 A 的后续本地视图 self.lastWake 显示时间与原因，不显示来源、强度或全局信息。该字段表示最近一次醒来，持续至下次入睡。饥饿与听觉采用同一严格大于比较，饥饿优先记录，强刺激先于正常醒来。原 sent Wake 替换通道仍独立。
- P5 capacity。首版先检查 4 MiB 再加睡眠，可能整拍回滚。现在仅预览已终止的原生睡眠回执，先结算睡眠再检查整体大小。测试用 4189100 字符构造 B 的 VM，独立重算加入睡眠前的剩余空间小于 700 字节。合并后只使 B 发生 runtime_checkpoint_capacity，A 照常睡眠，两个原生回合各关闭一次。若历史或固定状态本身耗尽容量，原有硬上限仍会拒绝提交。
- P6 replay。畸形票据、非法 outcome、睡眠中行动和重新封装的不一致睡眠快照均被拒绝。完整世界 checkpoint 通过逐 Tick 重算比较。宿主 journal 仍是可信输入，独立世界回放无法证明外部服务真实性。原生前缀和回执记录另由 dispatcher 校验。

## 范围和来源

- 本项目原创桥接。Adapted from 基线 tests/compact-rest.test.cjs 的区间结算、sleep-gate.test.cjs 的严格门限、intake.test.cjs 的独立恢复和现有 dispatcher 的先保留再发送设计。沿用 manual-ledger.test.cjs 的夹具结构，项目内重写，无外部代码或依赖。基线 LOGOS 有空闲意图、原生 run 和句柄调用，Kernel 有 S 衰减、即时营养、饥饿投影和死亡。旧局部试验未连通这条路径。
- Compared against 本地 SWM 的 demiurge/runtime.py、research_dream.py 和 genesis/experiments/flash.py。前者检查预算并在成功时替换记忆，后者检查 JSON 编码的 1024 UTF-8 字节上限并重建下一轮。REFERENCES.md 的 SWI_POST、DREAM_G1 仅为待核索引，历史对象 4ca4181 本地缺失。未联网或调用模型、凭据。
- 固定协议回执绑定该体已闭合原生消息前缀的规范字节数和摘要。没有替换 Context、压缩下一轮请求、证明语义、改动 Dream 预算或增加认知伤害。夹具的 ratio=0.8、recovery=10、threshold=1、hungerStrength=2 仅用于分辨时序。正式刺激标度、采样时间、RC、恢复速率、Context 测量和故障授权仍待决。
- Tick 仍由宿主调用，同步阻塞的 responder 不会自动获得独立时钟。每次加载重放、模拟记录和历史增长均有开销。未验证长程吞吐、并发所有者或真实声音传播。仅限 dispatcher 入口的短程研究，不建议直接部署为通用调度。
