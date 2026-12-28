# 自然行为语言：现有项目的可学习机制

2026-12-28，协调端公开源码与文档研究。承接 [G15](../g15/RESULT.md) 与 Scarlett 关于空间容器（类比文件系统/Chunk）、最小通用交互、调查和操作独立权限、三 Creature 共享世界的设计讨论。**以下是候选设计研究，不是新的正式 LOGOS 规范，未安装第三方基座、修改 VM/Kernel 或调用模型。**

## 1. Luanti：稳定的操作入口，变化的对象性质

- [Item definition](https://api.luanti.org/definition-tables/) 提供物品层的 `on_use`、`on_place`、`on_secondary_use` 等回调，节点及实体也能对交互作具体响应。少量玩家输入可在不同对象上产生不同、明确定义的效果。
- [Pointed thing](https://api.luanti.org/representations-of-simple-things/) 区分无目标、节点（选中的面两侧的位置）和对象引用。启发 LOGOS 区分明确位置与具体对象，不让选定对象被另一件同格物品自动替代。
- [Groups](https://api.luanti.org/groups/) 与 [Tool capabilities](https://api.luanti.org/tool-capabilities/) 通过对象共同性质及设备能力决定合法交互与成本，避免逐对物品写专用外部 API。物品形态与世界节点可转换，但物品/节点都是实际状态，不因外观赋权。
- [Privileges](https://api.luanti.org/privileges/) 区分游戏用户可操作权限和管理权限。不能把宿主 Lua 的完整 `core` API 下放给 Creature；本项目的局部调查权与操作权独立，比单一 interact 布尔值更细。

**可学习**：`use(item,target)` 等通用义务与对象真实性质结合，世界解释而非模型猜效果。世界规则可使用有限、可审计的性质匹配，而非接纳任意回调自改自然规则。目标类型明确，不照搬客户端按键或完整 voxel 引擎。

## 2. Swarm：能力是运行时事实，计算与外部效果分离

- [Capability.hs](https://github.com/swarm-game/swarm/blob/main/src/swarm-lang/Swarm/Language/Capability.hs) 把执行命令需要的能力与装备真实提供的能力对应；[Requirements analysis](https://github.com/swarm-game/swarm/blob/main/src/swarm-lang/Swarm/Language/Requirements/Analysis.hs) 从程序分析要求。作者明确说明该分析有保守近似，不能替代提交时动态核验。
- [Use 的执行](https://github.com/swarm-game/swarm/blob/main/src/swarm-engine/Swarm/Game/Step/Const.hs#L716-L723) 接受设备名和方向，检查实际装备，随后进入统一设备作用路径。[Constants](https://github.com/swarm-game/swarm/blob/main/src/swarm-lang/Swarm/Language/Syntax/Constants.hs) 将 `Use` 描述为依赖可用配方的双对象交互，并区分外部效果与内部计算；[Step](https://github.com/swarm-game/swarm/blob/main/src/swarm-engine/Swarm/Game/Step.hs#L502-L527) 每 Tick 给机器人有限解释器步数并限制通常的 tangible command。
- [场景与能力成本](https://github.com/swarm-game/swarm/blob/main/data/scenarios/Testing/1777-capability-cost.yaml) 展示设备执行能力可以要求消耗真实库存资源。

**可学习**：普通程序构造与世界效果分离；能力/资源要求可以被检查，外部效果仍需动态结算。程序可以传递行为但不传递作者权限。不照搬不同设备解锁 Lambda、递归等核心语言构造、自有函数式语法、超长原子块或系统级命令。

## 3. MineLand：模型选择新程序或续行，不必逐帧推理

- [Repo 与论文](https://github.com/cocacola-lab/MineLand) 提供同 Minecraft 世界、多 Agent、局部视觉/听觉及身体需求；[Action](https://github.com/cocacola-lab/MineLand/blob/main/mineland/sim/data/action.py) 的核心状态可以表达 NEW/RESUME。
- [Alex prompt](https://github.com/cocacola-lab/MineLand/blob/main/mineland/alex/prompt_template/high_level_action_template.txt) 使模型编写可复用 JS 异步函数，读取真实观察、按执行回执调整、复用程序能力。也包含较高阶的宿主采集/加工辅助函数，以及“只在看见目标才调用某 API”等提示约束。
- [bot_manager.js](https://github.com/cocacola-lab/MineLand/blob/main/mineland/sim/mineflayer/bot_manager.js#L335-L370) 直接 eval 拼接的异步 JS。不能将其视为已证明权限隔离的受限 Runtime。

**可学习**：持续程序和模型认知轮次分离，NEW/RESUME 类生命周期，行为程序复用；不要靠提示要求模型不要越权，不自动注入高阶技能或无界 API。多 Creature 共享世界的同时保持各自认知与程序状态。

## 4. LambdaMOO 与 Evennia：对象是可编程交互的载体

- [LambdaMOO Programmer's Manual](https://lambda.moo.mud.org/pub/MOO/1.8.0p6/ProgrammersManual.html) 定义对象的属性、动词和局部对象解析：区分主/间接对象，命令与程序可以围绕同一对象功能。动词的执行权限与所有者有关。
- [Evennia Command Sets](https://www.evennia.com/docs/latest/Components/Command-Sets.html) 可让局部对象贡献命令；[Locks](https://www.evennia.com/docs/latest/Components/Locks.html) 对 view、call、cmd 等独立授权，属于访问控制而非资源争用的互斥锁。

**可学习**：对象可以携带可复用行为，局部可发现功能，访问许可按用途分开。不要把每个对象的命令动态增添为一枚模型工具，不默认通过调用别人的程序取得超过调用者真实世界权限的能力，也不将字面命令解析作为 LOGOS 核心语法。

## 5. Screeps 与 Craftium：世界提交和成熟环境的可选参照

- [Screeps game loop](https://docs.screeps.com/game-loop.html) 按统一世界快照生成意图，提交时处理冲突。[Simultaneous actions](https://docs.screeps.com/simultaneous-actions.html) 按动作依赖/互斥关系区分哪些操作可同 Tick 存在，重复同一方法仍有确定规则。适合借鉴真实结算与局部非阻塞争用，不能照搬等待所有脚本完成才推进 Tick 的全局屏障。
- [Craftium](https://github.com/mikelma/craftium) 基于 Luanti，提供 Python 多主体接口、慢模型同步、世界规则的 Lua 扩展。[Observations and actions](https://craftium.readthedocs.io/en/latest/obs-and-acts/) 明确其默认观察/操作是视觉帧和键鼠输入组合；不是可编程世界语言或独立认知调度的现成实现。值得作为环境基座比较，而非已选择的迁移路径。

## 6. LOGOS 下一步建议

保留熟悉的通用编程语法、极少的模型入口与真实 PTC 风格调查；把工作放在执行环境，不在语法上过度创新。以同世界三 Creature 为正式行为验证方向，避免灯/手写设备代替独立模型主体。

核心可证伪问题：在不修改语言语法、不注册新模型工具的前提下，加入一个拥有新性质或合法交互规则的物品，旧有基础程序能否合法观察、选择并作用于它？候选 `move`、`observe`、`transfer`、`use` 均未冻结；具体物品目标与位置目标的差异仍需评审。每次世界效果的粒度单独验证，不能把采集、寻路、制造等复杂序列藏在一个通用动词里。按实际可达性、独立调查/操作授权、目标身份和状态、资源、竞态检查，并回传真实结果。

建议依次做：
1. 用已有状态与对象（不新增人体属性）验证同一交互语义在不同目标上的一次效果及真实失败；添加目标类型而不添语法。
2. 以三个独立 Creature 的真实共享时间验证各自可见/可操作范围、程序持续或更换、争用、异步认知与睡眠的工程约束。先离线封闭安全入口再冻结真实实验。
3. 目标识别与顺序/空间数学解耦（G15 的实际结论）；不先使用高阶任务通过率替代合法性、资源守恒和结算完整性。

以上为设计参照及候选测试，不能证明现成项目已覆盖 Demiurge 的统一自然规律、认知生命周期、世界语言自举或长期人格涌现。
