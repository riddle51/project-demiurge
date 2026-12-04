# SWM 合并审计 · 2026-12-04

从 GitHub 主线 `30aa280aaa681bcebd3068dffc0e638bf89bb594` 独立检出，应用已归档的 SWM v3 源码补丁（SHA-256 `bb45c15d4223c2bbaad55019f7150196dc1b8d2125ab20dbbb5b032bc2937ee9`）。源码树与审查候选在这 22 个文件中仅参考文档有一处差异：公开版移除了内部交接链接。主线不引入研究分支历史、归档数据或其他研究项目的实现。

| 门禁 | 结果 |
| --- | --- |
| 测试与真实入口 | 92 项单测、25 份归档 CLI 回放通过。自然 Dream 门禁、默认 Web 离线入口、SWM 独立 `inspect` HTML 生成通过。 |
| 旧版兼容 | v1 在 4 个种子 × open/fixed 的 8 个旧场景运行中，相对既有 main 的完整轨迹与终态哈希一致。旧 v1/v2 checkpoint 读取再保存逐字节一致。 |
| v3 恢复 | 归档的 tick 10 checkpoint 续跑到 tick 120，与归档连续运行 checkpoint 逐字节一致。 |
| 引用、权限与制造 | 观察引用不授予权限。路径验证精确 Resource ID、起拍可见列表、当前视野及接触范围；条目和 Creature 另按所有权或动作可达性校验。已知制造由 Kernel 按目标和物料执行；发明仍单独裁定并校验。 |
| 命名 | 保留已冻结 N0 / R1。Codec 文件与候选逐字节一致，未重跑命名消融或改变参数。 |

默认场景仍为 v1。SWM v2/v3 目前是显式选用的离线场景，不启用外部模型配置。旧总览 Web UI 仍只处理 v1 轨迹，查看 SWM v3 请用独立 `inspect` viewer。浏览器环境缺少可启动的 Chromium，实际点击未复核；HTML 生成和 JavaScript 语法通过。没有调用外部模型，也没有启动 Native 或 SWI。

复验入口：

```sh
python -m unittest discover -s tests
python -m demiurge demo --scenario scenarios/valley-swm-resource.json --seed 42 --out /tmp/swm-v3
python -m demiurge replay --input /tmp/swm-v3/trace.json
python -m tools.natural_replay_gate --input /tmp/swm-v3/trace.json
python -m demiurge inspect --input /tmp/swm-v3/trace.json --out /tmp/swm-v3/inspect.html
```

旧总览导入的版本判断之外，观察中的公共 Creature 引用与权威帧的内部 ID 不同，不能只放开版本判断就启用导入。v1 旧行为未变，v2/v3 在本次验收范围内使用独立 viewer；不为此更改任何引文、命名或模型接口。

**裁定：** 离线 SWM 交接范围内没有合并阻塞。已合入 [main `8e8648d`](https://github.com/riddle51/project-demiurge/commit/8e8648d93c87835a61c61f0d962a108f864a3fbc)，并从 GitHub 读回同一源码树。
