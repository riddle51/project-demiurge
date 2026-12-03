# 动态焦点在固定历史 Valley 感官流上的影子对照

## 证据边界

本轮证据以 `c26f97b` 的 Attention 基线为起点。本地 `attention-public` 的 A0/A1 轨迹是三个配对种子的 18-tick 固定意图离线对照，其裁定明确记载未进行新模型调用。该包中的真实用量来自更早的 T0/A+Syntax Valley 与 Hybrid 诊断归档。A0/A1 的 Qwen 夹具此前通过离线传输自验。这里没有把旧用量当作 A0/A1 或动态焦点的真实用量。

本报告复用 [前轮 Valley 研究归档](https://github.com/riddle51/project-demiurge/tree/research/creature-action-time-2026-12-03/reports/research/2026-12-03-creature-action-time) 的六条既有 Valley 原生轨迹，三个配对世界种子，每次 60 ticks。300 次 Wake 与 132 次 Dream 由原生 replay 验证，历史外部日志按 tick、creature、角色全部唯一匹配。历史 Wake 为 277,233 输入、42,641 完成 tokens，Dream 为 12,286 输入、97,371 完成 tokens。它们表示当时的 Qwen 运行，采用诊断配置，每两次决定触发强制 Dream。

## 固定影子实验

- 每条轨迹以相同 creature 局部观察、已送达反馈和原有 Dream 成功边界推进 S、D、C。每次成功 Dream 重建影子状态。
- 在每个 epoch 的首次原生 Wake 之后，D、C 同时收到一条预先声明的 watch。选择器为 `resource:wood`、`event:any`、`ttl_ticks:12`，从下一世界 tick 起生效，到期 tick 仍有效。watch 由影子夹具提供，历史模型输出从未包含它。
- S 使用原注意阈值 3。D、C 对匹配且发生变化的可见候选使用阈值 2。原激活阈值 6 保持相同。C 另捕获授权期中与选择器匹配的局部进入、离开或变化，按本地观察计算，离开视野只表示后续快照没看到。每次采样最多 24 条或 4,096 规范 ASCII JSON 字节。结果未作为新的 Context 输入。
- byte 指标使用同一个紧凑 UTF-8 JSON 影子对象，含 `tick`、标明有选择的 `selective`、普通晋升、必保条目和非空 captures。不存在 capture 时省略该字段。这个对象不包括原模型请求、声明状态、Schema 或持久 Context，不与真实用量相加。

| 种子 | 历史协议 | watch 期间 wood 局部数量变化 | S/D 影子输入 B | C 影子输入 B | C 捕获中静态 S 未晋升 |
| --- | --- | ---: | ---: | ---: | ---: |
| 7 | A+Syntax | 1 | 5,863 | 5,977 | 1 |
| 7 | T0 | 1 | 5,539 | 5,653 | 1 |
| 23 | A+Syntax | 3 | 5,467 | 5,809 | 3 |
| 23 | T0 | 3 | 5,791 | 6,133 | 3 |
| 42 | A+Syntax | 4 | 5,575 | 6,029 | 4 |
| 42 | T0 | 3 | 5,467 | 5,807 | 3 |
| 合计 | | 15 | 33,702 | 35,408 | 15 |

每臂共 300 个 Wake 采样，150 个边界有必保反馈，必保反馈均原样保留。每臂都出现 7 条相同的普通晋升，150 次模拟激活条件成立。成立的条件全部同时有必保项，D/C 没有新增或减掉激活条件。D 的阈值偏置在这批样本中没有新增晋升。C 捕获了 15/15 个 watch 内局部木材数量变化，均未出现在同一边界 S 的普通晋升里，且无溢出。增量是 1,706 影子字节（+5.06%）。另外 D/C 各有 150 条固定声明，其列表编码累计 10,200 B。该值只作为模拟声明输出的独立成本。

这批固定轨迹没有社交投递或危险触发，watch 内没有观察到 wood 进入/离开视野。结果只给出额外显式记录和成本，无法判断局部变化的任务价值、社会效果、实际调用收益或真实 token。历史 300 次 Wake 从未跳过。15 个局部数量变化在每个种子都出现，不足以推断更自然的 Dream 周期或模型自设 watch 下同样有效。

## 复验

```sh
python -B -m tools.dynamic_history --bundle /path/to/demiurge-creature-action-study.zip
```

[逐种子和逐 Wake 数据](history-valley.json)
