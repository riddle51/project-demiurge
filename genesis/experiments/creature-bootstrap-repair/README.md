# Genesis Creature Bootstrap 底层世界与结算修复报告

- **研究分支**：`research/genesis-creature-bootstrap-repair-2026-12-30`
- **基线审计**：`research/genesis-creature-bootstrap-audit-2026-12-30` @ `1ae4797c0381d9f97b7f963581cbeaac6c4be56e`
- **归档原实验**：`research/genesis-creature-bootstrap-2026-12-30` @ `8b0615f2acbb38f27c83f32e0821705cd74e526e`（完整保留，未覆写）
- **环境与边界**：Windows 11，Node.js v24.22.3，零外部依赖、零付费 API。未修改正式 Kernel、LOGOS 协议、Sleep/Dream、模型配置、前端或 `main`。
- **关注范围**：本分支仅聚焦**底层世界与结算可信度**。`sim.cjs` 内的 `move` / `harvest` / `pickup` / `eat` / `wait` 是**内核内部原子效果**，不是向模型暴露的 Tool Call（LOGOS 模型接口由另一 Agent 单独研究）。所有运行均由确定性策略探针或显式手工请求驱动，不宣称自主 Creature 或涌现行为。

---

## 一、短结论

1. **已完整复现审计的 10 个反例**（`creature-bootstrap-audit/test_audit.cjs` 10/10 复现通过），并在隔离目录 `genesis/experiments/creature-bootstrap-repair/` 中完成底层修复与澄清，新验收套件 [test_repair.cjs](test_repair.cjs) **8/8 通过**（159 ms），同时原实验（6/6）、原审计（10/10）与 72 项既有 Genesis JS 测试全部保持通过。
2. **明确区分“可操作”与“可调查”，澄清了 Audit 4 与 Audit 6 的实质边界**：
   - **Audit 4 是真实的阶段顺序违规**：旧版在 `observe()` 之后、`settle()` 之前运行再生，导致同拍观测到 `0` 颗却在同拍摘到新长出的果实。现明确为严格五阶段：`快照观察 → 收集意图 → 按 S_T 结算 → 拍末时钟推进/再生/锚点 RC 衰减与死亡掉落 → 不变量核验`。
   - **盲操作本身可以合法（澄清 Audit 6b）**：旧版既未深冻结 `obs`、又误把 `seenBush`（可见性）当成操作授权。新版中 `observe()` 递归深冻结且克隆 `lastResult`，同时将**感知能力**（`visibility` 视距、`tactileSense` 触觉开关）与**操作授权**（`grants`）彻底解耦：即便 `visibility = 0` 且 `tactileSense = false`（完全看不见且 `sense === null`），有授权的生物体仍可按邻接方向发起合法的盲 `harvest(dir)` / `pickup(dir)`，成败只取决于物理世界在结算时刻的真实状态；反之，即便可见，无授权也会返回 `unauthorized` 且不扣能量。
3. **消除了标签、死亡体与无关隐藏实体的系统性偏差**：
   - 采用**仅限同目标实际争用者的空间坐标轮转**（按拍初 `(z, x)` 排序 + 按目标独立的冲突计数器，**仅作隔离研究候选，不冻结正式世界法则**）。
   - Exp 4 在 `["A","B","C"]` 的全部 **6 种 ID 排列**下，T20 与 T30 物理指纹唯一（`c590f724`）、6/6 排列均 3/3 存活，且在 `phase ∈ {0,1,2} × eatThreshold ∈ {45,55}` 全部 6 组扫描中均稳定 3/3 存活。
   - 在视野外增加 3 个隐藏存活/死亡生物体，连续 6 拍争用胜者序列仍严格保持 `A,B,A,B,A,B`（50/50，零漂移）。
4. **补齐物料、位置、能量守恒与生命边界**：全物品类型（含初始浆果与非浆果唯一物品）守恒、禁止地面物品落在水体或果丛上、每体及全局能量守恒账本、基于锚点的无漂移 RC 饱腹衰减、严格 `S <= 10` 死亡边界（`S = 10.0001` 仍存活且 `C > 0`），以及可逐拍重放比对的 `journal + FNV-1a fingerprint`。

---

## 二、逐项对照：审计 10 个反例的处置结果

| 审计项 | 原问题 | 处置与验证结果 |
| --- | --- | --- |
| **Audit 1** | Exp 1 将策略运行与 T5 手工强制 `harvest` 混述；拒绝路径未全覆盖 | **已区分并补齐**：明确区分策略发起（B 见空果丛 `wait`，`harvestConflicts=0`）与手工强制探针（T4 返回 `depleted`）；Repair 8 覆盖全部拒绝码（`blocked/depleted/unavailable/no_target/ambiguous/inaccessible/capacity/no_energy/unauthorized/invalid_op/invalid_dir`） |
| **Audit 2** | `gcd(regenEvery=3, N=3)=3` 与字母表轮转共振，3/6 排列在 T20 饿死、4/6 在 T30 饿死 | **已修复（隔离候选）**：改用仅限同目标实际争用者的空间 `(z,x)` + 目标冲突计数轮转；全部 6 种排列在 T20、T30 产出**完全相同的物理指纹**（唯一数 = `1`，T30 指纹 `c590f724`），均 3/3 存活 |
| **Audit 3** | `phase=2` 或 `eatThreshold=55` 导致饿死 | **已复测并如实报告**：消除共振后，`phase ∈ {0,1,2} × eatThreshold ∈ {45,55}` 全部 6 组在 T20 与 T30 均为 3/3 存活（仍明确标示为特定场景参数下的行为，不推泛化结论） |
| **Audit 4** | 观察后、结算前再生破坏快照因果 | **确认为真实违规并修复**：再生移至拍末（结算之后）；T0 观测 `0` 颗时提交 `harvest` 必返回 `depleted`，拍末长出的果实到 T1 才可见可采 |
| **Audit 5** | 全局 `nextItemSeq` 泄露视野外采摘次数 | **已修复**：改为按观察者隔离的不透明局部引用（`it-1`、`b-1`、`c-1`）；视野外 Z 采摘 0 次或 3 次，A 的局部观测字节 100% 相同 |
| **Audit 6** | 浅冻结可伪造 `obs.bushes`、篡改 `lastResult`，且 `sense.*` 在 `visibility=0` 时泄露邻格 | **已修复并澄清**：`observe()` 递归深冻结并克隆 `lastResult`；`tactileSense` 独立于 `visibility`（关闭时 `sense === null`）；同时解耦操作授权与可见性，验证了 `visibility=0` 下的合法盲采摘/盲拾取与 `grants=false` 下的可见仍拒 |
| **Audit 7** | 全局 `actorIds` 轮转使死亡/隐藏实体引入 67/33 偏置 | **已修复**：非争用者与死亡体完全不进入争用排序；增加 3 个隐藏存活/死亡体后，6 拍争用胜者仍严格 `A,B,A,B,A,B` |
| **Audit 8** | 初始浆果报错、非浆果无守恒、水面/果丛可放物品、缺能量账本与回放指纹 | **已修复**：支持初始浆果并纳入守恒；非浆果按类型精确校验 ID 集合；禁止水面/果丛落物；新增逐体/全局能量守恒与独立重算断言；新增 `replay()` 与 `fingerprint()` |
| **Audit 9** | `computeCapacity` 四舍五入导致 `S=10.0001` 提前死亡；连乘浮点漂移 | **已修复**：采用 `HUNGER.md` 锚点公式 `sAnchor * 2^(-(t - sAnchorTick)/h)`，严格以 `S <= 10` 判死，`S = 10.0001` 保持 `C = 0.00025 > 0` 且 `alive === true` |
| **Audit 10** | 原 Phase 1 报告误列了不存在的 4 个测试文件名 | **已更正记录**：此前 `19/19` 实为 `observation.test.cjs`（15）+ `renderer.test.cjs`（4）；实际既有核心 + 边界 JS 套件共 `72/72` 通过（`observation/renderer/kernel/card/relay/service/intake/hunger-rc/action-boundary`） |

---

## 三、关键实测数据（`node genesis/experiments/creature-bootstrap-repair/run_repair_summary.cjs`）

- **ID 排列不变性（Exp 4，`3! = 6` 种排列）**：
  - T20 唯一物理指纹数：`1`（全部 3/3 存活）
  - T30 唯一物理指纹数：`1`（`c590f724`，全部 3/3 存活）
  - 全部 6 份日志 `replay()` 回放终态指纹与原运行 **6/6 逐位一致**
- **相位与进食阈值扫描（`phase ∈ {0,1,2} × eatThreshold ∈ {45,55}`）**：
  - 6/6 组在 T20、T30 均 3/3 存活（再生 `20` 颗，采摘 `20–22` 颗，食用 `17–19` 颗），每拍均通过独立守恒重算
- **无关/死亡实体零偏置（6 拍连续同目标争用）**：
  - 无额外实体：`["A","B","A","B","A","B"]`
  - 增加 3 个视野外存活/死亡实体：`["A","B","A","B","A","B"]`（`identical: true`）
- **策略发起 vs 手工强制（Exp 1）**：
  - 仅策略运行 T0–T3：A 得 1 颗，`policy_only_harvest_conflicts = 0`（B 见空果丛选择 `wait`）
  - T4 手工强制 B 向北采摘空果丛：返回 `depleted`

---

## 四、保留的可逆候选与评审边界

- **保留的可逆候选**：
  1. `harvest`（获物）与 `eat`（耗物）分离，便于承接携带、材料争用与死亡掉落；
  2. 仅限同目标实际争用者的空间坐标 + 冲突计数轮转，作为消除标签与无关体偏差的隔离研究候选，**不冻结为正式世界法则**；
  3. 邻接方向盲操作（`dir`）与局部引用操作（`bushRef/itemRef`）并存，等待上层 LOGOS 接口研究对齐。
- **下一步建议**：将本隔离内核作为底层可信结算底座，交给另一 Agent 的 LOGOS 模型接口研究对接（将内核原子效果藏在统一 LOGOS 程序边界之后），并在正式推进前仍保持 `genesis/world.js`、`vm.js` 与前端分支冻结。

---

## 五、复现命令与来源声明

从仓库根目录运行（Node.js 22+，零依赖，无网络请求）：

```sh
node --test genesis/experiments/creature-bootstrap-repair/test_repair.cjs
node genesis/experiments/creature-bootstrap-repair/run_repair_summary.cjs
node --test genesis/experiments/creature-bootstrap/test_bootstrap.cjs genesis/experiments/creature-bootstrap-audit/test_audit.cjs
node --test genesis/tests/observation.test.cjs genesis/tests/renderer.test.cjs genesis/tests/kernel.test.cjs genesis/tests/card.test.cjs genesis/tests/relay.test.cjs genesis/tests/service.test.cjs genesis/tests/intake.test.cjs genesis/tests/hunger-rc.test.cjs genesis/tests/action-boundary.test.cjs
```

### 来源声明（按 `AGENTS.md`）
- **Adapted from** 项目 `genesis/world.js`、`demiurge/kernel.py`、`demiurge/semantic.py`、`scenarios/valley.json`、`genesis/experiments/port-audit/{INTAKE.md,HUNGER.md,PROJECTION.md}`、`genesis/experiments/g20/basin.py`、`genesis/experiments/g21/materials.py`。
- **Compared against** `genesis/experiments/creature-bootstrap/`（`8b0615f`）与 `genesis/experiments/creature-bootstrap-audit/`（`1ae4797`）。
- 本目录为项目原创独立修复实现与测试，未引入第三方代码。
