# 复验入口

基线 `ced907259f13ec533570decd981e8b71e56e1fa0`。以下从独立检出运行，全部无需真实 provider。

```sh
python -B -m unittest discover -s tests
python -B -m demiurge replay --input runs/demo/trace.json
python -B -m tools.foveated_experiment --out /tmp/foveated-diagnostic
python -B -m tools.foveated_history --calibration-trace reports/action-time/t0-traces/7-t0.json.gz
python -B -m tools.foveated_history --bundle /path/to/demiurge-creature-action-study.zip --lock reports/research/2026-12-03-foveated-perception/history-calibration-lock.json
```

旧 Valley 原始归档 Library ID `previous_valley_archive`。F4 未执行。本轮刻意只替换当前 Wake 表达，未执行持久 Context、Dream 投影或阈值跳过。

## 授权 Qwen 最小对照

先用上一轮 `reports/dynamic/runbook.md` 的既有 A0/A1 runner 补三组真实门禁，保留相同 day/Dream 配置，与历史高频 Dream 单列。Stage 2 理解题在通过门禁后由获授权执行者运行。将 `PRIOR_QWEN_TOOLS` 指向此前使用的授权 runner tools 目录，以该入口原有 stdin 方式提供凭据。

```sh
PYTHONPATH="$PWD:$PRIOR_QWEN_TOOLS" python -B -m tools.foveated_experiment --out /path/to/new-study --live
```

24 个固定题覆盖焦点数量、外围数量、主动 observe 恢复选择和 Unicode 原文。F1/F3 都使用 240 B，F0 无损。答案同时标记世界参考与呈现出来的数量，避免把正确承认未知计作幻觉。该入口已用注入离线传输跑完全部题目。输出只保留分组、用量、响应、HTTP 与费用相关元数据。Stage 3 自选 focus 与真实世界 pilot 未运行。
