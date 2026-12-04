# SWI 复现

源码补丁从本地受审 `a25a96dfceb1ebd71bc94c6d3892f674ebf8cffc` 应用。若只有远端研究归档，先在 `8855fbd336f6b9ff4528eee0c89554fb79322e28` 复用上一轮 Native 复现补丁及其 `reports/research/2026-12-04-native-function-tool/cards-t0.json`，再叠本轮 `source.patch`。两个研究包均未改变生产默认。

```sh
python -B -m unittest discover -s tests
python -B -m tools.swi_study --out /tmp/demiurge-swi
gzip -dc /tmp/demiurge-swi/7-B3.trace.json.gz > /tmp/demiurge-swi-b3.json
python -B -m demiurge replay --input /tmp/demiurge-swi-b3.json
```

`python -m demiurge run --scenario path --providers path --out path` 是实际入口。B0 使用默认文本；B1 的 `decision_transport` 为 `native_function`；B2/B3 额外添加 `"swi":"B2"` 或 `"swi":"B3"`。程序需要获准的 Resident 配置，Dream 仍是文本。不使用诊断强制周期。快照与本轮研究日志是研究者数据。

历史重渲染用 `python -B -m tools.swi_study --out /tmp/demiurge-swi-history --historical PATH`，重复参数添加既有 P0-7/P0-23 30 tick 与 P0-7 42 tick 的实际录制。旧文件可以用相同 Runtime provider-free replay；缓存和 token 不做替代估算。

## 有授权时的在线入口

将获准凭据经 stdin 传给以下命令，选择相同输出目录和授权硬上限。凭据不写入日志或参数。

```sh
python -B -m tools.swi_online --out "$SWI_RESULTS" --phase protocol --max-attempts 48
python -B -m tools.swi_online --out "$SWI_RESULTS" --phase paired --max-attempts 48
```

1. 协议固定链逐臂做越界移动拒绝、等待、显式睡眠、Dream、观察、等待。末两项是真正独立 Wake。日间 Qwen thinking budget 128，Dream 低强度，决策 max completion 500、temperature 0、seed 42、auto tools、并行关闭。无需额外总结轮次。阶段成功后才生成 `protocol-passed.json`。
2. 配对清单是同类石料、异类木料、给 Bo、原文说给 Bo、读取当前纸条、原文写纸条、选择 craft 材料、尝试越距给 Bo。任务不给内部或语义 ID。比较 canonical 动作、目标、真实即时 Kernel 结果和是否入队。连续反馈及 Dream 后回传由阶段一验证协议，复杂跨 Dream 身份能力暂留后续。当前入口是探索性小样本。
3. 查看 `live.jsonl` 和两个阶段摘要。一次真实请求编号对应一次 HTTP 尝试。重试被关闭，Dream 亦计数。停止条件在 `decision.md`。如 `in-flight.json` 存在或某阶段中途结束，先在同一授权侧结清尝试，不新建目录重跑。若发现对历史 reasoning 的要求，停止并保留协议失败记录。

从公开基线重建时，检出 `ca05ab12438f45962bb5a00ce7d25be104bda97a`。按顺序应用 [Selective Context Persistence](https://github.com/riddle51/project-demiurge/tree/research/selective-context-persistence-2026-12-03/reports/research/2026-12-03-selective-context-persistence/) 归档内的 `implementation.patch`、[Native Function Tool](https://github.com/riddle51/project-demiurge/tree/research/native-function-tool-2026-12-04/reports/research/2026-12-04-native-function-tool/) 归档内的 `source.patch`，再应用本页复现包的 `source.patch`。把两个后续归档的 `reports/` 分别解到检出根目录。
