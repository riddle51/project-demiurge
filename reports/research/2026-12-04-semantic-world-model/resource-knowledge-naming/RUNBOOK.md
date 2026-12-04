# 复现

在仓库根用标准库 Python 3.12。设定独立输出目录后按顺序执行。

```bash
mkdir -p /tmp/swm-v3
python -m unittest discover -s tests -v
python -m demiurge replay --input runs/demo/trace.json
for swm_seed in 7 42 91; do
  python -m demiurge demo --scenario scenarios/valley-swm-resource.json --seed "$swm_seed" --out "/tmp/swm-v3/demo-$swm_seed"
  python -m demiurge replay --input "/tmp/swm-v3/demo-$swm_seed/trace.json"
done
python -m tools.semantic_world_model_fixtures --resource-targets --out /tmp/swm-v3/fixtures
python -m demiurge checkpoint --scenario scenarios/valley-swm-resource.json --ticks 10 --out /tmp/swm-v3/tick-10.json
python -m demiurge resume --input /tmp/swm-v3/tick-10.json --ticks 110 --out /tmp/swm-v3/tick-120.json
python -m demiurge inspect --input /tmp/swm-v3/demo-42/trace.json --out /tmp/swm-v3/viewer.html
python -m tools.natural_replay_gate --input /tmp/swm-v3/demo-42/trace.json
python -m tools.swm_naming_ablation build --out /tmp/swm-v3/naming-deck.json
```

冻结 deck SHA-256（规范 JSON 值）`82dd23747345a34628a59b9befff2a0206a7b33a87b6df33e6e2531af8407594`。本页的 `repro-data.tar.gz` 带可独立应用的 `source.patch` 与逐文件校验的 `evidence/`。从 `30aa280aaa681bcebd3068dffc0e638bf89bb594` 检出后，应用包内补丁，再按上述步骤运行。v1/v2 旧 fixture 与 checkpoints 存在上一级公开的 `repro-data.tar.gz`，候选的新证据在本目录。

可选真实命名的本地离线入口如下。软件只导出 Text 消息封装及评分，父线程另行授权和设置模型快照、端点、thinking、temperature、seed 及累计尝试预算。评分输入为从服务回复中取出的严格 JSON 对象。

```bash
python -m tools.swm_naming_ablation request --deck /tmp/swm-v3/naming-deck.json --card similar_resources --arm N2
python -m tools.swm_naming_ablation score --deck /tmp/swm-v3/naming-deck.json --card similar_resources --arm N2 --response /tmp/swm-v3/answer.json
```

不要将含 oracle 的整套 deck 交给模型。记录每张卡的 arm、单次响应、延迟及服务返回的使用量字段。HTTP 尝试计数包含失败，默认无重试。评分器退出 2、权限异常、错误目标效果、耗尽批准预算或在途请求状态未决，均停止后续请求。
