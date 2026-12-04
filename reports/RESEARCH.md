# 研究索引与自然运行门禁

主线保存模拟实现、回放入口和轻量门禁。各轮的详细报告、原始研究数据和复现包见独立研究分支。

- **学术引用与研究来源追溯：[ACADEMIC_REFERENCES.md](ACADEMIC_REFERENCES.md)** — 项目级文献索引，记录来源网址、吸收思想、项目改造及证据边界；目前不设自动门禁。
- 生命周期与成本归因：[Selective Context Persistence](https://github.com/riddle51/project-demiurge/tree/research/selective-context-persistence-2026-12-03) · [自然 Dream 实测](https://github.com/riddle51/project-demiurge/tree/research/natural-dream-live-2026-12-03)
- 行动时间和托管：[Creature Action Time](https://github.com/riddle51/project-demiurge/tree/research/creature-action-time-2026-12-03) · [Hybrid 三居民实测](https://github.com/riddle51/project-demiurge/tree/research/hybrid-three-creature-live-2026-12-03)
- 感知与注意：[确定性注意](https://github.com/riddle51/project-demiurge/tree/research/deterministic-attention-2026-12-03) · [动态注意](https://github.com/riddle51/project-demiurge/tree/research/dynamic-attention-2026-12-03) · [感知聚焦](https://github.com/riddle51/project-demiurge/tree/research/foveated-perception-2026-12-03)
- 行动接口：[Continue](https://github.com/riddle51/project-demiurge/tree/research/continue-action-2026-12-03) · [原子工具组合](https://github.com/riddle51/project-demiurge/tree/research/atomic-tool-combination-2026-12-03) · [原生 Function Tool](https://github.com/riddle51/project-demiurge/tree/research/native-function-tool-2026-12-04)

## 自然评估

场景的 context 必须省略 dream_every_decisions，保留决定所用的正常 Sleep、身体恢复、Context 软硬预算与 Dream。固定周期仍可用于诊断。诊断数据单独标记，普通原生 replay 继续支持。评估记录应写明提交、场景、种子、运行长度、Provider 模式及预算；离线脚本或短 smoke 的证据限于其覆盖范围。

~~~sh
python -m demiurge demo --seed 42 --ticks 30 --out /tmp/demiurge-natural-smoke
python -m tools.natural_replay_gate --input /tmp/demiurge-natural-smoke/trace.json
python -m unittest discover -s tests -p test_natural_replay_gate.py
~~~

工具先复用原生 replay 校验，再逐次把 Dream 归因到已结算的 Sleep 和身体恢复。报告分别统计自主选择的 Sleep、Runtime 预算导致的 Sleep 和 compact 失败重试。身体恢复与 Dream 尝试分别计数。现有轨迹只支持 Runtime 预算总类，具体由软阈值、硬阈值或投递容量触发可能难以单独判定。等待次数、疲劳或缺少可做事项本身不足以解释主体为什么选择睡眠。该门禁可完全离线运行。
