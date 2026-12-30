# Project Demiurge · Genesis

在浏览器里观察 LOGOS/0 程序怎样改变世界。点选灯、电池、漫游体或地形，在同一张地图上运行、回放和分叉实验。下载单文件即可离线使用，无需密钥或安装包。

**[下载工作台（点击 Download raw file）](genesis/index.html)** · [操作指南](genesis/README.md) · [新旧版本与验收记录](genesis/console/README.md) · [程序传递实验](genesis/README.md#程序传递) · [断电再接通实验](genesis/examples/pulse.json) · [模型生成记录](genesis/experiments/REPORT.md)

![种子 42，T4 的真实世界渲染](genesis/preview.png)

选中信标灯，按 **L** 看电池连接。用底部的**条件暂停**运行到 `cell.energy === 0`，默认世界会停在 T100。按 **T** 跳回 T40，按 **P** 固定状态。分叉后改用“双拍闪烁”，查看源码变化和运行差异。需要本机服务时，在仓库根目录执行 `node genesis/server.cjs`，浏览器打开 [本机工作台](http://127.0.0.1:4380/)。

点左上角 **+ → 实验 · 程序传递**。两台漫游体通过一张程序卡传递源码。T1 写卡，T2 安装，T3 接收者开始移动。可在 T1 分叉，分别移除写入者或程序卡，观察接收者还能不能走。

这个分支只更新 Genesis 观察与操作界面。沿用 `genesis.logos.1` 存档，原有 Valley、实验数据和模拟规则保持不变。

---

# Valley · 历史实现

Valley 是一套可离线运行的社会模拟 MVP。默认运行使用预设居民脚本、确定性 compact 和有限工艺 fixture。演示记录的是 Kernel 实际结算的模拟事件，验证的是工程闭环。

## 运行与回放

需要 Python 3.11+ 和现代浏览器。从项目根目录运行以下命令。模拟、导出、回放和单元测试只使用 Python 标准库。

```sh
python -m demiurge demo --seed 42 --ticks 120 --out runs/demo
python -m demiurge replay --input runs/demo/trace.json
python -m unittest discover -s tests -v
python tools/audit_valley.py --out reports/stability.json
```

生成后用浏览器打开 [runs/demo/index.html](runs/demo/index.html)。页面内嵌完整播放数据，可以独立复制或下载。若托管浏览器限制 `file://`，可下载后用本地浏览器打开，或先查看 [演示截图](runs/demo/preview.png)。

- 时间轴可以播放、暂停、单步和拖动。点击地图或选择居民可查看个人状态、最近一次带时间戳的局部观察及 Dream 前后文本。
- 事件归档可按世界行动、居民生命周期和裁定筛选。点击事件跳到对应 tick。Registry 显示注册时间、版本和复用次数。
- `trace.json` 保存配置、种子、三类 Provider 模式、逐 tick 状态与事件、以及可重放的 Provider 输出。它用于研究者审计。
- `summary.json` 保存哈希、事件与 Provider 调用计数、存活和 Context 指标。`snapshot.json` 保存最终客观世界和分离的居民运行时状态，包括 PRNG、规则与未完成任务。快照是导出格式，目前支持从 tick 0 回放。
- `replay` 按 tick 从记录重新结算，检查 Provider 请求摘要、完整帧与最终状态 SHA-256。它可在原 Provider 不可用时运行。

## 场景与实现

[scenarios/valley.json](scenarios/valley.json) 定义 12×12 地图、4 位居民、初始口粮和笔记载体，以及两个资源存量与再生速度不同的活动区域。可用 `--scenario path/to/scene.json` 运行独立场景。默认采用曼哈顿距离，观察和交流为 2 格，接触操作为 1 格。针对位置、对象和居民的访问还需满足本轮可见性与结算时的权限。场景内的角色字段只供离线脚本使用。

- [demiurge/kernel.py](demiurge/kernel.py) 负责世界写入。每 tick 先完成到期任务并更新环境和身体，再从同一快照构造观察、收集决策，按轮换 ID 顺序结算。制造在开工时扣料，完工时生成成品并记录损耗。
- [demiurge/runtime.py](demiurge/runtime.py) 负责 Wake / Dream。Context 由固定身份前缀、上次 Dream 和只追加的本 epoch 交互构成。睡眠期间消息排队，醒来后按序交付。compact 失败保留旧 Context，有限重试后暂停。
- [demiurge/rules.py](demiurge/rules.py) 验证声明式工艺。匹配键是 schema 版本、规范化输入数量和有序工序。默认裁定器有两种配方。Kernel 执行 `cutting`、`carry_bonus` 与 `inscription`。携带加成取持有物品中的最高值。
- Context 曲线以序列化 UTF‑8 JSON 字节计量。Valley 默认软预算为 6,100 B，硬预算为 8,192 B，compact 输出上限为 1,024 B。运行时在调用前预留反馈和 compact 输出空间，图表刻度以 1,024 B 为单位。预算是可复现实验代理，没有使用模型 tokenizer。

## 可选文本 Adapter

`demo` 始终离线。`run` 会按显式配置调用文本端点。下例只说明配置契约，端口和模型名由获授权的实际环境提供。可配置 `resident`、`dream` 和 `demiurge` 中的任意一项，未配置项使用离线 Provider。

```json
{
  "resident": {
    "endpoint": "http://127.0.0.1:5000/v1/chat/completions",
    "model": "resident-model",
    "api_key_env": "RESIDENT_API_KEY",
    "timeout": 15,
    "attempts": 2
  },
  "dream": {
    "endpoint": "http://127.0.0.1:5001/v1/chat/completions",
    "model": "dream-model"
  },
  "demiurge": {
    "endpoint": "http://127.0.0.1:5002/v1/chat/completions",
    "model": "adjudicator-model"
  }
}
```

```sh
python -m demiurge run --providers provider-config.json --seed 42 --ticks 120 --out runs/configured
```

Adapter POST `model` 和 `messages`，从 `choices[0].message.content` 解析单个 JSON 对象。Resident 返回结构化 Action，Dream 返回 `{"dream":"..."}`，Demiurge 返回版本化 DSL 提案或拒绝。密钥只从可选环境变量读取并放入认证头。传输及解析失败进入有限重试和类型化日志。已用 fake transport 验证请求、解析、失败与录制回放契约，实际端点兼容性尚未测试。

## 验证记录

[最终交付报告](reports/FINAL.md) 汇总全部验收门禁、默认演示关键 tick、独立审计结果与 backlog。[多种子实测](reports/stability.json) 保存每个种子的指标及命令。[Chromium 记录](reports/m5-viewer.txt) 验证了离线交互、响应式布局和文字渲染。可用已安装 Playwright 和 Chromium 的环境复跑该项。

```sh
PYTHONPATH=. python tests/viewer_smoke.py --screenshot runs/demo/preview.png
```

## R1 研究就绪

批量参数扫描、检查点恢复、离线研究视图与真实模型实验计划见 [R1 运行手册](R1.md)。实测结果和复审记录见 [R1 最终报告](reports/r1/FINAL.md)。

后续实验与自然运行回放门禁见 [研究索引](reports/RESEARCH.md)。

## 可视化 Web UI

研究工作台读入 Valley 实际录制轨迹和 R1 的 17 项批量结果。总览包含地图、时间轴、居民局部视角、Dream 和 Context。事件归档可以搜索和定位 tick，规则注册表可查看候选裁定和复用记录，点击背包物品可检查来源与流转。

```sh
python -m demiurge.web serve
```

在运行命令的同一台电脑打开 http://127.0.0.1:3000。Web 服务使用标准库，支持输入种子、时长和固定或开放规则模式来运行离线模拟。每次运行最多 360 ticks。下载的 `trace.json` 可用已有 `python -m demiurge replay --input 路径/trace.json` 复验。

```sh
python -m demiurge.web build --out runs/webui/index.html
```

[离线单文件](runs/webui/index.html)可在本地浏览器打开，支持播放、导入完整逐帧轨迹和导出。导入在浏览器内完成。随附的默认轨迹和通过 Web 服务新建的模拟都带有经回放重建的 Context 请求。自带全量认知请求的研究文件需按研究数据管理。
