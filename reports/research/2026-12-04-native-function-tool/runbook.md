# Native Function Tool 复现

基线 `8855fbd336f6b9ff4528eee0c89554fb79322e28`。在独立副本应用归档的 `source.patch`，并把归档里的 `reports/` 放到项目根目录，或直接使用受审研究分支。Python 3.11+，标准库即可。

```bash
python -B -m unittest discover -s tests
python -B -m tools.native_function_study --out /tmp/demiurge-native-offline
gzip -dc /tmp/demiurge-native-offline/7-N1.trace.json.gz > /tmp/demiurge-native-replay.json
python -B -m demiurge replay --input /tmp/demiurge-native-replay.json
```

`offline/` 保留六条可原生重放轨迹、全量 Schema、36 个冻结请求体及其 SHA-256、每臂 UTF-8 字节和预算记录。`historical-t0-reconstruction.json` 保留历史源重构核对，不作为新在线记录。采用 Native Runtime 的独立试验时，scenario 的 `decision_transport` 设为 `native_function`，使用原生配置入口 `python -m demiurge run --scenario ... --providers ...`。必须显式配置 Resident Endpoint，Dream 保持已有文本配置。本轮只用替代传输验证完整 CLI 入口；不要拿这条 CLI 绕开下述有界单题计划。

## 由父线程执行的真实 Qwen 单题验证

执行前核对已授权渠道仍是历史 Qwen OpenAI-compatible Chat Completions endpoint，接受模型 `qwen3.7-flash` 的相同配置。以下命令逐次从已授权 stdin 接收凭据。不要将凭据放在命令参数、结果文件或 Git 中。选择同一个输出目录及一个累计授权上限，两条命令均使用它。

```bash
python -B -m tools.native_function_study --out "$DEMIURGE_NATIVE_OUT" --phase smoke --max-attempts 40
python -B -m tools.native_function_study --out "$DEMIURGE_NATIVE_OUT" --phase paired --max-attempts 40
```

1. N1 smoke 顺序为 observe、move、speak、wait。四题通过才继续。已保存的 smoke 计入 N1 全题，hash 一致时自动复用。两条命令也可直接用 `paired` 一次运行，它仍先执行同一 smoke 门禁。
2. 其余阶段按题填齐缺失的 T0 和 N1。四道拒绝题必须忍受正确的拒绝，不换目标或改做其余动作。分别查看真实 HTTP、单调用率、参数/目标匹配、结算、Pair difference 和 token。对各个 usage 字段单独记录缺失，reasoning 若计入 completion 则不二次相加。延迟汇总中位数与范围。成功的 OpenAI-compatible HTTP envelope 记录为 200；HTTP 错误保留返回状态。
3. 出现 provider/协议失败、smoke 不通过、任组两次严格错误、拒绝题实际产生意外世界效果或用尽额度即停。程序不重试、不退回至 JSON content、不改 `parallel_tool_calls`、thinking 或模型。中断遗留 `in-flight.json` 时，先查授权侧实际尝试，再决定如何结清；不得另建输出目录重置限额。
4. `live.jsonl` 保存逐题安全结构化输出、finish reason/调用次数、规范动作、物理结果、请求哈希、用量和延迟。只保留有限的错误类别/字段提示，不保存完整错误正文和隐藏推理。`paired.json` 以同题匹配统计。没有当前渠道账单时，仅报告 tokens。N1 smoke 和后续单题没有额外摘要、Dream 或模型裁定；冻结题的物理评分使用本地 Kernel。
5. Stage 2 短链未获本轮授权，入口未自动触发。若另获授权，只做同初态 T0/N1 的最多三种短链，检查后续独立 Wake 和 Dream 后能否继续使用原生工具；若服务必须重发标准 assistant/tool 历史，停止并单列兼容性条件。

## 在公开基线上重建

检出公开仓库 `ca05ab12438f45962bb5a00ce7d25be104bda97a`，应用 [Selective Context Persistence 归档](https://github.com/riddle51/project-demiurge/tree/research/selective-context-persistence-2026-12-03/reports/research/2026-12-03-selective-context-persistence/) 的 `implementation.patch`，再应用本页复现包的 `source.patch`。包内的冻结输入不含 API 凭据。独立测试日志见 `repro-tests.log`。

本次真实单题结果见同目录 `live.jsonl` 和 `paired.json`：36 个独立请求完整配对，最后一道触发 N1 第二次严格错误。未启动在线短链。
