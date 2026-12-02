# Project Demiurge R1 研究就绪报告

R1 保留 MVP 的 Kernel 写入边界、Wake–Dream 和声明式工艺。所有实验使用离线脚本、构造 Provider 或 fake transport。R1 的结论限于这些条件下的工程行为。

## 交付

- 可复跑命令、检查点格式边界与下一阶段真实模型计划见 [R1 运行手册](../../R1.md)。
- 参数条件、指标定义与子进程记录见 [批量实验说明](batch/README.md)、[实验配置](../../experiments/r1/readiness.json)、[JSON 指标](batch/final/metrics.json)、[CSV 指标](batch/final/metrics.csv)。
- 研究界面用已验证的真实模拟日志重建 Context。源文件采用原生 HTML、CSS 和 JavaScript。 [研究回放](../../runs/r1/research.html) · [截图](../../runs/r1/research.png) · [Chromium 检查](root/viewer.txt)
- 工作区以源码检查点保存分轮进度。旧 M0–M5 交付包单独保留。 [R1 源码检查点](checkpoints/05-final.zip)

## 循环与反例

| 轮 | 假设、结果与处置 | 可复现证据 |
| --- | --- | --- |
| 1 | 修改扫描参数会污染已经录制的轨迹。三 tick 反例证实 scenario 和模式使用了可变引用，记录在生成时脱离调用者数据。 | [失败](root/archive-red.txt) · [修复后](root/archive-green.txt) · [独立复验](review/scenario-alias-green.txt) |
| 2 | 过期观察可能再花费同一轮资源，双能力工具磨损可能瞬间造成超载。Kernel 检查 tick 和观察主体，限制最后一次耐久的采集收益，并拒绝非法数量和数值类型。固定模式加载静态规则，未知签名明确拒绝。 | [最短反例组](world/red.txt) · [回归](world/interruption-green.txt) |
| 3 | 居民饿死后，原工单仍能完成。Kernel 取消尚未到期的工单并把预留材料放回地面，一次结算。已到期工单依既有 tick 顺序在生理更新前完成。 | [失败](world/interruption-red.txt) · [固定种子物料守恒](world/property.txt) |
| 4 | 不完整或多义的聊天响应会被当作一个合法 Action。加入单条完整响应检查、网络异常类型化、有限重试和 429 单轮立即停止重试。重复传输只结算一次世界行动。 | [失败](adapter/red.txt) · [修复后](adapter/green.txt) · [fake transport 源码](../../tests/test_r1_adapter.py) |
| 5 | 极低软预算会让空 Context 首次醒来即暂停，暂停主体的收件箱会持续增长，死亡与醒来同一 tick 会调用 compact。允许可容纳首轮调用的空 Context 正常启动，限制待处理消息并记录拒绝，死亡后封闭认知调用。 | [基线探针](dream/baseline-probes.txt) · [死亡反例](review/wake-at-starvation.txt) · [Dream 验证](dream/continuity.txt) |
| 6 | 检查点可能遗漏材料工单、话语队列、PRNG 或 epoch 顺序。用版本化本地检查点恢复世界和 Runtime，并逐事件比较继续运行。 | [两种子多个切点](restore/differential.txt) · [T5000 检查点](batch/final/case-001/midpoint.json) |
| 7 | 全帧归档在长程实验线性增加进程保留数据。用逐 tick 压缩归档、独立重放、分母明示的测量和失败文件保持实验可复现。 | [原路径基线](batch/baseline.txt) · [17 条最终条件](batch/final.log) · [长程实测](batch/final/case-001/metrics.json) |
| 8 | 研究界面可能将全局事实显示为居民已知信息，或误用未校验的请求。采用回放哈希绑定的真实请求内容，独立渲染居民视角与客观记录。 | [离线 Chromium 结果](root/viewer.txt) · [检查代码](../../tests/r1_viewer_smoke.py) |

## 核心验收结果

| 门禁 | 实测 |
| --- | --- |
| A 世界不变量 | 3 个固定种子的 250-tick 混合行动，各重复两次。检查每 tick 身体、容量、占有、资源余额和物料账。覆盖隐私访问、重放过期视图、数值、循环对象、双主体争用和工单中断。可通过种子与首个失败 tick 定位反例。 |
| B 规则结晶 | 对抗裁定器覆盖重复签名、不同有序步骤、冲突输出、无成本、超产、超限、未知字段、循环定义、条件定义、拒绝与异常。拒绝前后核对单据、库存、资源与 Registry。固定模式的实测调用数为零。 |
| C Wake–Dream | 保留、部分遗忘、错误概括、虚假记忆、超限、空内容、错误类型、超时和异常均实际运行。给定相同后续行动，内容扰动产生同样的客观世界哈希。失败保留原 epoch 与输入并在有限重试后暂停。恢复检验覆盖队列顺序和 epoch。 |
| D Adapter | fake transport 验证网络错误、直接和包装超时、429、截断、非法 JSON、额外工具调用、错参、重复传输及陈述注入。测试中的陈述和刻写以带作者的数据送达，越权行动由 Kernel 拒绝。 |
| E 长程与恢复 | 17 条条件全部通过回放。长程包含 1,000 ticks、10,000 ticks、中途恢复、多个随机种子、高频 Dream、非法请求、规则增长和资源争用。 |
| F 批量运行 | JSON/CSV 实测保存成功率及分母、规则与 Dream 指标、外部知识载体、存活、时间和资源。失败路径以定向测试验证会留档。 |
| G 研究者观测 | 离线 Chromium 实际验证了居民 Context、Dream 请求和结果、裁定候选与拒绝、物件来源和使用记录。原时间轴、位置和注册复用记录保持可用。 |

## 长程数字

- 第 5,000 tick 落盘恢复的 10,000-tick Valley 案例共有 50,186 个事件，最终 4 人存活。压缩轨迹 2,764,383 B，正向约 17.38 秒，整段回放约 15.53 秒，正向进程峰值 RSS 为 15,204,352 B。 [实测指标](batch/final/case-001/metrics.json)
- 两个高频非法动作案例分别拒绝 1,164/1,164 个已知非法请求。争用案例的合法探针结算成功率为 25%。规则增长案例在 180 ticks 注册 56 条。 [总表](batch/final/metrics.csv)
- 在固定配方任务中，保留关键信息的两个 compact 条件均完成 1/1，部分遗忘与虚假记忆条件各为 0/1。资源短缺条件分别发生 1 人和 4 人正常死亡。 [分条件结果](batch/final/metrics.json)
- MVP 五种子 120-tick 门禁复跑通过。默认种子 42 的规范化状态哈希仍为 `1c373bc4cb8dbc8baa6649b43fa68e2c56f6f69687fd0ccf33ec543f40acccb0`。 [回归与哈希](root/final-mvp-seeds.txt) · [单元测试](root/final-tests.txt)

## 停止记录

实现阶段之后，用冻结候选进行三轮独立复审。A 复核 MVP 回归与跨进程确定性。B 检查两个种子、24 个保存点的后缀回放和私有认知隔离。C 重放 10,000 ticks，并绕过汇总器对 17 份轨迹与 JSON/CSV 逐项核数。三轮均未发现新的实质性问题，32 个冻结文件的 SHA-256 在复审完成后保持一致。R1 按停止条件结束。后续实证依赖授权模型端点。 [独立复审及日志](review/FINAL.md)

## 剩余实证

真实端点的 JSON 合规性、模型随机性、tokenizer 精确预算、语用注入、速率限制窗口和实际网络耗时需要获授权端点验证。当前 transport 的超时以底层 I/O 为单位。声明式规则使用精确工艺签名，本轮将递归、条件与循环依赖表达拒绝。运行中持久会话式 Provider 的状态无法用当前本地 checkpoint 契约恢复。批量日志提供完整流式程序回放，浏览器研究面板读取逐帧导出，规模开销分别记录。 [真实模型实验计划](../../R1.md)
