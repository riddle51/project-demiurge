# Dynamic Attention 复现

在 c26f97b65353ef67d1854c01b690a3cdb9ebe536 上应用复现包补丁。以下命令无需真实服务。

```sh
python -B -m unittest discover -s tests
python -B -m demiurge replay --input runs/demo/trace.json
python -B -m tools.dynamic_fixture --out reports/dynamic/diagnostic
python -B -m tools.dynamic_history --bundle /path/to/demiurge-creature-action-study.zip
```

历史输入包 [前轮 Valley 研究归档](https://github.com/riddle51/project-demiurge/tree/research/creature-action-time-2026-12-03/reports/research/2026-12-03-creature-action-time)。原始在线数据继续存放于历史归档。新报告仅保存净化后的计数与预注册局部事件。

## 授权 A0/A1 在线门禁

复用上一轮已通过离线传输验证的 `reports/attention/qwen-attention.patch`。在既有 Hybrid Qwen runner 的干净副本目录应用补丁，令 `DEMIURGE_DYNAMIC` 指向本次研究 checkout。原 API 设置和 stdin 凭据入口由获授权执行者提供。

```sh
git apply --check "$DEMIURGE_DYNAMIC/reports/attention/qwen-attention.patch"
git apply "$DEMIURGE_DYNAMIC/reports/attention/qwen-attention.patch"
cd online
PYTHONPATH="$DEMIURGE_DYNAMIC:$PWD/tools" python -B tools/lai_world.py fresh-dynamic-a01 --panel valley --seed 7 --seed 23 --seed 42 --arm A0 --arm A1 --ticks 60 --day-cap 112 --dream-cap 72
```

先只留 seed 7、12 ticks 检查接口。正式试验匹配三世界种子、原模型、采样与 Dream 策略。历史模板的高频 Dream 单列。Wake 与 Dream 各报实际输入、输出、reasoning/cache（如返回）、失败请求、停止及完整世界 tick。先核对 A1 的差量理解和总收益，再决定是否有资格做真实 focus pilot。本轮真实 A0/A1 和真实 A2 都是 NOT RUN。
