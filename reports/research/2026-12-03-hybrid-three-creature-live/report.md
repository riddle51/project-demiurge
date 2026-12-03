# 三个 creature 的基础 Hybrid 在线复跑

**结果：四组均完成基本任务，但 Qwen 没有选择任何托管。当前可选接口在此模板增加了输入成本，没有测到托管执行的收益。生产默认未改。**

复用 Hybrid 基线 `4bc03fa` 的 diagnostic 模板。Ada 从 [1,1] 到 [5,1] 并获得 4 单位木材；Bo、Cai 不受指定任务约束。只跑世界 seed 7，每臂 12 tick，真实 qwen3.7-flash，日间思考预算 128，Dream 若触发仅设 `reasoning_effort: low`，不设 thinking_budget。模型请求种子固定 42。四臂共享同一个世界起点、角色目标和截止时间。不强制选 Activity。

| 模式 | 日间调用 | 输入 tokens | 输出 tokens | 托管提议 | 任务 |
|---|---:|---:|---:|---:|---|
| P0 原子接口 | 33 | 23,405 | 4,594 | 0 | 通过 |
| P1 + Navigate | 33 | 27,220 | 4,598 | 0 | 通过 |
| P2 + Collect | 32 | 26,620 | 4,450 | 0 | 通过 |
| P3 + 可逆经历差量 | 33 | 28,231 | 4,594 | 0 | 通过 |

131 次主实验请求均返回 HTTP 200，无传输重试或 JSON 解析失败。四条原生回放终态哈希与快照匹配。各臂全部 creature 存活至截止；Ada 都在 tick 4 到达 [5,1]，在 tick 5 和 7 各采 2 单位木材。P2 少一次调用不是托管收益，四臂没有任何托管动作结算。P3 比 P0 多 20.6% 输入 token，差量从未进入实际请求，不能据此说差量压缩机制本身更贵。四条轨迹均没有触发 Dream 或实际社会消息投递，因此本轮无法评价这两类中断。

## 单步诊断（不并入上表）

在同一 P3 轨迹中取 Ada 的 tick 1、3、5 三个真实请求，原样保留用户输入，将系统指令中的 `primitive JSON object` 改成 `action JSON object`，其余不变。三次 HTTP 200，输出仍分别是同一个 move、move 和 gather。不能把未采用托管简单归结为这一处措辞，也不代表模型在其他任务中不会采用。

## 复现与边界

- 压缩包内含请求与服务用量日志、实际选择、原生轨迹、快照、指标脚本和单步探针。记录的是推理 token 数，不含隐藏推理文本或密钥。
- 基线源代码与活动实现见 [Hybrid 离线研究及复现资料](https://github.com/riddle51/project-demiurge/tree/research/hybrid-creature-2026-12-03/reports/research/2026-12-03-hybrid-creature)。将基线 checkout 的绝对路径放进 `PYTHONPATH`，运行 `python -B analyze_three.py three-creature-diagnostic` 可复核打包数据，无须调用服务。真实重跑使用单独输出目录，按 `qwen3.7-flash` 工作区密钥的授权 stdin 入口提供凭据。
- 下一步若要区分“会用但不选”与“不能正确提交”，先做一组显式要求提交最小 Activity 的能力诊断，再单列自选率；不把被要求发出的托管动作计入自选结果。
