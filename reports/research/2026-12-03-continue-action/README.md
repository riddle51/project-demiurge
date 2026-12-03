# Continue 原子行动研究裁定

**C0 保持生产默认。C1 的机制验证通过，但真实 Qwen 固定题中没有采用，不进入长程。**

研究基线为 `8855fbd336f6b9ff4528eee0c89554fb79322e28`。历史实证取自上一轮自然 Dream，未混入固定周期轨迹。

## 协议

仅启用 `continue_action: true` 时，模型 Schema 增加无参数 `{"kind":"continue"}`，Kernel 仍只有 14 个物理原子行动。每次 Creature 授权只展开一次，仍等待真实 ready 边界和一次 provider 决定。Runtime 在正式结算前展开，Kernel 使用原 observation、轮转顺序、耗时和权限重新验证。成功 move 保存实际单位方向，成功 gather 保存资源类别和坐标，wait 与 observe 保存单次动作。

每个 Creature 最多保存一个描述符。其他自主行动、非法提案、provider 故障或真实拒绝清除旧描述符。无可续行动和多余字段走原非法动作收费路径，反馈分别是 `continue_unavailable` 和 `invalid_continue`。展开后的合法形状仍可因水、边界、资源、容量等物理条件失败并按原时长计费。所有失败都要求重新授权，等待时长只是非法路径占用，没有隐式执行 wait。inspect、read、eat、take、drop、give、speak、write、craft、sleep 都不支持。强制睡眠、Dream、暂停和死亡清除描述符。Checkpoint 仅保存受类型约束的每 Creature 描述符，历史版本默认不含此字段。

Journal 保存模型原提案，研究帧保存展开、Kernel 原子动作及结果。Creature 的动作与结果反馈标记 `via: continue`。Schema 的 `continuation: null` 表示当前不可续。提示来自自己的实际结算，仅被该 Creature 读取。

## Gate 0 机制对照

三种子、两臂、11 世界 ticks、每个固定脚本 31 次决策，6 条原生 replay 重建一致。每个配对各执行同样的逐 tick 动作、结果、物理时长和终态世界。C1 四次显式 Continue 分别展开 move、gather、wait、observe。

| 每个种子 | C0 | C1 |
|---|---:|---:|
| 完整原生决策 Journal 字节 | 132,091 | 139,806 |
| Schema 累计字节 | 31,558 | 38,585 |
| 模型原提案字节 | 579 | 538 |

C1 提案少 **7.08%** 字节，完整决策 Journal 请求多 **5.84%**。分解及哈希见 [逐种子结果](offline/paired.json)。已测试满载、耗尽、工具磨损、同 tick 轮转争用、撞水、越界、错误字段、未知上一动作、社会动作隔离、provider 故障、Dream 和 checkpoint 恢复。原有历史演示回放仍是同一状态摘要。

## 历史自然预算

六条实际 30-tick 格式修正后轨迹和三条同 seed 42-tick 延长全部通过本地原生回放。延长不作为独立样本。旧 P0 的两个 30-tick 世界共 143 次 Wake，没有发生睡眠。用已成功动作的严格上一自主结算回推，仅有 9 条可用 Continue 表达的等价动作，4 次相同 gather，5 次 wait。此处没有假定历史模型会选择 Continue。其余历史 P1/P2 的强制睡眠由实际软预算触发，所有档案均无固定周期。没有基于这些数字推断自选长程价值。

## Gate 1：真实 Qwen 固定题

使用 `qwen3.7-flash`，日间 `thinking_budget: 128`，请求种子 42。12 道同题双臂共 24 次请求，全部 HTTP 200。两组均 12/12 语义匹配且成功结算。四道可延续题和八道不应延续题均答对，但 C1 在四道可延续题里 **0/4 选择 `continue`**，都重新提交原子动作。不能把零误续当成模型会评估延续条件的证据。

| 指标 | C0 | C1 |
|---|---:|---:|
| Provider 输入 tokens | 9,511 | 10,187 |
| Provider 输出 tokens（含推理） | 1,702 | 1,696 |
| 总 tokens | 11,213 | 11,883 |
| 原提案 JSON 字节 | 309 | 309 |

C1 总 tokens 增 **5.98%**，既未改善答题结果，也没有减少模型调用。固定题使用明确的一步目标，只验证这一模型和提示下的表现，不是自由行为或社会协作的估计。**Gate 2 没跑**，这批结果不足以为长程测试或默认启用提供依据。未更改 `main`。逐题账本、输入和回放保存在复现包。

[真实对照摘要](gate1-summary.json) · [历史计数与回放](natural-history.json) · [复验手册](runbook.md) · [测试日志](tests.log) · [复现包](repro-data.tar.gz)
