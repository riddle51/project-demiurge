# Genesis 异步运行队列研究报告（Schema v2：Astra 独立审计修复）

- **研究分支**：`research/genesis-async-runtime-2026-12-31`
- **基线提交**：`origin/research/genesis-creature-logos-integration-audit-2026-12-30` @ `f63fd713e8e7454d7b9c19773f81bf3fd04b5253`
- **前序被审计提交**：`c0177507df1eb8a5c2b5be73f40d12be1ab3f5bd`（Astra 独立审计确认异步 Tick/权限/争用核心通过，指出 2 项 P0 与 4 项 P1 问题）
- **运行环境**：Windows (`win32`), Node.js `v24.22.3`，零外部依赖，零付费模型请求，零凭据访问
- **样本与代理声明**：全部实验与反例均使用离线 mock worker 与冻结样本（`isRealModel: false`, `provenance: "mock_offline_worker"`）。本报告**不将 mock 当作真实模型行为**。
- **严格隔离边界**：未修改 `main`、`sim.cjs`、`adapter.cjs`、`vm.cjs`、`parse_py.cjs`、`parse_js.cjs`、任何已冻结三 Creature runner 或其他分支。全部修改隔离于 `genesis/experiments/async-runtime-queue/`。未实现 Dream，未定稿零精力/饥饿/睡眠恢复/刺激阈值法则。

---

## 一、Astra 审计发现与最小结构修复对照

| 级别 | 审计问题（`c0177507`） | 本次最小结构修复（Schema v2） | 可执行验证 |
| --- | --- | --- | --- |
| **P0-1** | 同一快照连续两次 `fail_inflight_and_requeue` 产生完全相同的 `job-1 / epoch 1 / generation 2`，跨运行回执导致错误采收与误拒 | 每次崩溃/停止恢复强制生成全新 `incarnationId = crypto.randomUUID()` 并递增 `runGeneration`；**尝试身份** `jobId = job-<incarnation8>-g<gen>-<seq>` 跨回滚唯一，**逻辑幂等键** `idempotencyKey = SHA256(actorId, kind, epoch, snapshotTick, snapshotWorldDigest, memoryVersion)` 跨重试稳定；准入闸门强制校验 `incarnationId`、`runGeneration` 与 `idempotencyKey`（无可选跳过） | `CE-5a`：`run1JobId = job-482c92a7-g2-4`, `run2JobId = job-ce57d288-g2-4`, `logicalIdempotencyKeyStable = true`；跨运行 `harvest east` 被拒为 `stale_incarnation`，`run2BerriesHarvested = 0` |
| **P0-2** | 新 worker 从 `rcpt-1` 重新计数，恢复后 `job-4/5/6` 全部误判 `duplicate` | 去重键作用域改为 `(incarnationId, jobId, receiptId)`（`seenReceiptKeys`）叠加 `appliedIdempotencyKeys`；内置 mock worker 也改为基于 `request.jobId` 生成 `receiptId` | `CE-5b`：新 worker 重置计数从 `rcpt-1/2/3` 开始，恢复后 6/6 任务全部被接受；重放旧 `job-1` 回执仍被拒为 `duplicate` |
| **P0-未知** | 超时/崩溃在途请求结果未知时自动重发或扣料风险 | `sweepExpiredJobs` 与默认恢复策略 `quarantine_unknown` 将未知在途任务标记为 `expired_unknown` / `unknown_outcome_stopped` 并隔离（`unresolvedWake` / `unresolvedCompact`），**默认绝不自动重发**；须经显式 `reconcileUnknownJob()` 核对后方可继续 | `CE-2`, `CE-3`（静默丢包 `dispatchedBeforeReconcile = 1`，核对后恢复）, `CE-5c`（崩溃隔离期间 0 自动重发） |
| **P1-1** | `checkpoint.cjs` 按值序列化丢失 VM 对象别名（如 `a == b` 从真变假），造成假等价 | **直接移除脆弱的通用 VM 堆序列化代码**（删除 `SELF_SENTINEL` 探测及嵌套图值拷贝）；`serializeCheckpoint()` 遇活跃 VM ** fail-closed 抛错** `UNSUPPORTED_MID_VM_CHECKPOINT`，除非显式传 `{ allowDropLiveVms: true }`（且 `preserve_inflight` 拒绝含丢弃 VM 的检查点） | `CE-6`：运行 `ALIASING_TEST_PY` 后默认保存抛出 `UNSUPPORTED_MID_VM_CHECKPOINT`；显式丢弃标记 `hasDroppedLiveVms = true` 且崩溃恢复清空 `vm = null` 并记录 `vm_dropped_on_stop` |
| **P1-2** | `completeWorldDigest` 遗漏 `halfLife`、`sliceCost`、`berryNutrition`、`conflictCounts` 等决定未来演化的配置与状态 | `completeWorldDigest` 纳入全部 `sim.cjs` 物理参数（`width/height/map/visibility/tactileSense/contact/halfLife/sliceCost/moveCost/berryNutrition/initialConflictOffset/nextWorldItemSeq`）、`conflictCounts`、`refs`、全部 `items`（含 `heldItemTypes` 与 `loc`）、`bushes.initial` 与 `ledger.initialItemsByType` | `CE-7`：`halfLife`、`sliceCost`、`berryNutrition`、`conflictCounts`、`heldItemTypes` 任一单独变化均改变摘要 |
| **P1-3** | `queue.cjs:557` 向 `worker.submit` 传入完整可变 `rt` | 仅向 `worker.submit(frozenRequest, deliver)` 传入**严格 2 个参数**：深度冻结的局部不可变请求（无 `rt`、`world`、`snapshotGrants`、`creatures`、`queue`）与私有 `deliver` 闭包（拒绝早于 `dispatchTick` 的 `readyAtTick`） | `CE-8`：`argCountStrictlyTwo = true`, `requestFrozen = true`, `payloadFrozen = true`, `leakedPrivilegedKeys = []`, 严格模式改写抛异常 |
| **P1-4** | 同步 `worker.submit()` 可能阻塞 Tick 或抛出未捕获异常拖垮全员 | 增加 `dispatchMode: "immediate" | "deferred"`（`deferred` 通过 `setImmediate` 脱栈派发）；用 `performance.now()` 监控同步提交耗时并在超过 `maxSyncSubmitMs` 时记录 `worker_sync_block_warning`；捕获同步/异步抛出并仅失败该单一任务 | `Exp 2`（`deferredZeroSyncSubmits = true`）；`CE-8`（单任务抛错隔离 + 慢提交记录 `syncBlockWarningCount = 1`） |

> **关于同步阻塞与 `setImmediate` 的边界说明**：`dispatchMode: "deferred"` 仅通过 `setImmediate` 将提交移出 `stepRuntimeTick()` 调用栈，**仍共享 Node.js 事件循环，只承诺非阻塞式 worker 提交，绝不承诺硬实时**。同步重活或不可信 worker 若需硬隔离，必须放到独立线程或进程。

---

## 二、核心结果（来自 [results.json](results.json)，Schema v2）

### Exp 0：零延迟等价性与摘要盲区
- `adapter.runAdapted()` 与本队列（`delayTicks = 0`）均得 `simFingerprint = 1e39c8ce`，`completeDigestMatch = true`，`alive = 3`，`berriesHarvested = 14`，`berriesConsumed = 12`。
- `sim.cjs:fingerprint()` 对持有物类型碰撞已复现，`completeWorldDigest()` 成功区分。

### Exp 1：三 Creature 延迟 Wake 矩阵

| 场景 | 延迟对象 | `delayTicks` | 总拍数 | 等待推进拍数 | 等待期间另两体动作数 | 存活 | 采摘 / 食用 | `simFingerprint` | 不变量 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- | --- | --- |
| `exp4_repair` | A | 0 | 20 | 0 | 0 | 3 | 14 / 12 | `1e39c8ce` | `true` |
| `exp4_repair` | A | 2 | 20 | 2 | 4 | 3 | 14 / 12 | `f037932a` | `true` |
| `exp4_repair` | A | 4 | 20 | 4 | 8 | 3 | 14 / 12 | `2c3d9881` | `true` |
| `exp4_repair` | A | 6 | 20 | 6 | 12 | 3 | 14 / 12 | `2c3d9881` | `true` |
| `central_contention` | N | 0 | 13 | 0 | 0 | 3 | 4 / 4 | `88a39985` | `true` |
| `central_contention` | N | 2 | 13 | 2 | 4 | 3 | 4 / 4 | `a3b24965` | `true` |
| `central_contention` | N | 4 | 13 | 4 | 8 | 3 | 4 / 4 | `e80c71f0` | `true` |
| `central_contention` | N | 6 | 13 | 6 | 12 | 3 | 4 / 4 | `7c0ddff1` | `true` |

### Exp 2：真实 Wall-Clock 异步并发（`dispatchMode: "deferred"`）
- 冻结条件：`exp4_repair`, `tickIntervalMs = 20`, A `Promise` 延迟 `95 ms`, B/C `0 ms`, 共 `10` 拍。
- 实测：`deferredZeroSyncSubmits = true`；A 于第 `0` 拍派发、耗时 `97 ms`、于第 `4` 拍应用；等待期间世界推进 `4` 拍，B 动作 `3` 次、C 动作 `3` 次（合计 `6` 次），A 恢复后动作 `6` 次，`pendingTimersAfterDispose = 0`，不变量 `true`。

### Exp 3：睡眠与 Compact 在途隔离
- 4 组变体（`delay_1`, `delay_3`, `missing_timeout`, `malformed`）下 B/C 联合摘要唯一（`f0cea63e15a92e904d3ca8671b68ec00b75daad972c96df7f5b52216206ebadd`）；`missing_timeout` 现准确落入 `aCompactStatus = "unresolved_unknown"`（不再误标成普通 `failed` 或自动重发），`malformed` 为 `"failed"` 且 `memoryVersion = 0`。
- 4 组保持睡眠的 A 按 `sim.cjs` 原生 RC 衰减自然饿死（未伪造睡眠恢复）；在途唤醒中断子检查中 `aModeAfter = "program_running"`, `aCompactStatus = "ok"`, `aMemoryVersion = 1`, `aCompactsDispatched = 1`。

### Exp 4：结算时刻实时复核
- 中途撤权 → `unauthorized`（`0 E` 消耗）；果丛采空 → `depleted`；地面浆果被抢 → `unavailable`；同拍争用 → `winners = 1, losers = 1, berriesHarvested = 1`。

### Exp 5：8 类最小可执行反例（`CE-1`–`CE-8`）

| 反例 ID | 核心结果 | 判定 |
| --- | --- | --- |
| `CE-1_stale` | `staleEpochRejected`, `missingIdentityRejected`, `staleSnapshotLagRejected`, `staleDeadRejected` 均为 `true` | `true` |
| `CE-2_late` | `initialJobStatus = "expired_unknown"`, `quarantinedAfterTimeout = true`, `lateExpiredRejections = 1` | `true` |
| `CE-3_failed_missing` | 传输/编译失败退避恢复；空 Compact 保留旧记忆；静默丢包 `silentDropNoAutoResend = true`，仅在显式 `reconcileUnknownJob` 后恢复 | `true` |
| `CE-4_duplicate` | Wake 与 Compact 的重复 `receiptKey` 及已终态 `jobId` 均拦截；`memoryVersion = 1`, `wakesAccepted(B) = 1` | `true` |
| `CE-5_stop_resume` | 双重崩溃恢复 `job-482c92a7-g2-4` ≠ `job-ce57d288-g2-4` 且 `logicalIdempotencyKeyStable = true`，跨运行 `harvest` 拒为 `stale_incarnation`（`run2BerriesHarvested = 0`）；重置 `rcpt-1` 的新 worker 6/6 全通过、旧重放拒为 `duplicate`；默认 `quarantine_unknown` 零自动重发；双 OS 进程静息 `wake_intent` 暂停/恢复双 SHA-256 摘要逐位一致 | `true` |
| `CE-6_mid_vm_aliasing_boundary` | 默认保存活跃 VM 抛出 `UNSUPPORTED_MID_VM_CHECKPOINT`；显式丢弃标记 `hasDroppedLiveVms = true`，`preserve_inflight` 拒载，崩溃恢复清空 VM 并记录 3 条 `vm_dropped_on_stop` | `true` |
| `CE-7_world_digest_config_sensitivity` | `halfLife`, `sliceCost`, `berryNutrition`, `conflictCounts`, `heldItemType` 五项单独变化全部改变 `completeWorldDigest` | `true` |
| `CE-8_worker_isolation_and_sync_boundary` | 仅传 2 个冻结参数、无特权键泄露、严格模式改写抛错、抛错任务隔离、`syncBlockWarningCount = 1` | `true` |

---

## 三、Astra 独立审计（`2b4bfa24`）实测对照

来源：`origin/research/genesis-async-runtime-audit-2026-12-31` @ `2b4bfa244ad7d3f1767be70697d56a713be70393`（`genesis/experiments/async-runtime-audit/reproduce.cjs`）。在临时 `git worktree` 中对未修改的 `reproduce.cjs` 做双版本对照，并在本目录 `audit_2b4bfa24_inverted` 中按审计 README 验收条件改写为反转断言（补齐身份字段并覆盖平滑 `preserve_inflight` 恢复）：

| 编号 | 未修改 `reproduce.cjs` @ `2b4bfa24`（`c0177507`） | 未修改 `reproduce.cjs` @ 修复后 `HEAD` | 改写反转验收 `audit_2b4bfa24_inverted` |
| --- | --- | --- | --- |
| **01 重复恢复** | PASS（缺陷复现：`harvest` 被接受，采收 = 1） | FAIL（`'wait' !== 'harvest'`；注：旧脚本未传 `incarnationId`，在修复版中双方均因 `missing_identity` 被拒，不能仅凭此判通过） | **PASS**：传齐身份字段后，`old` 拒为 `stale_incarnation`、`current` 被接受、结算 `op = "wait", ok = true`、`berriesHarvested = 0`；`attemptIdsDistinct = true`、`logicalIdempotencyKeyStable = true`；缺 `incarnationId` 的旧回执仍拒为 `missing_identity` |
| **02 `rcpt-1` 碰撞** | PASS（缺陷复现：`job-4/5/6` 误拒 `duplicate`） | FAIL（`'queued_intent' !== 'wait_awaiting_wake'`） | **PASS**：显式平滑 `preserve_inflight` 下，`createScriptedMockWorker` 与重置 `rcpt-1/2/3` 的 naive worker 均 `0` 误拒（6/6 接受），同任务重投仍拒为 `duplicate` |
| **03 VM 别名丢失** | PASS（缺陷复现：摘要相同但 `north` 变 `wait`） | FAIL（抛出 `UNSUPPORTED_MID_VM_CHECKPOINT`） | **PASS**：活跃 VM 保存显式 fail-closed 抛错；静息 `wake_intent` 往返动作与结算一致 |
| **04 `halfLife` 摘要** | PASS（缺陷复现：摘要相同而 2 拍后 `S` 不同） | FAIL（`e3d6f873... !== a10220aa...`） | **PASS**：`digestHalf4 = e3d6f873...` ≠ `digestHalf8 = a10220aa...`，2 拍后 `A.S` 为 `38.890873` vs `46.249303` |
| **05 Worker 越权读** | PASS（缺陷复现：可读 tick 2 的 B.`S`） | FAIL（`TypeError: Cannot read properties of undefined (reading 'world')`） | **PASS**：`argLen = 2`, `thirdArgUndefined = true`, `requestFrozen = true`, `payloadFrozen = true` |

汇总：未修改 `reproduce.cjs` 在基线 `2b4bfa24` 上 **5/5 PASS**，在修复版上 **0/5 PASS / 5/5 FAIL**；改写后的反转验收 `audit_2b4bfa24_inverted` 为 **5/5 PASS**。

---

## 四、Astra `7be10070` 复验（06–08）最小修复与实测对照

来源：`origin/research/genesis-async-runtime-audit-2026-12-31` @ `7be10070ef51d4b312198c42aba921264794b17c`（`genesis/experiments/async-runtime-audit/RECHECK-d18ab9e.md` 与 `recheck-d18ab9e.cjs`）。

最小结构修复：
1. `unresolvedWake` / `unresolvedCompact` 持久化保存 `epoch`，`rt.queue.reconciledDecisions` 持久化保存已对账 `jobId` 记录（同步写入 `checkpoint.cjs` 与 `completeRuntimeDigest`）。
2. `reconcileUnknownJob()` 改为严格 fail-closed 精确身份绑定：
   - `confirmed_absent` / `confirmed_failed` 必须显式携带 `jobId` 与 `idempotencyKey` 且与当前待决任务精确匹配（提供 `incarnationId` / `epoch` 时同样核对）；缺项返回 `missing_reconcile_identity`，错配返回 `reconcile_*_mismatch`，重复返回 `already_reconciled`。
   - `apply_reconciled` 必须携带完整 `receipt` 身份（`receiptId`、`incarnationId`、`jobId`、`idempotencyKey`、`actorId`、`epoch`）精确匹配待决任务，且同时校验 `seenReceiptKeys`（`duplicate_receipt`）、`appliedIdempotencyKeys`（`duplicate_idempotency_key`）与 `reconciledDecisions`（`already_reconciled`）；单条回执至多消费一次，错配回执不解除隔离。
3. 尝试身份（`incarnationId`、`jobId`）跨回滚唯一，逻辑请求键（`idempotencyKey`）由 `(actorId, kind, epoch, snapshotTick, snapshotWorldDigest, memoryVersion)` 确定性计算并跨重试/回滚稳定。

| 编号 | `d18ab9e`（`recheck-d18ab9e.cjs`） | `68b6baa`（`recheck-d18ab9e.cjs`） | 修复后反转验收 `recheck_7be10070`（[results.json](results.json)） |
| --- | --- | --- | --- |
| **06 重复采收** | PASS（缺陷复现：采收 `1 -> 2`） | PASS（缺陷复现：采收 `1 -> 2`） | **PASS**：首笔对账采收 = `1`；立即重投拒 `no_unresolved_job`；第二任务超时后普通入口拒收，对账入口拒 `reconcile_job_mismatch`，采收保持 `1`，第二任务保持隔离 |
| **07 旧确认释放新任务** | PASS（缺陷复现：产生第 3 次提交） | PASS（缺陷复现：产生第 3 次提交） | **PASS**：重放旧 `confirmed_absent` 拒 `reconcile_job_mismatch`，`callsCount` 保持 `2`，第二任务保持隔离 |
| **08 恢复回滚与稳定键** | PASS（缺陷复现：键不同） | FAIL（键已稳定为相同值） | **PASS**：未对账前 0 自动重发；裸 `{ outcome: "confirmed_absent" }` 双双拒 `missing_reconcile_identity`；显式携带原 `jobId`/`idempotencyKey` 后两次回滚提交 `payloadsIdentical = true`、`attemptIdsDistinct = true`、`logicalIdempotencyKeyStable = true` |

**外部执行边界收敛（针对 Astra `3b2b73c3`）**：

在 `b6475b8` 通过原 `01`–`08` 验收后，针对 `RECHECK-b6475b8.md` 指出的外部边界风险做了整体收敛（未再逐条堆补丁）：

1. **真实外部执行默认禁用（fail-closed）**：`assertOfflineWorker()` 拒绝 `worker.isRealModel === true` 与 `allowRealModel: true`（抛出 `EXTERNAL_EXECUTION_DISABLED`）；移除 `autoRetryOnUnknown` 开关，未知结果一律隔离。
2. **普通回执无条件 7 字段完整绑定**：`processReceipt` 强制要求 `receiptId`、`jobId`、`idempotencyKey`、`actorId`、`incarnationId`、`runGeneration`、`epoch` 全部齐全，并无条件核对 `idempotencyKey === job.idempotencyKey`。
3. **统一模糊失败隔离规则（`handleAmbiguousFailure`）**：同步抛错、Promise 拒绝以及未显式声明 `definiteNotSent: true` 的失败回执一律归入 `unknown_outcome_failed` 并隔离（0 自动重发）；仅在证明未发出（`definiteNotSent: true`）或已完成响应的编译/载荷错误时允许退避重试；`deferred` (`setImmediate`) 回调若发现任务已过期或主体已死亡则直接跳过 `worker.submit()`。
4. **快照外最小跨回滚守卫（`createDispatchLedger`）**：`outboundByKey` 在出站前登记并阻止同逻辑键重复出站（除非明确 `definite_not_sent`）；`decisionsByJobId` 在快照外阻止回滚后重放旧对账决定。

| 边界观察项（`3b2b73c3:recheck-b6475b8.cjs`） | 收敛前（`b6475b8`） | 收敛后（当前定稿） |
| --- | --- | --- |
| 普通回执删掉 `idempotencyKey` | `accepted = true`, `harvests = 1` | **`accepted = false` (`missing_identity`), `harvests = 0`** |
| Worker 接单后 `Promise.reject` | `mock submit ticks [ 0, 2 ]`, `distinct keys 2` | **`mock submit ticks [ 0 ]`, `distinct keys 1`**（0 自动重发，已隔离） |
| 原 `01`–`08` 回归（`recheck-b6475b8.cjs`） | 8/8 PASS | **9/9 PASS**（含边界观察用例） |
| 跨回滚共享 `dispatchLedger` | 快照内 `reconciledDecisions` 无法防回滚 | **重复对账拒 `already_reconciled_in_ledger`，重复出站拦截 `duplicate_outbound_blocked`（仅 1 次出站）** |

---

## 五、实际可支持的能力 vs 明确不支持的范围（定稿边界）

### 实际可支持（离线研究基线，已验证）
- 冻结样本与离线 mock worker 下的三 Creature 非阻塞 4 阶段 World Tick（单一代理延迟 Wake / 睡眠 / Compact 不阻塞时钟或其他代理）。
- 未修改 `repair/sim.cjs` 作为唯一物理与结算复核权威（撤权、耗尽、争用全部在结算时刻复核）。
- 完整 7 字段回执绑定、`(incarnationId, jobId, receiptId)` + `idempotencyKey` 双层防重、`unknown` 结果默认隔离、严格双参数冻结 worker 隔离、`completeWorldDigest` 全配置敏感摘要。
- 静息边界（无活跃 VM）检查点暂停/恢复（双 OS 进程 SHA-256 逐位一致）；单进程内存/传入共享 `dispatchLedger` 时的跨回滚出站/对账防重。

### 明确不支持（未实现或已禁用）
- **不支持真实外部模型 / 计费服务调用**：`EXTERNAL_EXECUTION_DISABLED` fail-closed 拦截。
- **不承诺外部 exactly-once**：单靠本地快照与相同 `idempotencyKey` 无法保证外部服务仅执行一次；未接跨进程持久化 outbox、外部可查询状态账本与服务端幂等实现。
- **不支持硬实时调度**：`dispatchMode: "deferred"`（`setImmediate`）仍共享 Node.js 事件循环，仅保证提交不在 `stepRuntimeTick()` 同步栈内执行。
- **不支持通用活跃 VM 堆无损持久化**：遇活跃 VM 默认抛出 `UNSUPPORTED_MID_VM_CHECKPOINT`。
- **不包含正式世界/生命法则决定**：睡眠精力恢复、饥饿/零精力、刺激唤醒阈值与 Dream 机制仍待 Scarlett 正式定稿。

---

## 六、待决正式设计边界（不擅自定稿）
- 通用活跃 VM 堆（含对象图别名与冻结标记）的跨进程无损持久化暂缓，待真正有跨进程断点续跑需求时再评估。
- 睡眠精力恢复、饥饿/零精力法则、刺激唤醒阈值、Dream 机制、外部持久化 outbox/对账协议，以及真实模型服务的硬进程隔离与实时 Tick 节奏，仍待 Scarlett 正式定稿。

---

## 七、复现命令

```sh
node genesis/experiments/async-runtime-queue/cli.cjs --help
node genesis/experiments/async-runtime-queue/cli.cjs demo
node genesis/experiments/async-runtime-queue/cli.cjs run --scenario permission --wake-kind wake_intent --ticks 8 --delay-a 2 --dispatch-mode deferred
node genesis/experiments/async-runtime-queue/cli.cjs experiments --out genesis/experiments/async-runtime-queue/results.json
node genesis/experiments/async-runtime-queue/cli.cjs verify
node --test genesis/experiments/async-runtime-queue/test_async_runtime.cjs
node --test genesis/experiments/creature-logos-integration-audit/test_integration_audit.cjs genesis/experiments/creature-bootstrap-repair/test_repair.cjs genesis/experiments/logos-creature-boundary/test_boundary.cjs genesis/tests/compact-rest.test.cjs genesis/tests/sleep-gate.test.cjs
```

### 证据限制与 Provenance（按 `AGENTS.md`）
- **限制**：仅覆盖 Node.js `v24.22.3` / `win32` 下的离线 mock 与冻结小地图场景；`aWorkerElapsedMs` 依赖 OS 定时器粒度；未测真实 LLM API、真实跨进程 DB 锁或恶意同步死循环抢占。
- **Adapted from** 项目内 [sim.cjs](../creature-bootstrap-repair/sim.cjs)（`480c9695`）、[adapter.cjs](../creature-logos-integration-audit/adapter.cjs)（`f63fd713`）、[vm.cjs / parse_py.cjs / parse_js.cjs / runner.cjs](../logos-creature-boundary/)（`040f092b`）。
- **Compared against** [compact-rest.test.cjs](../../tests/compact-rest.test.cjs)、`sim.cjs:fingerprint()` 以及 Astra 独立审计 `research/genesis-async-runtime-audit-2026-12-31` @ `2b4bfa244ad7d3f1767be70697d56a713be70393`（`reproduce.cjs`）、`7be10070ef51d4b312198c42aba921264794b17c`（`RECHECK-d18ab9e.md`、`recheck-d18ab9e.cjs`）与 `3b2b73c3ae71108b7e4253d693cd7ec2119a68e9`（`RECHECK-b6475b8.md`、`recheck-b6475b8.cjs`）。
- **Inspired by** `REFERENCES.md` 中的 `SWARM_STEP` 与 `PZ_PARALLEL`。
- **Original work**：本目录全部模块、实验与反例均为原创隔离研究设计，无第三方代码复制，无研究引用混入 mock 提示。
