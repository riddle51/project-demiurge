# Genesis 异步运行队列研究报告（World Tick × Wake × Compact 解耦）

- **研究分支**：`research/genesis-async-runtime-2026-12-31`
- **基线提交**：`origin/research/genesis-creature-logos-integration-audit-2026-12-30` @ `f63fd713e8e7454d7b9c19773f81bf3fd04b5253`
- **运行环境**：Windows (`win32`), Node.js `v24.22.3`，零外部依赖，零付费模型请求，零凭据访问
- **样本与代理声明**：全部实验与反例均使用离线 mock worker 与冻结样本（`isRealModel: false`, `provenance: "mock_offline_worker"`）。本报告**不将 mock 当作真实模型行为**，不宣称自主涌现、模型准确率或 token 成本收益。
- **严格隔离边界**：未修改 `main`、已冻结三 Creature runner（位于 sibling 分支 `research/genesis-multicreature-transfer-2026-12-31`）、`genesis/experiments/creature-bootstrap-repair/`、`genesis/experiments/creature-logos-integration-audit/`、`genesis/experiments/logos-creature-boundary/` 或任何既有测试文件。全部新增代码与报告均隔离于 `genesis/experiments/async-runtime-queue/`。

---

## 一、核心结论

1. **在不另造世界/物理规则的前提下，实现了 World Tick 与 Creature 异步 Wake/Compact 的最小可验证队列**：唯一物理与结算引擎为未修改的 [sim.cjs](../creature-bootstrap-repair/sim.cjs)，唯一 LOGOS 视图/意图/回执翻译层为未修改的 [adapter.cjs](../creature-logos-integration-audit/adapter.cjs) 与 [vm.cjs](../logos-creature-boundary/vm.cjs)。
2. **零延迟等价与摘要盲区补齐（Exp 0）**：`delayTicks = 0` 时与未修改的 `adapter.runAdapted()` 逐拍精确一致（`simFingerprint = 1e39c8ce`, `completeDigestMatch = true`, `alive = 3`, `berriesHarvested = 14`, `berriesConsumed = 12`）。同时 `completeWorldDigest()`（SHA-256，包含排序后的 `heldItemTypes`、`grants`、`capacity` 与 `lastResult`）在不修改 `sim.cjs` 的前提下补齐了既有 `sim.cjs:fingerprint()` 对持有物类型碰撞的盲区。
3. **单一代理延迟/睡眠/Compact 不再阻塞世界时钟或其他代理（Exp 1–3）**：
   - 在确定性延迟矩阵（`delayTicks ∈ {0, 2, 4, 6}`）中，`exp4_repair` 与 `central_contention` 两个三 Creature 场景的全部 8 组运行均满足运行时与物理不变量；延迟 `k` 拍期间世界严格推进 `k` 拍、另两个 Creature 执行 `2k` 次动作（`4/8/12`）。
   - 在真实 wall-clock 异步并发实验（`tickIntervalMs = 20`, Creature A `Promise` 延迟 `95 ms`, B/C `0 ms`, 共 10 拍）中，A 的回执耗时 `95 ms` 才到达（第 4 拍应用），等待期间世界推进 `4` 拍，B 与 C 各自完成 `4` 次动作（合计 `8` 次），A 收到回执后恢复执行 `6` 次动作，清理后残留定时器为 `0`。
   - 在睡眠 + Compact 隔离开关实验（`delay_1`, `delay_3`, `missing_timeout`, `malformed`）中，B 与 C 在全部 4 种 Compact 时序/失败模式下的最终状态 SHA-256 摘要完全唯一（`f0cea63e15a92e904d3ca8671b68ec00b75daad972c96df7f5b52216206ebadd`）；外部刺激在 Compact 未决期间唤醒 A 时仅发起 `1` 次 Compact 调用且回执正常应用（`memoryVersion = 1`, `aCompactStatus = "ok"`），无重复调用、无伪造能量恢复。
4. **结算时刻强制复核与 5 类最小可执行反例全部通过（Exp 4–5）**：中途撤权、果丛被抢空、地面物品被抢走与延迟回执落入同拍争用均在 `sim.cjs` 结算时复核；`CE-1 stale`、`CE-2 late`、`CE-3 failed_missing`、`CE-4 duplicate`、`CE-5 stop_resume`（含真实双 OS 进程 CLI 暂停/恢复逐位一致与崩溃恢复代际推进）全部 `ok: true`。

---

## 二、架构边界与模块职责

```text
External hooks (sleep / wake / grant revoke / Compact trigger)
        │
        ▼
queue.cjs (4-phase non-blocking runtime tick)
  Phase 1: Drain receipts ready at current tick (ordered receipt admission gate)
  Phase 2: Sweep timed-out in_flight jobs (deadlineTick expiry)
  Phase 3: Apply external hooks, dispatch async Wake/Compact in (z, x) spatial order,
           drain any delayTicks=0 synchronous mock receipts (never awaits Promises)
  Phase 4: Run ready local LOGOS VMs / queued intents -> repairSim.stepTick() ONCE
           -> deliver normalized receipts -> sync deaths -> verify invariants -> log tick
        │
        ├── checkpoint.cjs: SHA-256 completeWorldDigest/completeRuntimeDigest,
        │                   lossless Map/Set & VM serialization, atomic file I/O
        ├── frozen_samples.cjs: offline 3-Creature fixtures & mock workers (isRealModel: false)
        ├── experiments.cjs: Exp 0–5 automated verification harness
        └── cli.cjs: runnable CLI (demo / run / experiments / verify)
```

- **不实现 Dream 新机制**；**不正式决定零精力/饥饿/睡眠恢复/刺激阈值法则**。睡眠或等待异步回执期间，身体仅向 `sim.cjs` 提交 `{ op: "wait" }`。
- **不将观察视图与权限绑定**：异步派发仅传入 `adapter.projectView()` 生成的深冻结局部观察，不泄露世界内部 ID 或授权表；`wake_intent` 回执落地时仍须在 `sim.cjs` 中复核实时权限、能量、距离、存量与争用。
- **回执准入闸门严格顺序（`processReceipt`）**：`receiptId` 去重 → 任务存在与 `actorId` 匹配 → 终态检查（`applied/expired/cancelled_dead/aborted_process_stop/superseded`） → `runGeneration` 检查 → 存活检查 → `epoch` 检查 → `deadlineTick` 迟到检查 → 可选快照滞后/位移失效检查 → 负载校验（语法编译 / intent 形状 / Compact 摘要非空且不超长）。

---

## 三、高杠杆试验结果（来自 [results.json](results.json)）

### Exp 0：零延迟等价性与摘要盲区

| 指标 | 结果 |
| --- | --- |
| `adapter.runAdapted()` 指纹 | `1e39c8ce` |
| `async-runtime-queue` (`delayTicks=0`) 指纹 | `1e39c8ce` |
| 完整世界 SHA-256 摘要一致 | `true` |
| `sim.cjs:fingerprint()` 持有物类型碰撞复现 | `true` |
| `completeWorldDigest()` 区分持有物类型 | `true` |

### Exp 1：三 Creature 延迟 Wake 矩阵

| 场景 | 延迟对象 | `delayTicks` | 总拍数 | 等待期间推进拍数 | 等待期间另两体动作数 | 存活 | 采摘 / 食用 | `simFingerprint` | 不变量 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- | --- | --- |
| `exp4_repair` | A | 0 | 20 | 0 | 0 | 3 | 14 / 12 | `1e39c8ce` | `true` |
| `exp4_repair` | A | 2 | 20 | 2 | 4 | 3 | 14 / 12 | `f037932a` | `true` |
| `exp4_repair` | A | 4 | 20 | 4 | 8 | 3 | 14 / 12 | `2c3d9881` | `true` |
| `exp4_repair` | A | 6 | 20 | 6 | 12 | 3 | 14 / 12 | `2c3d9881` | `true` |
| `central_contention` | N | 0 | 13 | 0 | 0 | 3 | 4 / 4 | `88a39985` | `true` |
| `central_contention` | N | 2 | 13 | 2 | 4 | 3 | 4 / 4 | `a3b24965` | `true` |
| `central_contention` | N | 4 | 13 | 4 | 8 | 3 | 4 / 4 | `e80c71f0` | `true` |
| `central_contention` | N | 6 | 13 | 6 | 12 | 3 | 4 / 4 | `7c0ddff1` | `true` |

### Exp 2：真实 Wall-Clock 异步并发

- 冻结条件：`exp4_repair`, `tickIntervalMs = 20`, A `Promise` 延迟 `95 ms`, B/C `0 ms`, 共 `10` 拍。
- 实测：A 在第 `0` 拍派发、回执耗时 `95 ms`、于第 `4` 拍应用；等待期间世界推进 `4` 拍，B 动作 `4` 次、C 动作 `4` 次（合计 `8` 次），A 恢复后动作 `6` 次，`pendingTimersAfterDispose = 0`，不变量 `true`。

### Exp 3：睡眠与 Compact 在途隔离

| 变体 | A 终态 `mode` | `compactStatus` | `memoryVersion` | Compact 派发数 | B/C 联合摘要前缀 |
| --- | --- | --- | ---: | ---: | --- |
| `delay_1` | `dead` | `ok` | 1 | 1 | `f0cea63e15a9` |
| `delay_3` | `dead` | `ok` | 1 | 1 | `f0cea63e15a9` |
| `missing_timeout` | `dead` | `failed` | 0 | 1 | `f0cea63e15a9` |
| `malformed` | `dead` | `failed` | 0 | 1 | `f0cea63e15a9` |

> **诚实说明**：上述 4 组变体中 A 刻意保持睡眠且不注入任何睡眠恢复或自动唤醒阈值，因此 `sim.cjs` 原生 RC 饱腹衰减使其在 12 拍窗口内自然饿死（`dead`），恰恰证实本模块**未伪造任何睡眠恢复或免死规则**。另行运行的在途唤醒中断子检查（第 3 拍外部刺激唤醒 A，Compact 未取消且随后到达）中：A 终态 `program_running`、`compactStatus = "ok"`、`memoryVersion = 1`、`compactsDispatched = 1`，不变量 `true`。

### Exp 4：结算时刻实时复核

| 用例 | 实测结果 | 判定 |
| --- | --- | --- |
| 中途撤除 `harvest` 授权 | `reason = "unauthorized"`, `energySpent = 0` | `true` |
| 中途果丛被 B 采空 | `reason = "depleted"` | `true` |
| 中途地面浆果被 C 拾走 | `reason = "unavailable"` | `true` |
| 延迟回执到达后与 B 同拍争用 | `winners = 1`, `losers = 1`, `berriesHarvested = 1` | `true` |

### Exp 5：5 类最小可执行反例

| 反例 ID | 覆盖场景 | 关键验证结果 | 判定 |
| --- | --- | --- | --- |
| `CE-1_stale` | 过期 epoch、快照滞后超限、死亡后到达 | `staleEpochRejected = true`, `staleSnapshotLagRejected = true`, `staleDeadRejected = true`（任务转 `cancelled_dead`） | `true` |
| `CE-2_late` | 超过 `deadlineTick` 后迟到 | `initialJobStatus = "expired"`, `lateExpiredRejections = 1`, `peersAlive = true` | `true` |
| `CE-3_failed_missing` | 传输报错、语法编译失败、空 Compact 摘要、静默丢包超时 | 传输/编译失败退避恢复；空摘要保留旧记忆（`memoryVersion = 0`）；静默丢包达到重试上限后停止重试，B/C 正常存活 | `true` |
| `CE-4_duplicate` | 相同 `receiptId` 重投 & 已终态 `jobId` 换新 `receiptId` | Wake 与 Compact 均拦截 `duplicate` 与 `duplicate_job_terminal`；`memoryVersion = 1`, `wakesAccepted(B) = 1` | `true` |
| `CE-5_stop_resume` | 双 OS 进程优雅暂停/恢复 + 崩溃恢复 | 优雅暂停/恢复：`worldDigest` 与 `runtimeDigest` 双双逐位一致；崩溃恢复：`runGeneration 1 -> 2`，中止在途任务 `["job-1"]`，旧进程僵尸回执拒为 `stale_generation`，崩溃前已应用回执拒为 `duplicate`，B 的 VM 从 `166 -> 576` 步无损继续执行 | `true` |

---

## 四、重大设计决策（已采用边界 vs 暂缓待 Scarlett 正式定稿）

### 本分支已采用的可逆队列边界
1. **单拍非阻塞四阶段运行循环**：`Phase 1 收回执 → Phase 2 超时清扫 → Phase 3 外部钩子与空间序异步派发（零延迟即时排空） → Phase 4 调用 sim.cjs 单拍结算`。保证任何单一 Creature 的模型/Compact 延迟都无法阻断世界时钟推进。
2. **双层防重与防僵尸标识**：每个任务同时绑定 `(runGeneration, actorId, jobId, epoch)` 与唯一 `receiptId`；崩溃恢复后保留 `aborted_process_stop` 终态记录并递增 `runGeneration` 与 `epoch`，确保旧进程残留回执绝不污染新会话。
3. **无损 VM 检查点（不改 `vm.cjs`）**：保存源码、语言与全部栈帧/迭代状态，恢复时重编译字节码、将 `locals` 还原为可变空原型字典并还原 `SELF_SENTINEL` 引用身份；检查点写入采用临时文件 + `renameSync` 原子替换。
4. **仅作研究验证的完整摘要**：在 `checkpoint.cjs` 计算含 `heldItemTypes` / `grants` / `lastResult` 的 SHA-256 `completeWorldDigest`，不修改冻结的 `sim.cjs`。

### 暂缓、不在此分支擅自定稿的正式世界法则（需 Scarlett 决策）
1. **睡眠精力恢复、饥饿与零精力法则**：何时允许/强制进入睡眠、恢复消耗何种外部/内部燃料、零精力是否可恢复、以及睡眠期间饥饿衰减速率。
2. **刺激唤醒阈值与中断语义**：何种物理或社会事件足以唤醒睡眠体，以及唤醒时是否取消尚未返回的 Compact（本队列目前仅通过 `cancelCompact` 参数暴露选项）。
3. **Dream 机制**：何时触发、输入边界与记忆写入语义，本分支完全未实现。
4. **快照漂移策略**：异步意图在世界发生变化后应按 `maxTickLag` / `invalidateOnSelfMoved` 提前拒收并重感，还是直接交由 `sim.cjs` 在结算时刻裁决（默认关闭强制滞后拒绝，两种模式均已验证）。
5. **Compact 失败/超时后的正式策略**：保持旧记忆并进入失败状态后，是等待下一次睡眠、允许有上限重试、还是通知主体感知（当前为不覆写旧记忆、标记 `failed`、不无限重调）。
6. **正式 Tick 节奏与 Wall-Clock 绑定**：真实模型服务延迟远高于本地 mock，正式运行需决定固定实时节拍、弹性事件驱动步进，还是有上限的同步等待窗口。

---

## 五、真实可运行入口与复现命令

从仓库根目录运行（Node.js 22+，零外部依赖，零网络 API）：

```sh
# 查看帮助
node genesis/experiments/async-runtime-queue/cli.cjs --help

# 运行 12 拍三 Creature 演示（A 延迟 Wake + C 进入睡眠触发 Compact）
node genesis/experiments/async-runtime-queue/cli.cjs demo

# 真实 wall-clock 异步运行（20ms/拍，A 延迟 95ms）
node genesis/experiments/async-runtime-queue/cli.cjs run --scenario exp4 --ticks 10 --delay-a 95 --wall-clock-ms 20

# 两进程暂停/恢复演示（可使用系统临时目录）
node genesis/experiments/async-runtime-queue/cli.cjs run --scenario exp4 --ticks 10 --delay-a 3 --stop-at-tick 4 --checkpoint /tmp/demiurge-rt.json
node genesis/experiments/async-runtime-queue/cli.cjs run --scenario exp4 --ticks 6 --delay-a 3 --resume-from /tmp/demiurge-rt.json --recovery preserve

# 生成并校验证据
node genesis/experiments/async-runtime-queue/cli.cjs experiments --out genesis/experiments/async-runtime-queue/results.json
node genesis/experiments/async-runtime-queue/cli.cjs verify

# 运行本模块测试与全部基线回归
node --test genesis/experiments/async-runtime-queue/test_async_runtime.cjs
node --test genesis/experiments/creature-logos-integration-audit/test_integration_audit.cjs genesis/experiments/creature-bootstrap-repair/test_repair.cjs genesis/experiments/logos-creature-boundary/test_boundary.cjs genesis/tests/compact-rest.test.cjs genesis/tests/sleep-gate.test.cjs
```

---

## 六、证据限制与来源声明（Provenance，按 `AGENTS.md`）

### 证据限制
- 零真实 LLM 推理调用；`FORAGER_PY` / `CENTRAL_CONTENDER_PY` 为手写确定性冻结程序，`createScriptedMockWorker` 与 `createWallClockMockWorker` 为离线 mock。
- 仅验证了 Node.js `v24.22.3` / `win32` 下的 3 个小规模地图场景（`exp4_repair`, `central_contention`, `permission_contention` + `starvation_race`），未测试大规模并发（数十/数百 Creature）、真实网络抖动、磁盘满/断电半写、或多进程共享数据库锁。
- `results.json` 中 `exp2_wall_clock_async.aWorkerElapsedMs` 依赖操作系统定时器粒度，不同机器上可能存在数毫秒波动，验证断言使用稳健下界。
- 未运行 Playwright 浏览器 UI 测试或 sibling 分支的已关闭三 Creature runner。

### Provenance
- **Adapted from** 项目内 [sim.cjs](../creature-bootstrap-repair/sim.cjs)（`480c969528af5bb0675ff53ecc731bef16c8a74a`）、[adapter.cjs](../creature-logos-integration-audit/adapter.cjs)（`f63fd713e8e7454d7b9c19773f81bf3fd04b5253`）与 [vm.cjs / parse_py.cjs / parse_js.cjs / runner.cjs](../logos-creature-boundary/)（`040f092bd30b212e86d1be48236653fbd0a71558`）。
- **Compared against** [compact-rest.test.cjs](../../tests/compact-rest.test.cjs)（epoch 门控的 Compact/Rest 非阻塞契约）与 `sim.cjs:fingerprint()`（持有物类型盲区）。
- **Inspired by** `REFERENCES.md` 中的 `SWARM_STEP`（fuel 有界协作步进挂起）与 `PZ_PARALLEL`（共享快照并行结算边界）。
- **Original work**：`checkpoint.cjs`、`queue.cjs`、`frozen_samples.cjs`、`experiments.cjs`、`cli.cjs`、`test_async_runtime.cjs`、`results.json` 与本报告均为项目原创隔离研究设计，未复制第三方代码，未将研究引用写入任何 mock 提示文本。
