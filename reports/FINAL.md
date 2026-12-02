# Project Demiurge MVP 最终交付报告

**M0–M5 已完成，8 项强制门禁通过。** 默认 Valley 的 4 名脚本居民运行满 120 ticks。35 项自动化测试通过。5 个种子各运行 120 ticks，并通过独立审计和完整录制回放。默认路径只使用离线 Provider。

## 交付与复现

工作区检测不到现有仓库或旧模拟器，因此在独立的 `project-demiurge` 目录用 Python 标准库和原生前端实现。未部署服务或推送远端。

| 入口 | 内容 |
| --- | --- |
| [README](../README.md) | 运行命令、场景参数、测量口径和可选 Adapter 配置 |
| [模拟代码](../demiurge/kernel.py) · [居民运行时](../demiurge/runtime.py) · [工艺 DSL](../demiurge/rules.py) | 客观世界结算、Wake / Dream 与按需规则注册 |
| [默认场景](../scenarios/valley.json) · [文本 Adapter](../demiurge/text_adapter.py) | Valley 数值配置与独立注入的模型边界 |
| [离线回放](../runs/demo/index.html) · [截图](../runs/demo/preview.png) | 地图、时间轴、归档、居民局部观察、Dream、Context 曲线和 Registry |
| [轨迹](../runs/demo/trace.json) · [摘要](../runs/demo/summary.json) · [快照](../runs/demo/snapshot.json) | 种子 42 的实际模拟产物 |
| [独立审计器](../tools/audit_valley.py) · [多种子指标](stability.json) | 从导出物重算盘点、时钟、预算与规则，无需导入模拟器 |

从项目根目录运行。

```sh
python -m demiurge demo --seed 42 --ticks 120 --out runs/demo
python -m demiurge replay --input runs/demo/trace.json
python -m unittest discover -s tests -v
python tools/audit_valley.py --out reports/stability.json
```

种子 42 独立运行两次的完整轨迹一致。录制回放重新结算的最终状态 SHA-256 为 `1c373bc4cb8dbc8baa6649b43fa68e2c56f6f69687fd0ccf33ec543f40acccb0`，包含客观世界与分离的居民运行时。回放还校验每次 Provider 请求摘要及全部帧。执行日志收录了清除 API key 环境变量后的默认命令。 [运行与回放日志](m5-runs.txt)

## 默认轨迹

| Tick | 实际结算 |
| --- | --- |
| 5 | Ada 首次提交 `stone ×1 + wood ×2`、`shape → bind`。Fixture 接受，Kernel 注册 `rule-aef54a24adb8e272` v1 并扣料。 |
| 9 | 首把石斧 `i000008` 完工。物料账为投入 3、成品 2、损耗 1。 |
| 14 | Ada 使用 `cutting` 采得木材 4 单位，较基础量多 2，斧头耐久由 2 降到 1。 |
| 16、19 | Ada 写入 `i000005`，Bo 在接触范围内读取。事件保留原文、作者和写入 tick。 |
| 22 | Ada 普通睡眠 compact，epoch 1 → 2，工作 Context 为 5,625 → 1,072 B，保留带作者的笔记内容。 |
| 23 | Ada 的单步刻写配方被 fixture 拒绝，未注册规则或扣除材料。 |
| 25 | Bo 普通睡眠 compact，epoch 2 → 3，工作 Context 为 3,637 → 1,071 B，保留所读配方。 |
| 36、40 | Bo 复用同一规则并造出石斧 `i000012`。复用未调用 Demiurge。 |

全程记录 195 次 Resident 决策、54 次成功 compact 和 2 次 Demiurge 调用，包括一次接受及一次拒绝。4 名居民存活，没有暂停。 [默认轨迹](../runs/demo/trace.json) [汇总](../runs/demo/summary.json)

## 强制验收

| 门禁 | 通过依据 |
| --- | --- |
| 1. 确定性 | 同种子 120 ticks 的完整轨迹与状态哈希相同。仅消费录制的 Provider 输出即可回放，篡改帧或请求摘要会检测失败。 |
| 2. 局部信息 | 越界 inspect、read、take、speak 与私有 Context 读取失败。缺失和不可达目标返回一致。文字保留原作者与原文。 |
| 3. 结算 | 最后一份资源只结算一次。反向提交已收集的行动仍由轮换 ID 决胜。制造任务预扣材料并拒绝重复消费。 |
| 4. Dream | 清醒历史只追加。睡眠不调用 Resident。消息醒后有序送达。失败保留旧状态，有限重试，成功只推进一次 epoch。默认有 54 次预算下降。 |
| 5. Demiurge | 未知合法配方注册一次，命中复用。超量产出、未知能力、非法时长和冲突规则被拒绝，物品与 Registry 不被非法改写。 |
| 6. 能力执行 | 石斧增产及耐久耗尽、提篮容量上限、移除提篮的超载约束、制成的文字载体长度与跨居民读取均已验证。 |
| 7. 离线运行 | 清除 API key 后跑通 `demo` 和回放。fake transport 覆盖分端点配置、重试、解析、错误日志与失败回放。 |
| 8. 默认演示 | 日志包含首次注册、可测量加成、写读、Dream、同规则复用和真实拒绝。Chromium 检查了回放控件、筛选、局部观察、Dream 与纯文本渲染。 |

阶段执行记录依次为 [M0，1 项](m0-test.txt)、[M1，8 项](m1-test.txt)、[M2，13 项](m2-test.txt)、[M3，19 项](m3-test-rerun.txt)、[M4，24 项](m4-test-rerun.txt)、[M5，35 项](m5-final-tests.txt)。M3 首跑发现耐久测试先触及容量上限，隔离容量后重跑。M4 首跑发现该阶段扩展的演示推迟了 Ada 的第二次 compact，修正测试观察窗口后重跑。托管 Chromium 拦截 `file://`，浏览器检查在断网的空白页加载同一份 HTML 文件内容，并检查了 820、390、320 px 的布局。 [M3 首跑](m3-test.txt) [M4 首跑](m4-test.txt) [浏览器最终记录](m5-viewer.txt)

## 独立复审与五种子

独立审计器读取 CLI 导出的 121 帧及 Provider 记录，重算资源增减、物品单一占有、在制材料、成品损耗、轮换结算时钟、局部范围、规则唯一性、epoch 和预算。每个独立子进程设有超时，每名居民还检查了最大行动间隔。复审修复了 compact 输出预留不足、重复场景 ID 可被覆盖、结算顺序依赖接口不清晰，以及文本 Adapter 响应边界和认证重定向处理。另修正了 Dream 对照布局与注释重叠。

| 种子 | T120 存活 | 规则注册 / 复用 / 拒绝 | 峰值 Context | 最大行动间隔 | 状态 SHA-256 前 12 位 |
| --- | ---: | ---: | ---: | ---: | --- |
| 1 | 4/4 | 1 / 1 / 1 | 6,239 B | 5 ticks | `33b903d1242e` |
| 7 | 4/4 | 1 / 1 / 1 | 6,239 B | 5 ticks | `abd86c42009b` |
| 23 | 4/4 | 1 / 1 / 1 | 6,239 B | 5 ticks | `e41d697ac4e8` |
| 42 | 4/4 | 1 / 1 / 1 | 6,239 B | 5 ticks | `1c373bc4cb8d` |
| 99 | 4/4 | 1 / 1 / 1 | 6,239 B | 5 ticks | `f22195fab6de` |

五条轨迹均通过独立审计和回放。此检查只覆盖所列配置和随机种子的工程稳定性。 [命令和完整哈希](stability.json)

## 真实模型状态与 backlog

真实模型状态为 **仅 Adapter 契约通过 fake transport 验证**。未接入真实端点，未运行真实模型 smoke test。默认居民、Dream、有限工艺裁定、笔记传播和复刻属于预设演示。项目的结果限于可复现的工程闭环。

- 获得授权端点后的最小步骤是对 Resident、Dream 和 Demiurge 各做一次短程 smoke，核对模型返回的 Action、compact 字节上限和 DSL 提案，再用录制输出回放。
- 目前工艺只支持精确签名匹配。脚本识别固定示例配方，扩展场景时可以替换脚本。真实语义等价、开放式工艺裁定和 tokenizer 校准留待后续验证。
- 目前支持离线导出及从 tick 0 回放。实时观看、断点续跑和跨实验比较界面留在 backlog。
