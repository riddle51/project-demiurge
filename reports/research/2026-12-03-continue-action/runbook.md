# Continue 复验入口

基线 `8855fbd336f6b9ff4528eee0c89554fb79322e28`。从独立研究检出运行：

```sh
python -B -m unittest discover -s tests
python -B -m demiurge replay --input runs/demo/trace.json
python -B -m tools.continue_study --out /tmp/continue-gate0
python -B -m tools.continue_history /path/to/natural-valley-format/*/trace.json /path/to/natural-extension/*/trace.json
```

历史数据来自上一轮 `research/natural-dream-live-2026-12-03`。本包保留派生数据和固定脚本轨迹，旧真实服务请求仍留在原实验归档。

## 授权 Gate 1

在当前检出中，`NATURAL_DREAM_TOOLS` 指向上一轮正式格式修正后的 `online/tools`，从原有 stdin 授权入口提供凭据。以新输出目录执行一次 12 个同场景对照共 24 请求，不使用世界长程 runner。

```sh
PYTHONPATH="$PWD:$NATURAL_DREAM_TOOLS" python -B -m tools.continue_study --out /path/to/continue-gate1 --live
```

模型、日间思考强度及请求 seed 复用已有 Qwen adapter。输出每组保留真实 usage、HTTP、合法形状、语义匹配、既有物理结算和生成字节。Gate 1 已运行一次，共 24 个真实请求；由于 C1 未被采用，不进入 Gate 2。对上一轮实际自然 runner 的 `natural-runner.patch` 已做过 C0/C1 离线传输验证，提供将来经用户授权的小规模探索入口。**本轮未运行真实长程或批量世界。**

## 从公开归档复现

1. 检出公开仓库 `ca05ab12438f45962bb5a00ce7d25be104bda97a`。
2. 解开 [Selective Context Persistence 归档](https://github.com/riddle51/project-demiurge/tree/research/selective-context-persistence-2026-12-03/reports/research/2026-12-03-selective-context-persistence/) 并应用其中的 `implementation.patch`。
3. 解开本页 `repro-data.tar.gz`，在仓库根目录应用该包的 `implementation.patch`。独立复现验证见包内 `repro-tests.log`；原生回放数据在 `offline/`。
4. 复核真实固定题结果无需模型调用：`python summarize_gate1.py gate1/live.jsonl`，逐题原始输入在 `gate1/cards.json`。如重做真实请求，上述 `NATURAL_DREAM_TOOLS` 的 adapter 也保存在 [自然 Dream 归档](https://github.com/riddle51/project-demiurge/tree/research/natural-dream-live-2026-12-03/reports/research/2026-12-03-natural-dream-live/) 的 `tools/qwen.py`。本轮使用包内 `continue_study_guarded.py`，它仅额外在首次非 200 响应时停止。
