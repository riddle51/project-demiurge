# Genesis 独立验收与最小 Creature 生活链起步研究

- **基线提交**：`origin/feature/genesis-console-experience` @ `0448b01ae424b55e92aefacd4f844f8a415e63c3`
- **研究分支**：`research/genesis-creature-bootstrap-2026-12-30`
- **验收环境**：Windows 11，Node.js v24.22.3，Python 3.11.9，离线零 API 调用
- **研究边界**：未修改前端分支、未合并 `main`、未修改正式 `World` / `VM` / `Session` / `Kernel` / LOGOS 协议 / Sleep & Dream / 模型配置。本目录所有离线模拟均由**确定性策略探针**驱动模拟生物体，**不称为自主 Creature**。

---

## 一、面向人的短结论

1. **像素控制台本身质量扎实、边界诚实**：河岸五幕脚本与 3D 工作台视觉清晰、移动与桌面排版合理，页面和术语表明确标出“脚本示例 · 未接入模型”“装置结算”“研究者干预”，没有把脚本或 `rover` 冒充为自主 Creature。
2. **两个真正阻塞体验或设计目标的问题**：
   - **入口文档断层（UX 阻塞）**：仓库根目录 `README.md` 未随 `0448b01` 更新，仍引导用户打开 `genesis/index.html` 或 `http://127.0.0.1:4380/` 后直接找信标灯、按 `L` 或点左上角 `+`。但现在默认落地页是河岸五幕脚本，上述控件都不存在，用户必须自己发现右上角“工作台”或手加 `#workbench`。根目录还继续链接上一版控制台文档 `genesis/console/README.md` 而非 `genesis/console/pixel/README.md`。
   - **双界面结构断层（设计目标阻塞）**：河岸示例是纯前端五帧数组，与后端运行时零连接；点进“工作台”后变成信标灯、电池和 `rover`，没有任何浆果丛、食物、背包或多生物争用。用户从“最后一颗浆果”进入真实世界时，主题与机制完全断开。
3. **高杠杆主线已离线证伪验证**：无需改正式 Kernel，用现有 Genesis 网格单占/轮转/能量规则、Valley 有限资源再生/背包/死亡掉落规则、`INTAKE.md` 的 RC 饱腹与饥饿死亡规则、`G20/G21` 的唯一实物单父 `loc` 守恒与局部可见性，已经可以在隔离目录跑通“多生物体 + 网格移动 + 有限浆果采集 + 唯一材料争用 + 饥饿生死边界”的真实最小模拟（6/6 离线测试通过，124 ms）。
4. **停在设计评审点**：真正把最小生活链接入正式 Genesis 运行时，涉及 4 个核心架构决策（见第四节），需要 Scarlett 拍板后再动正式内核，本轮不越界修改核心架构。

---

## 二、Phase 1：像素控制台独立验收记录

### 已核验项
- **单文件一致性**：`genesis/index.html` 与源码构建结果在 LF 归一化后逐字节一致（`lf-norm: true`）。
- **核心 JS 单元测试**：`observation`、`renderer`、`world`、`vm`、`session`、`transfer` 6 组核心测试 **19/19 通过**（880 ms）。
- **截图与界面核验**：实际检查 `river.png`、`pawn.png`、`workbench.png`、`blackout.png`、`transfer.png`、`phone-object.png`、`phone-workbench.png`：
  - A 款像素棋子（甲/乙以颈环和标签区分）、果丛状态、五幕切换、手机竖屏对象窗均清晰可读。
  - 工作台常驻结果栏清晰区分“装置结算”与“研究者干预”，T100 断电熄灯与 T2 程序卡传递证据自洽。
  - `genesis/console/pixel/TERMS.md` 明确将“Creature 感知”“Creature 动作结算”标为待审且当前工作台无对应数据。

### 发现的阻塞与环境注记
| 级别 | 问题 | 影响 | 建议 |
| --- | --- | --- | --- |
| **UX 阻塞** | 根目录 `README.md` 仍按旧入口写操作步骤与文档链接 | 新用户按 README 打开首页找不到灯、`L` 键和 `+` 菜单 | 在前端分支后续收尾时，仅同步根目录 `README.md` 入口说明与链接（本轮不改前端分支） |
| **设计阻塞** | 河岸脚本与工作台运行时完全割裂 | 无法从“最后一颗浆果”过渡到真实可分叉/回放的生物采集世界 | 按本报告第三、四节推进最小真实生活链，先定架构边界再接 UI |
| 环境注记（非阻塞） | Windows `core.autocrlf=true` 下 `build.cjs --check` 因混入 LF 报错；部分 Python 包装测试硬编码 `python3`（Windows 退出码 9009） | 影响 Windows 贡献者跑全量检查，不影响交付 HTML 功能 | 后续可在工具层做换行归一化与 `python`/`python3` 探测，不急于本轮打补丁 |

---

## 三、Phase 2：已有机制复用 vs 缺失项矩阵

| 能力模块 | 已有来源 | 可直接复用的部分 | 尚未存在 / 无法直接照搬的部分 |
| --- | --- | --- | --- |
| 网格移动与占位冲突 | `genesis/world.js` | 32×16×32 网格、水体不可通行、同格单占、禁对穿、四邻可达 `sense.*`、轮转平局、切片 1E + 移动成功 1E | 仅支持 `rover`（LOGOS/0 进程），无 `creature` 实体类型；Valley `do_move` 未检查同格单占 |
| 有限浆果丛与再生 | `demiurge/kernel.py`、`scenarios/valley.json` | 有限存量 `amount/max`、确定性再生 `regen_every/phase`、`depleted` 拒绝语义 | Genesis `world.js` 无可采集资源节点；Valley 采摘直接生成可堆叠数量，未与 Genesis 唯一实物账本统一 |
| 唯一材料争用与守恒 | `genesis/experiments/g20/basin.py`、`g21/materials.py` | 唯一物理 ID、单父位置 `loc` 守恒（杜绝一物两主/复制）、同拍轮转争用 | G20/G21 均为单地点（无 2D 网格移动与空间遮挡） |
| 饥饿、饱腹与生死 | `genesis/experiments/port-audit/INTAKE.md` | RC 饱腹衰减 `S' = min(100, S·2^(-1/h) + s)`、饥饿压减容量 `C`、原子进食、死亡优先（`C=0`） | `intake.test.cjs` 仅验证 1D 邻接静态食物，未接入空间采集与死亡掉落 |
| 局部感知与零泄漏 | `genesis/experiments/port-audit/PROJECTION.md`、`demiurge/kernel.py` | 曼哈顿视距 `visibility`、接触半径 `contact=1`、按主体裁剪投影与拒越权访问 | 正式 `world.js` 仍面向 `rover` 四邻布尔端口，未定 Creature 局部观测数据结构 |
| 自主决策闭环 | （尚未集成） | G20 多主体隔离历史、G15 权限分离协议、Valley `runtime.py` 回放框架 | 本轮刻意不接模型；脚本/策略探针与 `rover` 均不是自主 Creature |

---

## 四、独立最小离线实验与实测数据

### 实现文件
- [sim.cjs](sim.cjs)：最小世界引擎（零外部依赖），整合上述 5 项已有机制。
- [policies.cjs](policies.cjs)：**确定性策略探针**（仅接收 `observe()` 返回的局部视图，不偷看全局状态）。
- [test_bootstrap.cjs](test_bootstrap.cjs)：6 项可证伪离线断言测试。
- [run_experiments.cjs](run_experiments.cjs)：输出可审计 JSON 实测汇总。

### 严格区分四类事实
- **已有接口**：Genesis 单占移动/轮转/能量扣费、Valley 有限资源节点与再生/死亡掉落、`INTAKE.md` 的 RC `S/C/E` 公式、`G20/G21` 的单父 `loc` 守恒、`PROJECTION.md` 的局部视图隔离。
- **新增假设（仅用于本离线实验，未冻结）**：
  - 采集（`harvest`）与进食（`eat`）分开为两步动作（先入背包再吃），每步消耗 `sliceCost = 1 E`；
  - 浆果丛占格不可穿越，需在 `contact = 1` 四邻格采摘；
  - 实验参数：`visibility = 2~4`、`halfLife = 4~10`、`berryNutrition = {e: 25, s: 50}`、`baseCapacity = 4`。
- **有效行为**：策略探针仅凭局部视图走向可见果丛/材料、采摘、拾取、在 `S < 45` 时进食。
- **真实因果（反事实已证伪检验）**：以下结果均由世界状态转移与守恒断言产生，非脚本摆拍。

### 关键实测数据（`node genesis/experiments/creature-bootstrap/run_experiments.cjs`）

| 实验 | 场景设置 | 实测结果 | 证明的因果与边界 |
| --- | --- | --- | --- |
| **Exp 1：河岸最后一颗浆果** | 3 生物体（A 距果丛 2 格，B/C 距 3 格），1 颗浆果，不再生 | `A=1, B=0, C=0`，果丛余 `0`；B 晚到采摘返回 `depleted` | 真实先到先得与枯竭拒绝，非五帧预设动画 |
| **Exp 1A：等距争用反事实** | A、B 同距 1 格同时采摘最后一颗浆果 | `startTick=0` 时 A 胜 B 败；`startTick=1` 时 B 胜 A 败 | 轮转次序消除固定先手偏置，总量严格守恒 = 1 |
| **Exp 2：独木桥同格争用** | A `(1,3)` 与 B `(3,3)` 同拍步入桥 `(2,3)`；次拍互换对穿 | T1：A 进 `(2,3)` 剩 `48 E`（扣 2），B 被拒 `blocked` 剩 `49 E`（仅扣 1）；T2 对穿双方均被拒 | 单格独占、冲突不收额外位移费、禁对穿 |
| **Exp 3：唯一材料争用** | 3 生物体争 2 件地面唯一材料（`stick-001`、`fiber-001`） | T1 三争 `stick-001`：A 得，B/C 获 `unavailable`；T2 二争 `fiber-001`：B 得，C 获 `unavailable`（总冲突 3 次） | 每拍验证单父 `loc` 守恒，杜绝复制与幽灵消费 |
| **Exp 4：有限食物生死对照** | 3 生物体（`S0=55, h=4`），2 果丛初始各 1 颗，跑 20 拍；C 初始持有 `stick-C` | **无再生对照**：0/3 存活（C 第 10 拍饿死并掉落 `stick-C` 到地面；A/B 各吃 1 颗后第 16 拍饿死，总采 2/吃 2，耗 9 E）。**每 3 拍再生对照**：3/3 存活（再生 12，总采 14/吃 10，耗 37 E） | 有限供给直接决定生死；死亡正确掉落持有物；浆果总量每拍严格守恒 |
| **Exp 5：局部视距隔离** | 视距 `visibility=2` 外放置隐藏果丛（0 vs 5 颗）与隐藏材料 | 两次局部观测 JSON **逐字节完全一致**（678 字节）；尝试采摘视野外果丛返回 `inaccessible` | 杜绝全局信息泄露与跨视距越权采集 |

---

## 五、需要 Scarlett 拍板的 4 个重大设计决定（设计评审点）

在把最小生活链接入正式 Genesis 运行时之前，以下四点涉及核心架构边界，建议明确决策后再动手：

1. **采集与进食是一步还是两步？**
   - 选项 A（推荐）：**先采摘入持有，再单独进食**（`harvest` + `eat`）。支持携带、转交、死亡掉落与“拿着浆果但没来得及吃”的真实因果，与河岸示例“甲带走浆果”一致。
   - 选项 B：沿用 `INTAKE.md` 极简方案，直接从相邻果丛 `eat`，暂不建背包。成本更低，但无法表现“带走浆果”和材料携带。
2. **Creature 动作入口走哪条路？**
   - 选项 A（推荐）：**结构化局部动作意图**（`move / harvest / pickup / eat / wait`，沿用 Valley + `INTERACTION-SYSTEM.md` 思路），与 `rover` 的 LOGOS/0 字节码进程解耦，先跑通真实多生物体世界再考虑让 Creature 编写/携带 LOGOS 程序。
   - 选项 B：强制把 Creature 塞进现有 `vm.js` 端口（新增 `self.harvest` / `self.eat`）。需修改冻结的 `VM` 与 `World`，且受 48 指令/无数组限制。
3. **正式世界升级方式：扩展 3D `genesis/world.js`，还是先独立 `genesis.creature.1` 实验会话？**
   - 选项 A（推荐）：**先保持 `genesis.logos.1` 冻结不动**，在独立会话格式（或独立实验模式）下将本最小世界接入前端地图展示，验证真实多生物体回放与分叉后再决定是否合并进 3D 体素世界。
   - 选项 B：直接给 `genesis/world.js` 加 `creature` / `bush` / `items` 和新事件类型，会破坏现有冻结边界与 `genesis.logos.1` 回放契约。
4. **下一阶段是否接入离线可控回放，以及何时才引入真实小模型？**
   - 推荐顺序：① 先确认上述 1–3；② 用确定性策略探针生成真实可回放轨迹，替换或并列于河岸五幕脚本，让控制台先能**真实观察、分叉、反事实检验**多生物体采集争用；③ 仅在世界规则、局部投影和账本全部冻结后，再做小规模预注册的真实模型对照（继续严格遵守预算与脱敏门禁）。

---

## 六、复现命令

从仓库根目录运行（Node.js 22+，无需安装任何依赖，无网络请求）：

```sh
node --test genesis/experiments/creature-bootstrap/test_bootstrap.cjs
node genesis/experiments/creature-bootstrap/run_experiments.cjs
```

### 来源声明（按 `AGENTS.md`）
- **Adapted from** 项目 `genesis/world.js`、`demiurge/kernel.py`、`scenarios/valley.json`、`genesis/experiments/port-audit/INTAKE.md`、`genesis/experiments/port-audit/PROJECTION.md`、`genesis/experiments/g20/basin.py`、`genesis/experiments/g21/materials.py`。
- 本目录代码为项目原创独立整合实验，未引入任何第三方代码或外部资产。
