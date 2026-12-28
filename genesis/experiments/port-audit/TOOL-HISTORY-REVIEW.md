# 重构前原子工具研究回顾：为什么不能仅把 15 个工具缩成 5 个

2026-12-28，基于仓库归档。未新增模型调用。对照 [外界交互方案](INTERACTION-SYSTEM.md) 与 [G20](../g20/RESULT.md)。这是研究建议，不是正式接口变更。

## 旧结构及实证

[旧主线 actions.py](https://github.com/riddle51/project-demiurge/blob/main/demiurge/actions.py) 中 14 个动作是 observe、inspect、move、gather、take、drop、give、eat、speak、read、write、craft、sleep、wait，SWM 增加 invent 成 15 个。模型每次 Wake 选择一个原子动作，由 Kernel 验证和结算。它们已经涵盖观察、移动、物料转移、对象使用及通信，且世界域、模型工具传输、动作选择是三层不同问题。

|旧研究|证据|可得结论|
|---|---|---|
|[Hybrid 三 Creature](https://github.com/riddle51/project-demiurge/blob/research/hybrid-three-creature-live-2026-12-03/reports/research/2026-12-03-hybrid-three-creature-live/report.md)|131 次真实请求；四臂任务完成，Navigate/Collect 等托管提议 0，P1/P2/P3 比 P0 输入更多|给模型增加专用宏工具不等于会自主采用。未测到托管效益，也不能据此否定程序式控制|
|[Continue](https://github.com/riddle51/project-demiurge/blob/research/continue-action-2026-12-03/reports/research/2026-12-03-continue-action/README.md)|两臂均 12/12，4 个可续题中 0/4 选择 Continue；合计 tokens +5.98%|便捷重复动作并未减少模型选择成本或调用；真实循环执行不等价于再加一个 Continue|
|[原子工具组合](https://github.com/riddle51/project-demiurge/blob/research/atomic-tool-combination-2026-12-03/reports/research/2026-12-03-atomic-tool-combination/README.md)|T0=14 个；O/I/T 等局部组合、A7=7、B8=8。固定 80 次请求 A7/B8 字节 +12.4%/+12.7%；O 5/5→4/5（tokens +5.77%），I 5/5→5/5（+8.92%），S 2/3→2/3（+3.40%）；S 错投导致停止|把顶层分支移至参数并不真正减轻选择；合并不必然降低成本。S 并非权限绕过，而是合法但错误的目标；完整 A7/B8 线上未运行，不作总体评分|
|[原生 Function Tool](https://github.com/riddle51/project-demiurge/blob/research/native-function-tool-2026-12-04/reports/research/2026-12-04-native-function-tool/README.md)|同 18 题，文本 T0 17/18 vs native N1 16/18，双方 14 次即时 Kernel 成功、4 次预期拒绝；总 token 20,232 vs 45,561；N1 有输入缓存 30,464|原生传输并不提升这批语义选择；总 tokens 2.25 倍不等于费用倍数。N1 的额外错题是自由文本标点，不夸大|
|[语义泛化](https://github.com/riddle51/project-demiurge/blob/research/semantic-tool-generalization-2026-12-04/reports/research/2026-12-04-semantic-tool-generalization/README.md)|G11 把 14 减至 11，文本固定历史请求 +24,320 字节；write(target) 可能命中同名纸条与 Creature，无法消歧。Native P2 为唯一离线门禁通过子集，请求约减 1.04%|过度合并会丢失原语义。P2 没有真实模型验证，不应当作已获收益|
|[SWM/SWI](https://github.com/riddle51/project-demiurge/blob/main/docs/semantic-world-model.md)|权限仍由 Kernel 强制，R1 语义引用和本地知识不等于权限；15 种动作仍保留，S0/S1/S2 是不同传输/历史表现|身份、能力/状态、权限、传输应独立。由更小工具菜单直接宣称语言进步不合法|

## 当前五个候选与旧动作的重叠

inspect ≈ observe/inspect/read；move ≈ move；transfer ≈ take/drop/give（可扩展容纳关系）；use 可能把 gather/eat/read/write 等按物品 port 再分派；send ≈ speak（知识/程序传递需要额外明确语义）。craft/invent 仍独立路径，sleep/wait 仍有生命周期与世界调度契约。若把这五项定义成五个模型 function tools，让模型每 Wake 只选一项，则本质仍是 T0 的合并版，并复现工具收敛研究中的负面结构：把菜单移到 port 和参数，无复用程序、条件、循环或真正降低模型轮次。

不过，原子操作本身重叠不是问题。旧物理动作并非全错；保留 Kernel 内的原子事实与约束，在 LOGOS 中把它们表达为可组合能力，与「模型每轮选一个工具」是不同设计。

## 继续研究的主线：行为语言而非菜单

[Genesis LOGOS/0](../../README.md)：真实程序有局部变量、条件、循环及 yield；VM 仅开放设备端口，有时间片与可持续进程。现版不支持数组和函数等一般结构，不能假定下列产品已实现。设计层级建议：

1. 模型层的交互面保持少量统一程序提交/观察/暂停关系，而不是每个物理效果一个 function tool。像 Agent 提交 shell 脚本，不是每一步开一个按钮。
2. 程序层提供熟悉的调用、条件、循环、局部状态、结果数据。可以在每个真实世界拍执行已经授权的原子步骤，依据自己的真实结算决定后续；无须每一个动作必定重新请求模型。
3. 世界层公开授权的对象身份、性质、状态及可调用功能，不使用实时成功掩码；在实际执行点重验权限、可达性、资源与争用。可预测但不同对象有不同可用功效；不将一个 use() 变成巨大的 if/else action schema。不准凭一段语言取得新能力。
4. 语义工艺的输入是对材料的非执行性操作描述，和可执行 LOGOS 的语法正确性分离。G20 六个自主 invent 全部因 AST 拒绝，Luna 无样本；不能用 G19 人工合法伪代码的编译器成绩证明 Creature 有能力生成它。

示意（不是已实现 API，非语义制造）：

```python
while not at(destination):
    local = inspect(nearby)
    step = choose_legal_step(local, destination)  # 程序自身局部决策示意，不内置免费导航
    outcome = move(step)
    if outcome.blocked:
        break
````

World tick 独立于模型轮次；每次 move 实际结算，权限与上下文窗口按已批准规则。是否反馈中间结果由程序与客观感知合同控制；不能隐瞒重要的主动决策失败，不能把未知目标补成已知。关键实验是比较一次模型提交可持续程序与逐次原子工具调用，在同一局部目标、世界规则、信息预算下的**任务完成/真实动作机会/模型 Wake 数/程序计算成本/错误恢复**，而不是仅数工具条目或单次 token。三 Creature 共享世界；先用既有物品隔离实验，拒绝与受阻真实反馈同等重要。语法和引用可理解性先测，不能假定语言编程路线已成功；既往 G13/G14 与 G20 均未证明自主程序传递或制造闭环。

以下应先讨论：原子的功能粒度、程序级入口、感知与模型唤醒的契约，之后才冻结交互实验。当前不修改正式 Kernel 或 VM，不跑新矩阵。
