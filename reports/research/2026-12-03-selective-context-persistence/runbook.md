# 复验入口

基线 `b655c3262e5148f4f51e944f57913d59fc806190`。合入复现补丁后，从隔离 checkout 运行离线命令。

```sh
python -B -m unittest discover -s tests
python -B -m demiurge replay --input runs/demo/trace.json
python -B -m tools.sleep_audit --bundle /path/to/demiurge-creature-action-study.zip
python -B -m tools.persistence_study --out /tmp/selective-persistence
```

历史原始 Valley 包 Library ID 为 `previous_valley_archive`。逐次历史只输出派生原因与计量，不重新发布历史请求。

## 授权在线最小入口

本轮真实服务未运行。Stage 0 先照 `reports/dynamic/runbook.md` 验证 A0/A1，再运行 BFP 的 24 个配对理解题。P2 smoke 只能在通过理解门禁后由获授权执行者运行。将 `DEMIURGE_PERSISTENCE` 指向当前研究 checkout。在旧 Hybrid runner 的干净副本应用补丁，再使用其既有 stdin 凭据路径。

```sh
git apply --check "$DEMIURGE_PERSISTENCE/reports/persistence/qwen-persistence.patch"
git apply "$DEMIURGE_PERSISTENCE/reports/persistence/qwen-persistence.patch"
cd online
PYTHONPATH="$DEMIURGE_PERSISTENCE:$PWD/tools" python -B tools/lai_world.py fresh-persistence-smoke --panel diagnostic --seed 7 --arm P0 --arm P1 --arm P2 --ticks 12 --day-cap 48 --dream-cap 25
```

补丁保留原 Qwen 模型与请求参数。三臂统一发送实际授权 Wake 历史，并把 anchored Dream 原有选择限制在实际 `epoch_messages`。不读取外部 settled/read 记录补充主体记忆。该项目入口已用注入离线传输验证三臂的 Wake、Dream 和原生 replay。自然预算运行需用独立输出目录、`--panel valley` 和相同 60-tick/cap 配置。记录逐组实际服务用量和失败请求，不把历史 Journal 字节当作 token。
