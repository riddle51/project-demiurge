# SWM 命名消融：真实 Qwen 在格式门槛提前结束

在已批准的 36 次尝试上限内，按冻结 deck 的循环顺序逐题运行。使用 qwen3.7-flash、seed 42、temperature 0、日间 thinking budget 128、max completion 500、Text JSON object。**实际 2 次 HTTP 尝试，两次均 200，无重试。剩余 34 次未发出。**

| 次序 | 格式 | 冻结题 | 结果 | 输入 / 输出 tokens |
|---:|---|---|---|---:|
| 1 | N0：带类别前缀的 snake_case（R1） | recognition | 精确返回 ID、类别和类型 | 1,212 / 171 |
| 2 | N1：带类别前缀的 kebab-case | similar_items | 把动作名包成顶层键，缺少必需的顶层 kind；触发提前停止 | 1,182 / 163 |

这两次是不同题，没有完整同题配对。不能据此判断分隔符、类别前缀或者驼峰的 token 效率或识别率。第二个返回把动作写成 `{"take":{"item":"…"}}`，而非 `{"kind":"take","item":"…"}`。离线事后核对确认嵌套的 ID 字符串正是题目目标，但格式不符合动作契约，因此没有执行世界动作。不重试、不自动修复输出、不更改同一批提示。至此保留现行 R1 作为工程默认，不把它称为线上赢家。

若另开实验，先用不参与计分的格式 smoke 锁定带顶层 kind 的共用动作示例，再冻结新牌组，优先做三种带前缀格式的同题比较。把格式失败和目标识别失败分开报告，不将本轮两个请求并入新样本。未调用 Dream、Demiurge 或 SWI，未修改 main。

## 复验

[逐次日志](live.jsonl) · [配对和用量汇总](summary.json) · [运行元数据](run.json)

将 run.py 与 summarize.py 下载到独立目录。源码需为该研究父目录中的 SWM 待审版本，deck 来自其复现包 evidence/naming-deck.json。run.py 只发送冻结 case 的两个消息，不发送 oracle 或整套 deck。仅在另获授权时通过标准输入提供凭据；原结果目录不得重跑。只重算报告无需凭据：`python summarize.py DIRECTORY_WITH_LIVE_JSONL`。
