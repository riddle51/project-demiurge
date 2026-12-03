# 可复验入口

基线 `4bc03fa`。在独立 checkout 根目录执行，以下离线命令不访问 provider。

```sh
python -B -m unittest discover -s tests
python -B -m demiurge replay --input runs/demo/trace.json
python -B -m tools.attention_experiment --out reports/attention
python -B -m tools.attention_thresholds ../demiurge-hybrid-live/online/three-creature-diagnostic/*/trace.json
python -B -m tools.attention_shadow --valley-bundle /path/to/demiurge-creature-action-study.zip --live-hybrid ../demiurge-hybrid-live/online/three-creature-diagnostic --offline-control ../demiurge-hybrid-live/offline-control/offline
```

历史 Valley 包的 Library ID 为 （前轮研究归档）。历史 Hybrid 诊断来自 `research/hybrid-three-creature-live-2026-12-03`。逐次产物只保存计量数据和可见字段分类；原始服务记录保存在先前归档。

## 最小授权 Qwen 对照

在上一轮实际 Hybrid runner 的独立副本执行。令 `DEMIURGE_ATTENTION` 为本轮 checkout 的绝对路径。模型、推理、采样与 anchored Dream 输出选择沿用旧入口。为了真实测试表示，A0/A1 都发送各自 Wake 和 Dream 的 epoch 数据，而非旧 runner 的近反馈片段。这个输入范围变化匹配两臂，各自与旧历史协议仍须单列。原生 configured adapter 也可直接使用 `valley-A0.json` 与 `valley-A1.json`。

```sh
git apply --check "$DEMIURGE_ATTENTION/reports/attention/qwen-attention.patch"
git apply "$DEMIURGE_ATTENTION/reports/attention/qwen-attention.patch"
cd online
PYTHONPATH="$DEMIURGE_ATTENTION:$PWD/tools" python -B tools/lai_world.py fresh-attention-7 --panel valley --seed 7 --arm A0 --arm A1 --ticks 12 --day-cap 48 --dream-cap 25
```

授权执行者使用此前 stdin 凭据入口。最小 seed 7 自验后，用新目录和种子 7、23、42 执行相同 60-tick 设置，固定世界时间。另给同样的日间与 Dream 调用上限和足够 horizon 比较固定调用预算。保留原始 usage、失败请求与最后完整 tick。自然 Valley 与弱信号/交接诊断按组报告。当前命令已用注入离线传输跑通，真实服务尚未执行。
