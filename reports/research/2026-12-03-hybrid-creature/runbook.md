# Hybrid Creature 复现

研究模式在场景 JSON 中使用 `activity_mode`（off、navigate、collect）与 `activity_experience`（full、delta）。省略全部字段使用原默认路径。原子 move 继续使用 position。Activity 规范字段见 `tool_schema.activities`。

```sh
python -B -m unittest discover -s tests
python -B -m demiurge replay --input runs/demo/trace.json
python -B -m tools.hybrid_experiment --out reports/hybrid
python -B -m tools.hybrid_shadow --bundle /path/to/demiurge-creature-action-study.zip
python -B -m tools.hybrid_shadow --trace reports/action-time/t0-traces/7-t0.json.gz
```

原生历史包为 [上一轮公开研究分支](https://github.com/riddle51/project-demiurge/tree/research/creature-action-time-2026-12-03/reports/research/2026-12-03-creature-action-time)。本研究包提供中断、争用、预算和检查点门禁及 15 条新离线轨迹。P0–P3 的 12 条固定意图运行每种子配对。AC 的三条普通 Valley 单列。

## 授权服务入口

只由获授权的执行者在独立目录解包上一轮原始研究包。设置 `DEMIURGE_HYBRID` 为当前独立研究 checkout 的绝对路径。以下先校验，再应用补丁。服务凭据继续走现有 stdin 入口。本任务没有调用服务。

```sh
git apply --check "$DEMIURGE_HYBRID/reports/hybrid/qwen-hybrid.patch"
git apply "$DEMIURGE_HYBRID/reports/hybrid/qwen-hybrid.patch"
cd online
PYTHONPATH="$DEMIURGE_HYBRID:$PWD/tools" python -B tools/lai_world.py fresh-hybrid-smoke --panel diagnostic --seed 7 --arm P0 --arm P1 --arm P2 --arm P3 --ticks 12
PYTHONPATH="$DEMIURGE_HYBRID:$PWD/tools" python -B tools/lai_world.py fresh-hybrid-valley --panel valley --seed 7 --seed 23 --seed 42 --ticks 60 --day-cap 112 --dream-cap 72
```

固定调用对照用相同场景、相同种子、双方相同的 `--day-cap` 与 `--dream-cap`，给足 world horizon 后以最先达到的调用上限为停止原因。每组保留 raw 请求和实际用量，遇到 cap 中途停止时以最后完整 tick 结算世界指标。未进入完整 tick 的 HTTP 请求仍纳入成本。适配器沿用历史 Qwen 模型、thinking 预算、Dream 设置、采样参数和请求 seed。旧服务适配器仍用它原有的 anchored Dream 活动选择方式。要检验完整经历在 Dream 中的利用，应另外报告其输入投影和原生 Dream 的差异。更多说明见 [研究裁定](decision.md)。
