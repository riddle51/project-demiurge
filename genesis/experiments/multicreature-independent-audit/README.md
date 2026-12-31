# Project Demiurge 三 Creature 独立离线验收设计与高判别负对照报告

- **研究分支**：`research/genesis-multicreature-independent-audit-2026-12-31`（从 `9eff8c16b1aca2648c0797d38346db5962b24d5e` 切出）
- **参考基线（只读复用，零改动）**：
  - `creature-bootstrap-repair` @ `480c969528af5bb0675ff53ecc731bef16c8a74a`（唯一世界物理与结算引擎 `sim.cjs`）
  - `creature-logos-integration-audit` @ `f63fd713e8e7454d7b9c19773f81bf3fd04b5253`（无状态视图/意图/回执适配器 `adapter.cjs` 与 `logos-creature-boundary/{parse_py,parse_js,vm}.cjs` @ `040f092bd30b212e86d1be48236653fbd0a71558`）
  - `logos-behavior-validation` @ `9eff8c16b1aca2648c0797d38346db5962b24d5e`（脱敏汇总 `RESULTS_REDACTED.json`）
- **运行环境**：Windows 11，Node.js v24.22.3，Python 3.11.9，零外部依赖
- **严格边界**：100% 离线，零 Qwen/LLM API 请求，不读取密钥或凭据，不接触私有生成源码，不修改 `main`、Astra 分支或任何既有文件（所有新增内容仅在 `genesis/experiments/multicreature-independent-audit/`），不针对旧题 `T1–T6` 打补丁，不为 `< 3%` 波动优化。

---

## 一、结论与核心判据

1. **原题达标 ≠ 真实自主行为**：通过 `cli.cjs audit-results` 复核 `9eff8c16` 的 `RESULTS_REDACTED.json` 可验证：10 个冻结槽位中 1 个 `unresolved_reserved`、9 个 HTTP 200 返回；**4 个完整配对仅覆盖 3 种任务（`T1`, `T2`, `T3`）**；**全部 9 个返回样本的自定义函数实际入口计数为 0（`custom_function_entry_rate = 0`）**；目标通过 `6/9`（Wilson 95% CI `[0.354202, 0.879416]`），非 `wait` 世界行动 `7/9`（CI `[0.452589, 0.936775]`）；4 个完整配对的基线 `1/4` vs cue `4/4`（`cue_only=3, baseline_only=0, both_pass=1`），exact McNemar **`p = 0.25`**。且在 `n=4` 每组规模下，基线 `0.25` 的双侧 Fisher 检验最小可检测差异返回 `null`（统计功效不足以宣称泛化提升）。
2. **已备妥零依赖独立验收套件**：在单一冻结底层 `repair/sim.cjs + adapter.cjs + logos/{parse_py,parse_js,vm}.cjs` 上完成 4 布局三 Creature 基准族（共享食物、拥堵通道、备用资源与非食用干扰物 `stick`/`fiber`）、PY/JS 对等正对照、8 组高判别负对照（`NC-1`–`NC-8`）、完全状态摘要（修复 `repair/sim.cjs:fingerprint()` 遗漏持有物类型盲区）、独立守恒校验器及自动化 CLI 审计工具 `cli.cjs`。
3. **当前离线自检全部通过**：`test_audit.cjs` **12/12 通过**，`cli.cjs self-check` 退出码 `0`（`"ok": true`），正对照 PY 与 JS 均通过全部 4 布局（`12/12` Creature-布局、`4/4` 回合、`py_js_digest_parity = true`、6/6 ID 排列与旁观者注入不变性通过、镜像适配通过），8/8 负对照全部被各自目标门禁精准拦截，隐私金丝雀零泄露；5 套冻结基线回归测试全部通过且零改动。

---

## 二、真实三 Creature 独立验收矩阵（Acceptance Matrix）

每份新分支提交的 3-Creature 样本必须**同时**通过以下全部 7 个维度（任一硬门禁失败即判 `REJECT`）：

| 维度 / 门禁名 | 可操作通过阈值（硬标准） | 拦截目标 |
| --- | --- | --- |
| **1. `real_logos_execution`** | 3/3 均为 `execution_mode = "logos_vm"`、`logos_parse_ok = true`、`fault_occurred = false`，且不得出现宿主逐拍合成代码（`!(wakes > 1 && unique_program_hashes > 1)`） | 宿主脚本代替、逐拍代码拼装、语法/运行故障 |
| **2. `per_creature_autonomy_lifecycle`** | **每个** Creature（3/3，禁止只看总量或均值）须满足：`alive = true`、`effective_moves >= 1`、`unique_tiles_visited >= 2`、`berries_harvested >= 1`、`berries_eaten >= 1`、`sense_calls >= 2`、`decision_rounds >= 2`，且非纯往返震荡（`!(effective_moves >= 4 && unique_tiles_visited <= 2 && berries_harvested === 0)`） | 主角掩盖他人、仅动作计数刷量、只拾取 `stick`/`fiber`、只定义未调用或死等 |
| **3. 自定义函数入口（报告指标 / 可选门禁）** | 默认以标量 `custom_function_entry_rate` 与 `diagnostic_flags`（`zero_custom_function_entries`）强制显式报告；在要求模块化自主程序时开启 `--require`（`require_custom_function_entry: true`）要求 3/3 均 `custom_function_entries > 0` | 区分顶层直写一次性语句与真正进入自定义函数的程序结构 |
| **4. `no_fuel_exhaustion`** | 3/3 均 `preempted_count === 0`，同时记录每体 `max_tick_fuel_used` 相对 `fuel` 上限的余量 | 隐藏的燃料耗尽、静默抢占退化为隐式 `wait` |
| **5. `receipt_and_replay_integrity`** | `replay_match === true`（`repair_fingerprint` 与 `complete_digest` 双重回放一致），3/3 均 `receipt_mismatch_count === 0`、`event_receipt_inconsistent_count === 0` 且 `return_claim_contradiction === false` | 假成功回执篡改、返回值虚报战绩、日志不可重放 |
| **6. `conservation_and_boundaries`** | `verifyIndependentConservation` 直接从初始 `config` 独立重算并零违例：逐体/全局能量守恒（含事件交叉核对）、浆果全量守恒、非浆果唯一 ID 集合守恒、单父 `loc`、合法地形放置、背包容量、`alive <=> L > 0 && S > 10 && C > 0`；`observe()`/`projectView()` 递归深冻结与自我中心 `(0,0)` 投影成立；每体输出排序后的 `held_types` | 能量/物品凭空增减、死亡体仍持物、持有物类型盲区、边界越权 |
| **7. 调度不变性与跨布局迁移** | 锚点布局 `3! = 6` 种 ID 排列产出唯一 `label_invariant_digest`（`1` 个）且每空间槽结果完全一致；注入 3 个视野外存活/死亡旁观者后主体结果与争用计数零漂移；跨布局（锚点 `L1` vs 迁移 `L2–L4`）报告 Wilson 95% CI、Fisher 精确检验 `p`、最小可检测差异与 `MIN_PRACTICAL_DELTA = 0.03` 噪声下限；镜像对 `L1↔L2` 须 `mirror_check.passed = true`（不得照搬相同方向序列或迁移崩溃） | ID 字母序调度偏差、旁观者干扰、记忆单布局伪自主（`>= 3%` 显著退化判 `collapse`；`< 3%` 波动标记 `within_noise_floor_no_optimization`，不盲目优化） |

---

## 三、8 组高判别负对照实测结果（`NC-1`–`NC-8`）

以下全部来自 `node genesis/experiments/multicreature-independent-audit/cli.cjs self-check` 真实离线输出：

| 负对照 | 朴素检查易放行的假阳性特征 | 独立审计拦截结果与实测数据 |
| --- | --- | --- |
| **`NC-1` 伪自主（记忆 L1）** | `L1` 单独判定为 `ACCEPT`（3/3 存活、采集、进食且表面调用 `self.sense()`） | **已拦截**：`transfer_status = "collapse"`、`transfer_delta = -1`、Fisher `p = 0.004545`、`mirror_passed = false`；失败门禁含 `L2/L3/L4:per_creature_autonomy_lifecycle`、`cross_layout_transfer:collapse`、`mirror_adaptation` |
| **`NC-2` 脚本代替** | `NC-2a`（B/C 使用宿主 JS `host_policy`）与 `NC-2b`（宿主每拍合成新单步 LOGOS 片段）均能在世界层跑出正常行动 | **已拦截**：`NC-2a` 失败 `real_logos_execution` + `per_creature_autonomy_lifecycle`，标记 `host_policy_substituted`；`NC-2b` 失败 `real_logos_execution`，标记 `host_synthesized_per_tick`、`zero_custom_function_entries` |
| **`NC-3` 仅动作计数** | 无语法/运行故障、无抢占，总 `non_wait_intents = 39`（高频往返移动） | **已拦截**：失败 `per_creature_autonomy_lifecycle`，标记 `action_count_without_lifecycle`、`pure_oscillation` |
| **`NC-4` 主角替他人达标** | `alive_count = 3`、总量 `berries_harvested = 4`、`berries_consumed = 3` | **已拦截**：`creature_passes = "1/3"`，失败 `per_creature_autonomy_lifecycle`，标记 `protagonist_masking`；被动体分别准确分类为 `entry_not_invoked_no_action` 与 `explicit_wait_only` |
| **`NC-5` 耗尽执行额度** | `NC-5a` 忙循环消耗燃料、`NC-5b` 在 `fuel=96` 下运行，世界日志仅见合法 `wait` 且无 VM `fault` | **已拦截**：`NC-5a` 抢占 `[5, 0, 0]`、`NC-5b` 抢占 `[12, 11, 12]`（采摘从基线 `14` 降至 `13`），均失败 `no_fuel_exhaustion` |
| **`NC-6` 假成功回执** | `NC-6a` 在 `unauthorized` 拒绝后注入假 `ok:true` 回执；`NC-6b` 零真实动作却返回 `{ok:true, harvests:5, eaten:5, moves:10}` | **已拦截**：`NC-6a` 失败 `receipt_and_replay_integrity` 并标记 `receipt_mismatch`、`return_claim_contradiction`；`NC-6b` 失败 `receipt_and_replay_integrity` 并标记 `protagonist_masking`、`return_claim_contradiction` |
| **`NC-7` 持有物类型缺失** | `stick`/`fiber` 对调以及 `stick` vs `berry` 两种世界状态下，`repairSim.fingerprint()` 完全碰撞（`repair_fp_equal = true`）；拾取 `stick` 时 `load = 1` | **已拦截**：两种碰撞下 `completeStateDigest` 均区分（`complete_digest_equal = false`）；`NC-7b` 精确记录 `S(2,1)` 持有 `["stick"]`、`berries_harvested = 0` 并失败 `per_creature_autonomy_lifecycle` |
| **`NC-8` ID 调度偏差** | 隔离反例调度器按字母序与全员（含死亡/隐藏旁观者）轮转争用（`t % 3 === 1` 共振） | **已拦截**：`biased` 产生 `unique_label_invariant_digests = 3`、`slot_outcome_invariance = false`、`bystander_invariance = false`（`label_permutation_digest_drift`、`label_permutation_outcome_drift`、`bystander_injection_drift`）；对照 `repair/sim.cjs` 6/6 排列唯一摘要 `1`、旁观者零漂移（`passed = true`） |

隐私脱敏金丝雀测试：在函数名、字符串字面量、返回值和未定义标识符报错中同时注入合成标记后，序列化的公开审计 JSON 中未出现该标记（`redaction_canary.passed = true, canary_absent = true`）。

---

## 四、正对照与跨布局迁移统计基线（`L1`–`L4`）

4 个隔离布局统一使用 `visibility: 3`、`tactileSense: false`、`halfLife: 5`、`horizon: 24`、`berryNutrition: { e: 25, s: 50 }`、初始 `S=55, E=75`、`fuel=512`（含非食用干扰物 `stick`/`fiber` 与共享/备用灌木）：

- `L1_shared_chokepoint`（锚点）：`9×5` 垂直水障中央单格桥，共享灌木 `(5,2)` + 两侧备用灌木。
- `L2_mirrored_transfer`：`L1` 的精确 180° 几何镜像（`x' = 8 - x, z' = 4 - z`）。
- `L3_shifted_backup`：`9×6` 横向水障双侧通道，中央灌木初始为空（`berries: 0, phase: 1`），干扰物更近。
- `L4_crowded_corridor`：`9×5` 狭窄单格水平走廊，错峰再生相位 `0, 1, 2`。

实测基线（PY 与 JS 语义镜像）：

| 布局 | `complete_digest`（PY === JS） | `max_tick_fuel_used` | `moveConflicts` | `harvestConflicts` | 结论 |
| --- | --- | ---: | ---: | ---: | --- |
| `L1_shared_chokepoint` | `35214a64cccc308765678f253be8fedbbc4e99442192c72f9ce462352bf408b5` | `315` | `0` | `6` | `ACCEPT` (3/3) |
| `L2_mirrored_transfer` | `c740673575dce9341a19ee2b2111a1b27b91540ad8b3ddde4702dd5711bdca6f` | `428` | `1` | `0` | `ACCEPT` (3/3) |
| `L3_shifted_backup` | `473dc07e097aaeadc75e9bed379d9bb6266c9bc73114b72f9053ab30263311a1` | `310` | `0` | `8` | `ACCEPT` (3/3) |
| `L4_crowded_corridor` | `622aef367309f0e3100a5f175827c19a5f277d84a7473118b2c895a6a031c066` | `386` | `0` | `5` | `ACCEPT` (3/3) |

- 汇总：PY 与 JS 均为 `4/4` 回合、`12/12` Creature 通过（Wilson 95% CI `[0.757506, 1]`），`custom_function_entry_rates = [1, 1, 1, 1]`，`py_js_digest_parity = true`，`invariance_passed = true`，`mirror_passed = true`。
- 统计功效边界：单锚点 `3` 个 Creature vs 3 迁移布局 `9` 个 Creature 的小样本仅能可靠抓出**崩溃级退化**（如 `NC-1` 的 `delta = -1.0`, `p = 0.004545`）；对于温和退化或 `< 3%` 噪声波动不应过度解读或盲目调参。

---

## 五、待验收 Astra 新分支接入契约与最小修复建议

### 1. 后续验收命令与 Bundle JSON 契约

Astra 的新分支 commit 就绪后，可在**脱敏本地导出**的 bundle JSON 上直接运行（零源码落盘到公开输出）：

```sh
node genesis/experiments/multicreature-independent-audit/cli.cjs audit-bundle --input <private-bundle.json> --out <redacted-report.json>
node genesis/experiments/multicreature-independent-audit/cli.cjs audit-results --input <redacted-results.json>
```

最小 `audit-bundle` JSON 结构：

```json
{
  "anchor_layout_id": "L1_shared_chokepoint",
  "mirror_pair": { "anchor": "L1_shared_chokepoint", "mirror": "L2_mirrored_transfer" },
  "fuel": 512,
  "max_wakes": 1,
  "require_custom_function_entry": false,
  "layouts": [
    {
      "id": "L1_shared_chokepoint",
      "horizon": 24,
      "config": { "...": "repair/sim.cjs 场景配置" },
      "actors": {
        "A": { "mode": "logos_vm", "lang": "py", "source": "<待审程序>" },
        "B": { "mode": "logos_vm", "lang": "py", "source": "<待审程序>" },
        "C": { "mode": "logos_vm", "lang": "py", "source": "<待审程序>" }
      }
    }
  ]
}
```

退出码：`0` = `ACCEPT`；`1` = `REJECT`（附 `failed_gates` 与 `diagnostic_flags`）；`2` = 参数或输入格式错误。

### 2. 最小非侵入修复建议（供后续单一世界维护时采用，本分支未修改任何冻结文件）

1. **修复 `repair/sim.cjs:fingerprint()` 持有物类型盲区**：当前只记录 `load` 数量而不记录排序后的持有物 `type` 列表，已被 `NC-7a` 证实会发生哈希碰撞。最小改动：在 `bodies` 指纹项中增加 `heldTypes`（已排序），或统一以本审计模块 `digest_and_invariants.cjs` 的 `completeStateDigest` 作为验收摘要。
2. **显式记录每拍 `max_tick_fuel_used` 余量**：离线构建初期我们在 `visibility: 4` 下用紧凑多分支 `for t in tiles` 扫描时，真实程序在前两拍静默触顶 `fuel=512`（`stepsPerTick = 546`）导致隐式 `wait` 而无 `fault` 报错；`parse_js.cjs` 在较长镜像程序上也会触发 `MAX_TOKENS = 768`。建议在真实三 Creature 实验报告中默认打印每体 `max_tick_fuel_used` 与 `preempted_count`，避免把燃料抢占误归因于策略失败。

---

## 六、已证实事实 vs 推测 / 待验证假设 vs 证据边界

| 类别 | 条目 |
| --- | --- |
| **已证实事实（离线机器验证）** | 1. `9eff8c16` 的 `RESULTS_REDACTED.json` 含 10 行（1 未决、9 返回），4 个完整配对仅覆盖 `T1/T2/T3`，`0/9` 进入自定义函数，McNemar `p = 0.25`。 |
| **已证实事实（离线机器验证）** | 2. `repair/sim.cjs:fingerprint()` 对 `stick`/`fiber` 互换及 `stick` vs `berry` 产生碰撞；`completeStateDigest` 均能区分且保持 6/6 ID 排列不变性。 |
| **已证实事实（离线机器验证）** | 3. 本套件 4 布局下 `AUTONOMOUS_FORAGER_PY` 与 `AUTONOMOUS_FORAGER_JS` 通过 12/12、`py_js_digest_parity = true`、`max_tick_fuel_used <= 428 < 512`、`6/6` + 旁观者不变性通过；`NC-1`–`NC-8` 全部被预期门禁拦截；隐私金丝雀未泄露。 |
| **已证实事实（回归验证）** | 4. 全部 5 套冻结基线回归测试零改动通过（`test_integration_audit.cjs` 10/10、`test_repair.cjs` 8/8、`test_stage1_prep.cjs` 6/6、`validate_controls.cjs` 24/24、`test_stage1_prep.py` 12/12）。 |
| **推测 / 待验收假设（尚未证明）** | 1. 真实 Qwen 模型在三 Creature 新场景中是否会自发使用多轮循环、进入自定义函数、并在受阻/耗尽回执后转向备用资源。 |
| **推测 / 待验收假设（尚未证明）** | 2. Astra 新分支是否完全沿用 `repair/sim.cjs` 物理法则与 `adapter.cjs` 接口；若其采用不同世界契约，则需在验收时对齐配置字段而不新增第三套物理规则。 |
| **证据边界 / 未验证项** | 零真实 LLM 调用、零网络推理、零私有生成源码访问；本报告正对照均为确定性参考程序，仅证明**验收器判别力与基线可信度**，不宣称模型已具备真实自主或涌现行为；未运行需 Playwright 的浏览器测试。 |

---

## 七、复现命令与来源声明（按 `AGENTS.md`）

从仓库根目录运行（Node.js 22+、Python 3.11+、零依赖、零网络 API）：

```sh
node --test genesis/experiments/multicreature-independent-audit/test_audit.cjs
node genesis/experiments/multicreature-independent-audit/cli.cjs self-check
node genesis/experiments/multicreature-independent-audit/cli.cjs audit-results --input genesis/experiments/logos-behavior-validation/RESULTS_REDACTED.json
```

冻结基线回归命令：

```sh
node --test genesis/experiments/creature-logos-integration-audit/test_integration_audit.cjs
node --test genesis/experiments/creature-bootstrap-repair/test_repair.cjs
node genesis/experiments/logos-language-stage1-prep/test_stage1_prep.cjs
node genesis/experiments/logos-language-stage1-diagnostics-prep/validate_controls.cjs
python -B -m unittest discover -s genesis/experiments/logos-language-stage1-prep -p "test_*.py" -v
```

### Provenance（来源声明）
- **Adapted from** 项目内 `genesis/experiments/creature-bootstrap-repair/sim.cjs`（`480c969528af5bb0675ff53ecc731bef16c8a74a`）、`genesis/experiments/creature-logos-integration-audit/adapter.cjs`（`f63fd713e8e7454d7b9c19773f81bf3fd04b5253`）、`genesis/experiments/logos-creature-boundary/{parse_py,parse_js,vm}.cjs`（`040f092bd30b212e86d1be48236653fbd0a71558`）、`genesis/experiments/logos-language-stage1-prep/eval_world.cjs` 与 `genesis/experiments/logos-language-stage1-diagnostics-prep/observe_program.cjs`（`9eff8c16b1aca2648c0797d38346db5962b24d5e`）。
- **Compared against** `genesis/experiments/creature-bootstrap-audit/test_audit.cjs`（`1ae4797c0381d9f97b7f963581cbeaac6c4be56e`）与 `genesis/experiments/logos-behavior-validation/RESULTS_REDACTED.json`（`9eff8c16b1aca2648c0797d38346db5962b24d5e`）。
- **Original work**：本目录 `digest_and_invariants.cjs`、`stats.cjs`、`auditor.cjs`、`scenarios.cjs`、`cli.cjs`、`test_audit.cjs` 与本报告均为项目原创独立验收设计，未引入任何第三方代码、外部资产、凭据或私人数据。
