# LOGOS/0 · 小模型程序生成与模拟器验收

## 先区分两种结果

- **模拟器测试**检查解释器、能量结算、程序恢复及界面行为。已人工写好参考解，程序通过只说明引擎可按规则执行。
- **模型实验**检查现成小模型能否直接写出可运行且满足目标的代码。没有在运行中的用户世界调用模型。没有请求付费 API。每道题单独创建种子 42 的合成世界，只给可见字段。模型生成的字串不交给宿主执行。

## 模型、条件与评分

使用公开权重 [Qwen2.5-Coder-0.5B-Instruct](https://huggingface.co/Qwen/Qwen2.5-Coder-0.5B-Instruct/tree/ea3f2471cf1b1f0db85067f1ef93848e38e88c25)，同一权重修订版、Python 3.12.3、Torch 2.8.0+cpu、Transformers 4.56.2、huggingface-hub 0.34.4、CPU FP32、3 线程、种子 42、贪心解码、最多 128 个新 token。CI 从公开源拉取依赖及权重，推理在 runner 内完成。下列归档保存了从实际任务日志提取的原始回答和判分，未补全或改写模型程序。

| 条件 | 执行版本 | 运行记录 | 交互差异 |
| --- | --- | --- | --- |
| chat | [66b20e1](https://github.com/riddle51/project-demiurge/commit/66b20e14b5fa0348b678e401f6d7325d9b8dd1f0) | [51927392303](https://github.com/riddle51/project-demiurge/actions/runs/51927392303) | 普通指令对话，失败后反馈一次并重试 |
| fim | [55b1140](https://github.com/riddle51/project-demiurge/commit/55b11401cb9f4c6f8820163218ac82fc5eb70ee9) | [51927887305](https://github.com/riddle51/project-demiurge/actions/runs/51927887305) | 同题和观察放进注释，给定生成器函数外壳，特殊标记补全，首答一次 |
| example | [47cc947](https://github.com/riddle51/project-demiurge/commit/47cc947dcab89dad376b291b44860f5d4fa18b3e) | [51928255977](https://github.com/riddle51/project-demiurge/actions/runs/51928255977) | 在 chat 原题前增加一个同种设备的其他任务和短示例，首答一次 |

四题的合同和参考解在 [probe.cjs](probe.cjs)。每题最多剥去一对完整、独立的 Markdown 代码围栏，随后走正常编译路径。先记录编译是否通过，再检查连续四拍的实际输出、异常、受阻尝试和从日志重算的终态。任一条件不满足即判错。每组分母固定为四题。解析失败不进入世界。参考程序未包含在题面中。

| 题目 | 预期 |
| --- | --- |
| constant | 四拍都亮 |
| pulse | 亮、灭、亮、灭 |
| east | X 从 14 经过 15 到 16，随后停住，Z 保持 19 |
| guard | 空场地只向东一步，换成东面有石块的世界则不尝试移动。两个场景复用同一程序 |

## 对照解读

第一组 8 次生成均无法编译。模型常补出完整的函数声明、虚构世界对象或额外调用。第二组 4 次也均无法编译，其中对移动的回答尝试直接写 self.x。保留拒绝，不能把写坐标当作正确移动。chat 首次有 3/4、fim 有 4/4 触及 128 token 上限。这组结果无法把长度、指令遵循、语言陌生度和模型能力各自的影响分开。

| 组别 | 首答可编译 | 首答全程正确 | 含重试后正确 | 实际生成次数 |
| --- | ---: | ---: | ---: | ---: |
| chat | 0/4 | 0/4 | 0/4 | 8 |
| fim | 0/4 | 0/4 | 未重试 | 4 |
| example | 1/4 | 0/4 | 未重试 | 4 |

**最有诊断价值的是 example 组的常亮题。** 程序完全沿用了示例中的 `cell.energy > 120`，初始电量只有 100，结果四拍都灭。程序可以编译且精确回放，仍不满足任务目标。示例组另三题分别出现自设状态、直接修改自身位置，或将向东写成向北等问题。即使放宽函数声明的格式，仍不能修复这些误解。

- [原始回答、任务、版本和评分](results.json) 由三个工作流日志中的机器可读输出提取，全部 16 次回答用当前评分器再次独立核验。
- [导入失败样本](../examples/model-constant.json) 后检查 lamp-001，T4 终态指纹 `19684fa4`。回 T0 后分叉，编辑程序，将右侧比较式改为 `true`，再推进四拍。模型输出只能进入受限解释器，面板导入不会触发推理。
- 建议把“可编译”“符合权限”“意图正确”“合法且可回放”继续分开。下一次独立研究优先比较自然函数外壳和更常见的控制流写法，另备未见题，继续保留坐标与电量不可被主体直接写入的边界。该建议未改变本轮判分或权限。

## 模拟器验收

[47cc947 代码及浏览器验收](https://github.com/riddle51/project-demiurge/actions/runs/51928256012) 通过打包一致性、23 项 Node 测试、离线文件与本机服务两条实际 Chrome 路径。随后加入原始回答复核测试。前端尺寸覆盖 1440×920、1100×710、768×1024、390×844、360×740，覆盖点击、编辑、越权拒绝、分叉、导出、重新导入、回放及相机操作。没有验证原生移动设备浏览器。

独立压力样本从 seed 94 跑到 T12000，109 次干预，终态指纹 `fb15c66b`，加载后从后往前抽检 20 个历史点。默认种子 42 的灯在 T1 开始点亮，T99 保留 1 E，T100 灭灯。指纹用于复现，无安全认证用途。

## 复现与限制

在仓库根目录运行。首先离线检查归档，再选择是否重新下载模型。CPU 重跑需要单独的 Python 3.12 环境与约 GB 级的下载和内存空间。测试不上传本地世界或聊天内容。

```sh
node --test genesis/tests/probe.test.cjs
python3.12 -m venv .venv
.venv/bin/pip install --index-url https://download.pytorch.org/whl/cpu torch==2.8.0
.venv/bin/pip install transformers==4.56.2 huggingface-hub==0.34.4
for mode in chat fim example; do
  .venv/bin/python genesis/experiments/qwen.py --mode "$mode" --revision ea3f2471cf1b1f0db85067f1ef93848e38e88c25 --out "$mode-result.json"
done
```

无跨硬件逐字一致保证。后两组根据前一组的失败选择，属于探索性比较。只测一个模型和四个短情境，不据此推断语言排名或训练数据，不证明 agent 的自主调查和长期可靠性。没有重跑旧版实验。工作流只对该研究分支中特定路径的推送触发，模型实验仅在 qwen.py 改动时运行。

## 设计来源

- **Compared against QWEN25C05**（[引用索引](../../REFERENCES.md)）。采用模型卡所述的权重与聊天模板测试陌生小模型写受限程序的能力。CPU、解码预算、任务、稳定种子、重试与行为评分由项目定义。模型 Apache-2.0，仓库未分发权重，未复用模型实现代码。
- **Inspired by QWEN25_FIM**。使用官方示例的三段补全标记，检验补全能否减少多余的函数声明。原示例使用 32B 基座模型与 Python，本次换成 0.5B 指令模型及 JavaScript 式程序体，动态读取分词器停止符。该变体的补全可靠性未经官方示例证明。没有移植示例源代码。
- 解释器、题面、参考解、回放判分与研究流程为本项目原创。引用不进入模型提示。
