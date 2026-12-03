# 选择性 Context 持久化研究裁定

**保持生产默认。P2 可以作为选择性写入研究原型。稀疏与密集场景的成本方向相反，当前结果不足以推广；Sleep/Dream 维持现状。**

经本任务的授权 Library 入口读取项目文件夹版报告 全部 77 行。隔离检出从 `b655c3262e5148f4f51e944f57913d59fc806190` 开始。旧报告、源码、固定夹具和有真实用量的 Valley 六轨迹均可在附接工作区核对。

## 记录、权限和 Schema

- Kernel 的 world、逐 tick events 和实际原子结算属于物理层。Runtime 中每个 Creature 的 `prefix`、`dream`、`messages` 是主体认知。收件箱、延迟反馈和有界注意状态是运行数据。研究 trace 的 frames、calls 和完整授权感官样本是审计资产。Journal 的原生请求记录有摘要及 provider 返回。研究者可以通过原生 replay 重建已送请求。主体没有读取 Archive 的途径。
- 原生 `plan → journal.invoke → TextResidentProvider.decide` 每次带当次完整 `tool_schema`，包含 14 个原子行动。A1 压的是观察历史。F3 个别提示和 active focus 随请求变化，但 Schema 仍完整重发。普通 Dream 发送上次 Dream、epoch messages 和预算，没有行动 Schema。历史 Qwen 六轨迹外发日志也验证了 300/300 Wake 有 14 行动全集、132/132 Dream 无行动全集。旧 runner 的近反馈、anchored Dream 片段与原生完整 Context 另计。
- P1 先持久化原 A1 再投影当前。P2 在 `fits_epoch` 和追加前形成一次 F3 选择性观察。P2 本轮使用完整的**选择性行**，避免向模型发送引用缺失原始字段的差量。小于预算的省略和最低块溢出使用既有标记，硬预算触发原有安全路径，P2 没有未经记录的全量回退。
- P2 另存上一合法样本的对象通道用于 C 变化检测。它有原决策硬预算上界，只存一帧、成功 Dream 即清除，在 checkpoint 的研究运行状态中独立于认知字段。其 ID 不能直接用于 focus 授权。授权只能来自实际交付的可见行、捕获、消息或主动查询结果。主动 observe/inspect 和合法结算的反馈仍原样交付，因而 P2 的 Dream 仍可看到 Creature 主动获得的完整反馈。

## 睡眠因果归因

在回放时重新执行原 Runtime 条件，并逐项记录同一次选择成立的条件。六条历史 60-tick 真实 Valley 中有 **150 次仅由实验 `cycle_due` 触发的强制 sleep**，无一次同时命中 soft limit 或 hard reserve。其余模型选择为 wait 156、gather 79、read 57、move 8，自选 sleep 为 0。132 次完成物理恢复并成功 Dream，18 次睡眠在尾部未完成。每次启动前都有 2 次 epoch 观察，150 次疲劳范围 3–5。该数据反映刻意提高 Dream 压力的实验模板。

`do_wait` 仅消耗既有等待时长。Kernel 的 fatigue 在活体每 tick 递增，sleep 到期先恢复疲劳。当次 Runtime 再依显式 sleep 完成事件发起 Dream，恢复与调用可分别观察。疲劳在这些路径上不强制睡眠或封锁行动。Budget soft/hard、待交付塞不下、compact 重试是各自独立的 Runtime 触发来源。等待比例无法解释主体为何选择等待。

独立脚本在每个种子开场自选 sleep 三次，之后选择 wait。只移除 `dream_every_decisions=2`，保持身体、时长、预算不动，seed 7 从 24 次周期强制 sleep 变为 3 次 soft-limit sleep，自选仍为三次。这是脚本机制对照，无法估计真实自然睡眠频率。

## P0 / P1 / P2

三个种子、两档上限、稀疏和密集两个固定感知场景共 36 条原生回放。每个相同场景种子的三臂原子结算、世界 hash 和调用计数一致。以下是 seed 7、276 B、18 ticks，每组 24 Wake/6 Dream。

| 场景与臂 | Wake Journal B | Dream Journal B | 尾端持久消息 B | 研究 frames B |
| --- | ---: | ---: | ---: | ---: |
| 稀疏 P0 | 62,931 | 10,389 | 3,183 | 45,351 |
| 稀疏 P1 | 73,366 | 10,389 | 3,183 | 57,586 |
| 稀疏 P2 | 73,776 | 13,541 | 4,037 | 53,478 |
| 密集 P0 | 103,842 | 19,083 | 6,199 | 90,247 |
| 密集 P1 | 92,150 | 19,083 | 6,199 | 102,193 |
| 密集 P2 | 78,053 | 15,184 | 4,643 | 98,085 |

相对 P0，P2 总请求字节稀疏 **+19.09%**，密集 **−24.15%**。这些是 Journal 字节。P1 与 P2 的 24 次完整 Schema 均为 37,008 B，P0 为 24,432 B。稀疏固定夹具中 P2 Dream 的自动观察 18 条全部为选择性行，原生研究 frames 仍存原始样本。

另外在密集脚本去掉固定 Dream 周期，单列 seed 7、60 ticks：P0/P1 各有 180 Wake、0 Dream，P2 有 165 Wake、3 次由软预算触发的 Dream。如果背景稳定且长期不换 epoch，完整的选择性行可能不如 A1 差量紧凑。不能把调度不同的三臂视为同调用边界，也不能以密集固定周期的字节下降推断线上收益。

## 未验证与下一门禁

本轮无新增 Qwen 调用。实际 token、模型理解、主动查询与探索代价、任务/社会表现均未比较。现有证据支持保留 P2 机制和反例，优先补既有 A0/A1 与理解题门禁。若后续运行 P2，保持原 authorized adapter 设置和同场景周期，强制 Dream 对照与自然预算分别记录。

[逐次历史睡眠](historical-sleep.json) · [P0/P1/P2 对照](paired/persistence.json) · [独立睡眠对照](paired/sleep-control.json) · [自然预算反例](paired/natural-budget.json) · [复验手册](runbook.md)
