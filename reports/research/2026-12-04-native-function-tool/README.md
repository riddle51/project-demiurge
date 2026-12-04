# Project Demiurge 原生 Function Tool 消融

**裁定：保留 T0。原生函数调用在当前 Qwen 渠道兼容，但这批题的严格正确数没有提升，总 tokens 达 2.25 倍。** 机制等价和 18 道配对题已完成；未做在线短链。

源码基线 `8855fbd336f6b9ff4528eee0c89554fb79322e28`，未叠加组合或 Continue 补丁。历史自然运行和工具组合单独报告。没有可配对的 K1 记录，本轮不新增 K1 调用。

## 受控比较

T0 原样复现 18 题的文本 Schema、JSON content、例子、系统提示和原模型控制字段。N1 去除 T0 文本 Schema 和 JSON `response_format`，在工具字段呈现相同 14 个原子动作及同等覆盖的 14 个语法例子。两臂保持冻结局部观测、任务语义、模型、渠道、seed 42、temperature 0、thinking budget 128、max completion 500。N1 使用 `tool_choice:auto`、`parallel_tool_calls:false`，未设置 strict。函数参数名与原子协议一致，`kind` 来自函数名。对比包含传输、Schema 表达和必要的提示变化。单凭此对比无法识别训练先验、模板、示例或参数约束各自贡献。

原生未改变 Kernel。函数调用进入原子 validator，之后仍经原 Kernel 的接触、许可、动态状态和能力校验。错误目标的 JSON 可能合法且结算成功，判分因此分别记录参数合法、期望动作和目标匹配、Kernel 结果及意外效果。拒绝题要求提交指定原子动作并得到指定拒绝；在拒绝题改选可执行的赠予、移动、读信、交流或其他测试可观测效应会触发停组。此次测试中的 craft 即时结果表示开始制造，完成事件单独在离线轨迹检查。

N1 每次 Wake 发送 system 和 user 两条消息，向模型呈现原有授权 Action/Feedback，仍用文本 Dream。只允许一个结构合法的 function call；结束原因接收 `tool_calls` 或 `stop`，普通 content 仅容许空值或空白。零调用、多调用、冲突内容、重复键、未知函数、越类型和多余参数均进入现有失败路径。研究 Journal 的原生结构不进 Creature 历史，不保存隐藏 reasoning。Runtime 预算包含序列化的 native tools、系统内容与授权历史。原始 T0 的预算代理照旧。真实渠道已通过单题 thinking + tools 验证，后续独立 Wake 和 Dream 仍未实测。文档的能力列表是兼容性先验。[Qwen3.7-Flash](https://platform.qianwenai.com/docs/models/qwen3-7-flash) · [Qwen Function Calling](https://platform.qianwenai.com/docs/developer-guides/tool-calling/function-calling)

## 可验证的离线结果

- 三个种子 7、23、42，各有一对 30 tick 的 T0/N1 固定意图轨迹。六条通过原生 replay，每个种子两臂世界哈希与物理结算事件哈希一致。完整逐轨回放仍核对各臂的 Journal、可见历史和预算计量。每臂每种子有 80 次决定、1 次脚本 Dream、1 次夹具 Demiurge。覆盖同 tick 争用、耗尽、Unicode 原文、显式睡眠、唤醒和制造完成。另测容量、远距读、跨距赠予、checkpoint、第二次 Wake 和 Dream 后独立 Native Wake。
- 配置入口 `demiurge run` 经替代传输实际执行并通过 `demiurge replay`。恶意文字留在授权的 user 历史中，返回获取私有物品的提议仍经 Kernel 拒绝。独立复核回放了全部六条，并指出嵌套反馈测试误判与 T0 指数溢出导致日志无法写入的问题，已修复并加入回归。
- 既有真实 P0-7 和 P0-23 两条自然 Dream 轨迹仍能回放。它们用于证明默认兼容。历史 T0 18 道题的冻结哈希和实际记录的请求体长度逐题匹配，从旧 runner 重建的 HTTP body 与本轮 T0 逐字节相同。历史实际日志缺少请求体哈希、endpoint、模型和采样字段，设置由旧 runner 重建。因此本轮在线默认重跑 T0。历史成绩是 17/18 正确、20,352 tokens，失败为大小写错误且 Kernel 确实拒绝。它们不计入本轮数据。[原子工具组合历史报告](https://github.com/riddle51/project-demiurge/tree/research/atomic-tool-combination-2026-12-03/reports/research/2026-12-03-atomic-tool-combination/)

冻结小题按 18 题统计中位数字节。T0 的 Schema 已含示例，列出的示例数字不能再加一次。

| 字节口径 | T0 | N1 |
| --- | ---: | ---: |
| 完整 HTTP 请求体 | 3,453 | 7,481 |
| 系统指令 | 163 | 115 |
| 文本 Schema 或完整原生 tools | 1,430 | 4,628 |
| 语法示例 | 742 | 958 |

N1 冻结请求体中位数增加 116.7%。Runtime 固定意图的替代传输是独立统计，每臂决定请求体累计为 737,559 和 1,017,479 字节，后者增加 38.0%；两臂历史序列化均为 549,962 字节，Dream 请求均为 11,569。不同序列化的 Runtime 预算峰值分别为 13,438、19,659 字节。原有 Runtime 文本适配器的 HTTP 体只带模型和消息，N1 HTTP 体还带固定 Qwen 控制字段，因此 Runtime wire 统计包含少量该项差异。单题比较严格配对控制字段。两路统计都包含工具定义，均未换算为 token。

## Stage 1：真实 Qwen 同题比较

`qwen3.7-flash` 在原渠道接受 thinking budget 128、`tool_choice:auto` 与 `parallel_tool_calls:false`。N1 的 4 道 smoke 4/4，照冻结顺序补齐全部 18 对。36 次 HTTP 尝试均为 200，无重试。两臂参数解析后均为 18/18 合法原子提案；N1 每题恰好一个原生函数调用，18 次结束原因为 `tool_calls`。四道拒绝题在两臂均无意外世界效果。N1 的第二道严格错题出现在最后一题，程序按预设门槛停下，全部配对已齐。

| 指标 | T0 文本 JSON | N1 原生函数 |
|---|---:|---:|
| 严格正确 | 17/18 | 16/18 |
| Kernel 成功（另有四道预期拒绝） | 14/18 | 14/18 |
| 输入 tokens | 17,439 | 42,873 |
| 其中报告为缓存命中 | 0 | 30,464 |
| 输出 tokens（含推理） | 2,793 | 2,688 |
| 总 tokens | 20,232 | 45,561 |
| 总 tokens / 严格正确题 | 1,190.1 | 2,847.6 |
| HTTP 延迟中位数 | 5.065 s | 4.655 s |
| HTTP 延迟范围 | 3.429–25.019 s | 4.258–10.035 s |

两臂共同把 `cai` 写成 `Cai`，Kernel 都拒绝，没有移交。N1 还在 craft 的自由文本 intent 尾部多加句号；函数、材料、步骤和即时物理结果都相同，但没有通过预先冻结的逐字段判分。若单看原子类别、目标与本题即时结算，未见 N1 的能力改善；一个标点也不足以证明更差的世界行为。不能用这批小样本判断长期 Creature 行为。

原生增加的主要是输入 tokens。**2.25 倍是总 token，不是费用倍数**：N1 有 30,464 个输入 tokens 被服务标为缓存命中；无该批实际账单，本次不按猜测费率折算。延迟统计受固定顺序、缓存及抖动影响，不能把中位数差值归因给传输。未运行在线短链、Dream 后继续或自然触发频次。没有新增生产机制、默认配置或主分支改动。独立重建后再次通过 131 项测试。

[逐题在线日志](live.jsonl) · [配对汇总](paired.json) · [复现说明](runbook.md) · [离线包](repro-data.tar.gz)
