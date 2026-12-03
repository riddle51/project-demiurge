# H4 多 Tick 经历影子评估

对六条已有真实 60-tick Valley 轨迹运行原生回放，在 `on_request` 读取每个 creature 的实际可见 Context 增量。回放校验历史请求、帧和终态摘要。影子结果不会提交给模型，也不会改变动作、世界或 Dream。本次没有新增模型调用。

## 成本与范围

真实轨迹来自 [上一轮公开研究分支](https://github.com/riddle51/project-demiurge/tree/research/creature-action-time-2026-12-03/reports/research/2026-12-03-creature-action-time)，SHA-256 为 `d3c2730a67a9def238b60c6f6202ecf71c8678fa68d92694a90ee453ff811a5a`。两个臂共三个配对世界种子。Provider 调用与外部日志通过角色、tick 和 creature 唯一关联，日间 300/300、Dream 132/132 命中。表中的真实 token 来自这个历史 Qwen 适配器，推理 token 已计入完成 token。JSON 字节来自三种不同的序列化层，不能互换。

| 历史协议 | 日间调用 / Dream 调用 | 日间输入 / 完成 token | Dream 输入 / 完成 token | 影子基线增量行 B | 影子可逆编码 B |
| --- | ---: | ---: | ---: | ---: | ---: |
| A+Syntax | 150 / 66 | 138,693 / 21,304 | 6,113 / 53,133 | 215,341 | 149,661 |
| T0 | 150 / 66 | 138,540 / 21,337 | 6,173 / 44,238 | 215,036 | 149,241 |

按同一批授权增量行比较，影子编码从 430,377 B 降到 298,902 B，减少 **30.55%**。186 个影子窗口中，132 个止于原有 Dream 调用、42 个止于局部发现或反馈、12 个止于记录结束。432 是历史调用边界的总数，186 是离线序列化窗口数，差值没有测到实际可省的模型调用。实际模型收到的封装、系统指令、换行及 tokenizer 都可能改变成本。最大影子编码窗口是 2,530 B，历史 Context hard limit 是 24,500 B。影子窗口本身小于上限，这不足以证明加回持久 Context 和 Schema 仍能装入。

## 确定性与遗漏

每个窗口最多覆盖 4 次当前观察和相隔最多 12 个世界 tick 的回调，收到消息、拒绝、新物品、资源或其他 creature 时在本次已观察边界结束。保留 Dream 关闭标记及随后进入同一 creature Context 的 Dream 文本变更。编码给当前快照保存完整观察，对先前观察存放可逆差异。原样保存动作、反馈和消息，保留观察或 Context 首次进入回调的 tick。旧协议内部反馈没有独立结算时间字段，影子层未为延迟交付伪造结算 tick。新物品等类别按同一认知周期相邻可见集合的增量计数，首次出现于认知周期的已有视图用作基准。

| 影子模式 | Valley 漏失拒绝 | Valley 漏失新可见物计数 | Valley 漏失 Dream 边界 | 社会脚本漏失原文消息 |
| --- | ---: | ---: | ---: | ---: |
| 可逆窗口 | 0/43 | 0/18 | 0/132 | 0/4 |
| 同端点最终快照 | 43/43 | 18/18 | 132/132 | 4/4 |
| 盲抽取每四次决定的输入切片 | 37/43 | 18/18 | 132/132 | 4/4 |

负对照定义的是直接保留单个快照或抽取回调切片的有损方式。完整保留原 Context 后仅降低调用频率是不同的对照。Valley 没有进入 Context 的社交消息，所以消息保真只来自固定 T0 脚本的阳性对照，包括同文重复、明确回执及跨睡眠排队。另有合成窗口证明消失的短暂物品、原文和拒绝在往返后不丢。六条历史轨迹截止还留 72 条已追加但未进入任何回调的 Context 尾部条目，均单列，未计入模型曾看到的内容。

本实验说明多 Tick 经历可做精确的离线编码。现有 `on_request` 有可见边界自身采样限制，未覆盖删除模型决策后会出现的反事实世界，也未检验模型对增量格式的理解、跨活动社会响应或性能提升。

## 复验

从 Hybrid checkout 根目录执行：

```sh
python -B -m unittest discover -s tests -p test_hybrid_shadow.py -v
python -B -m tools.hybrid_shadow --bundle /path/to/demiurge-creature-action-study.zip
python -B -m tools.hybrid_shadow --trace reports/action-time/t0-traces/7-t0.json.gz
```

[逐种子真实历史与影子数据](shadow-valley.json) · [离线社会对照](shadow-social-fixture.json)
