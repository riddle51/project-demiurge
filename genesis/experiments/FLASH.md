# Genesis G1 · 原生程序调用、结算与次轮理解

2026-12-26。基于 [Genesis b7d5d4f](https://github.com/riddle51/project-demiurge/commit/b7d5d4f574bbedde8b5f32a98dabe07461dff35c)。[首轮冻结代码与传输记录](https://github.com/riddle51/project-demiurge/commit/984ba73c762171a7ec5121c9c644f41a3b87269e)。本批只有一项新任务。没有重启历史预约、修改 Valley 或合并主线。

**最终状态**　[协调端原始脱敏日志](g1-coordinator.jsonl)确认使用 [395ef76](https://github.com/riddle51/project-demiurge/commit/395ef762d9a4cf33c5e0f87800ae809be5f6cd43) 取得一次 HTTP 200。原生协议、实体和函数外壳均正确，编译失败。没有实际动作、次轮理解或 Dream 回执。G1 已关闭，不补跑。两次研究端代理 403 是独立的连接失败，不进入模型分母。

## 首次真实回答与诊断

2026-12-26 13:01:23 UTC，qwen3.7-flash 返回 tool_calls。P=507，H=0，O=391，R=256，T=898。推理已含在 O 中，总生成上限 2048 未触及。此次 ¥0.0004142，已确认估算更新为 **¥0.22342780**。模型标识只见别名。日志保留源码与协议判定，没有原始网络响应，无法重新独立解析原生调用信封。

| 口径 | 结果 |
| --- | --- |
| G1 原合同 | 回执 1，协议 1/1，实体 1/1，外壳 1/1，编译 0/1，端到端 0/1 |
| 编译后的指标 | 可执行程序 0，坐标意图、真实结算、理解、首次记忆写入与留存均无分母 |
| 冻结解释器复核 | 第 14 行 `L14 需要 =，收到 +`。读完已声明的 tick 后，旧语法只接受赋值。模型使用明确禁用的 `tick++;` |
| 手写最小差异对照 | 仅改写为 `tick = tick + 1;`，两世界均通过。没有发现第二个阻断编译的因素 |
| 事后新语法对照 | 原始函数体一字不改，采用新增语法，得到与手写对照相同的指令和逐拍轨迹。此行不改变 G1 分数 |

空地上四拍 X 为 15、16、16、16，E 为 318、316、315、314。东邻有岩石时 X 始终 14，E 为 319、318、317、316，均无受阻尝试。模型保留无限循环，后两拍虽未移动，仍持续消耗时间片。四拍通过不代表长期节能。两条轨迹指纹为 `23f59a0a`、`a5275003`。用当前工作台导入[离线反事实存档](../examples/g1-syntax.json)，选择 rover-003，回到 T0 逐拍看进程。这是事后实验，G1 当时没有生成世界。

独立局部整数自增能以普通赋值表达。它是本次唯一新增语法，未增加端口。这个单例支持测试训练惯用法，不证明训练频率、其他模型的效果或某种宿主语言胜出。见 [G2 独立预注册](G2.md)。

## 研究端两次前置失败与当时的费用基数（早于协调端回执）

- [首次记录](flash-attempt-01.jsonl) 在独立无凭据检查后运行。收到协调端独立成功的 TLS 对照，确认首笔没有发往源站后，先将首笔记录固化，再做[一次独立尝试](flash-attempt-02.jsonl)。12:55:45 UTC，HTTPS 代理选中，未绕过代理。从预约到失败约 12 ms。urllib 没有暴露隧道响应中的策略头。该环境附加后只读且网络受限。不能把它解释成无效密钥、服务端模型错误或永久禁用。协调端的可达性不等价于本进程的可达性。旧离线 403 模拟和 12 月 11 日的断连不作为本次失败原因。
- 运行时由受限临时文件在进程内设置环境变量，子进程仅收 PATH。只读环境用内存装载同一分支源码运行 trial，封装为同一输入输出的 Node 子进程。日志在工具端捕获后存入分支。第 1 笔时间是记录时刻。普通 CLI 会先独占创建输出目录，每次发送前落盘并同步预约。禁止自动重发、重定向、直连、换域名或隐式修正。只有预约或可能已发而无回执时，停机保留未决。没有自动恢复入口。
- 沿用 [35 次真实成功记录](https://github.com/riddle51/project-demiurge/blob/research/context-cache-pareto-frontier-2026-12-08/reports/research/2026-12-08-context-cache-pareto-frontier/stage1-cache-attribution/continuation-2026-12-10/REPORT.md) 及[历史路由](https://github.com/riddle51/project-demiurge/blob/research/context-cache-pareto-frontier-2026-12-08/reports/research/2026-12-08-context-cache-pareto-frontier/stage1-cache-attribution/README.md) 的 maas.qianwenaiapi.com/compatible-mode/v1/chat/completions 与 qwen3.7-flash。接受原别名或 2026-07-15 快照，同次实验不混用。没有从别名推断本次实际版本。[千问模型与价格](https://platform.qianwenai.com/docs/models/qwen3-7-flash) · [地域和域名](https://platform.qianwenai.com/docs/developer-guides/getting-started/regions) · [兼容调用参数](https://platform.qianwenai.com/docs/api-reference/chat/openai-chat)。
- P 输入、H 其中缓存命中、O 总输出、R 其中推理，T=P+O。32K 档估价为 ((P−H)×0.20 + H×0.04 + O×0.80) / 10⁶ 元。R 不重复计价。单题最多四次，32,000 输入全未命中与各次总输出上限合计 ¥0.0370688。请求体 24,000 字节只是传输保护，不保证服务端分词数。逐次检查真实用量、档位与模型，异常停止。
- 按 [EVENT2 终账](https://github.com/riddle51/project-demiurge/blob/research/context-cache-pareto-frontier-2026-12-08/reports/research/2026-12-08-context-cache-pareto-frontier/dream-retention/EVENT2_RESULTS_2026-12-12.md)，研究端两次前置失败时累计估价 ¥0.22301360。协调端成功回执及更新后金额见上文。历史两笔未决风险 ¥3.6582912 单列。另留一笔在途 ¥1.8291456，加新批上界共 ¥5.7475192 风险覆盖。新批没有新增未决。该口径基于可核对的历史终账，不涵盖之后未提供的其他实验，不是账单。其他运行前必须核对更新后的累计与未决。
- [历史投影](flash-historical.json) 每行依次是槽位、回执模型、P、H、O、R、T、原估价和历史协议判定。取自[脱敏账本](https://github.com/riddle51/project-demiurge/blob/research/context-cache-pareto-frontier-2026-12-08/reports/research/2026-12-08-context-cache-pareto-frontier/stage1-cache-attribution/continuation-2026-12-10/ledger-redacted.jsonl)第 2–36 槽。重新通过新计费器逐条核对 P/H/O/R 合计 125289/62848/5208/4080，¥0.01916852 已含在历史累计中。历史协议 34/35，不对缺失的 S0/R1 首槽填零。

## 设计依据与可证伪条件

1. [旧 0.5B 原始记录](results.json) 16 次有 9 次达到 128 输出上限，10 次出现生成器声明，两类可重叠。达到上限不足以证明全部因截断失败。原合同 1 个编译成功、0 个行为通过。额外离线诊断仅识别完整具名无参生成器，4 份匹配。仅第 16 份剥去外壳后能通过编译，却连续向北走四步。原成绩不动。另有直接写 self.x、使用不支持的 for 及复制错误阈值等独立问题。不据此比较宿主语言。
2. [原生工具研究](https://github.com/riddle51/project-demiurge/blob/research/native-function-tool-2026-12-04/reports/research/2026-12-04-native-function-tool/README.md) 有 18/18 合法原生提案，仍发生严格意图错误。[SWI 配对研究](https://github.com/riddle51/project-demiurge/blob/research/semantic-world-interface-post-swm-2026-12-04/reports/research/2026-12-04-semantic-world-interface-post-swm/stage2-qwen/REPORT.md) 的 S1、S2 格式均为 7/8，预期 Kernel 结果分别 4/7、5/7。保留单调用、无冲突文本、拒绝重复键与越类型。保留真实 assistant 调用及 tool_call_id 配对。客体只看到自身可见输入，控制世界、判分和隐藏推理均不返回模型。
3. 在种子 42 的 rover-003 上执行一次 install。完整 function* main() 是本次唯一实盘包装，明确抽取函数体后交由受限解释器。手写同正文与完整外壳分别通过相同双世界 oracle，错包装拒绝，无自动重试。原地安装一次，跨四拍自主执行。空地 X 应为 15、16、16、16，Z 保持 19。另在东邻有岩石的隔离世界复跑同一程序，X 应为 14，禁止任何撞墙尝试。检查能量守恒、故障、预算和存档重放。手写解终态 E=315。无条件移动的反例坐标正确却有受阻事件，结算判错。
4. 次轮收到实际世界 T4 的局部观察，报告成功步数与剩余能量。参照历史 Wake 128/256，编程用 256，读回用 128，均独立设总生成上限 2048。没有 reasoning_effort。字段合法、引用正确、包装、编译、坐标意图、结算与次轮理解独立记录。坐标只代理意图。上述任务是外部测量，不注入人格或奖赏。安装是研究入口的显式命令，推理消耗未换算成世界 E。
5. [Dream 诊断](https://github.com/riddle51/project-demiurge/blob/research/semantic-world-interface-post-swm-2026-12-04/reports/research/2026-12-04-semantic-world-interface-post-swm/stage1-qwen/dream-diagnostic/README.md) 记录了 400 参数兼容问题，取消 low 后 1024 总输出也可能全部被推理消耗。沿用[最终默认验证](https://github.com/riddle51/project-demiurge/blob/research/semantic-world-interface-post-swm-2026-12-04/reports/research/2026-12-04-semantic-world-interface-post-swm/dream-default-validation/README.md) 的无显式思考参数、8192 总输出与 JSON 字符串 1024 字节。只有主动选择 sleep 才调用实际压缩，丢弃旧消息后下一轮只收到记忆与当前观察，世界进程不重置。该短任务最多一次压缩，不声称完成自然长期睡眠或独立多轮语义验证。历史 EVENT2 首轮完整写入 0/2，后继留存无分母。后续需独立盲评首写、连续保留、遗漏和矛盾，既不把格式合法当成语义正确，也不为提高留存率诱导记忆选择。

## 复现

仓库根目录使用 Python 3.11+ 和 Node.js 22+。仅离线复核 G1，不重发任何请求。

```sh
node --test genesis/tests/postfix.test.cjs
python3 -B genesis/experiments/test_flash.py
```

成功通过编译后，world.json 可在 [Genesis](../index.html) 导入，点击回放校验。journal.jsonl 收录用量、协议结果、受限程序、轨迹和结构化答复。仅用合成场景，公开前仍须人工审阅。CI 只跑离线合同与手写存档导入，不调用模型。

来源关系见 [REFERENCES](../../REFERENCES.md)。Adapted from SWI_NATIVE_G1 与 DREAM_G1 的单调用门禁、消息配对和压缩约束，目的是把旧协议失败与新程序失败分开。Compared against CACHE_G1 的真实历史费用。新增生成器包装、双世界 oracle、次轮理解及传输记录代码为本项目自行实现，未复制外部项目代码。
