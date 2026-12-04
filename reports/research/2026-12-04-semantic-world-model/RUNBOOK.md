# 复现 SWM v2

从仓库根使用 Python 3.12 或现有兼容版本。记录使用 Python 3.12.16，标准库即可。

```bash
python -m unittest discover -s tests -v
python -m demiurge replay --input runs/demo/trace.json
mkdir -p /tmp/swm-demo /tmp/swm-evidence
for swm_seed in 7 42 91; do
  python -m demiurge demo --scenario scenarios/valley-swm.json --seed "$swm_seed" --out "/tmp/swm-demo/$swm_seed"
  python -m demiurge replay --input "/tmp/swm-demo/$swm_seed/trace.json"
done
python -m demiurge checkpoint --scenario scenarios/valley-swm.json --ticks 5 --out /tmp/swm-demo/checkpoint-5.json
python -m demiurge resume --input /tmp/swm-demo/checkpoint-5.json --ticks 115 --out /tmp/swm-demo/checkpoint-120.json
python -m demiurge inspect --input /tmp/swm-demo/42/trace.json --out /tmp/swm-demo/viewer.html
python -m tools.natural_replay_gate --input /tmp/swm-demo/42/trace.json
python -m tools.semantic_world_model_fixtures --out /tmp/swm-evidence
python -m tools.semantic_world_model_bytes --out /tmp/swm-evidence/manufacturing-bytes.json /tmp/swm-evidence/manufacturing-*.trace.json
python -m tools.semantic_world_model_bytes --out /tmp/swm-evidence/demo-bytes.json /tmp/swm-demo/*/trace.json
```

以种子 42 的演示哈希 `43f88fcdcfa260909ac7f525b6c83357ad539d4cbb16bce2fdd5e31cca1e2bd6` 核对 resume。自然回放门禁接受离线 tape，用于归因 Sleep/Dream。三种比较编码在离线统计器中重编码固定 tape，真实运行的公开格式为 R1。费用请求上限为 0，无须端点、凭据或网络。任一测试、回放、哈希或重量核查失败即停止整条验收链。

公开的 `repro-data.tar.gz` 含源码补丁和 `evidence/`。以公开主线提交 `e7593cfacbfe80cccd7c19bdf2442f5ca1169380` 为基线，应用压缩包内的 `source.patch` 后运行上述命令。`evidence/` 含原始三种子轨迹、checkpoint 对照、逐请求字节统计、viewer 和运行日志。进入 `evidence/` 后用 `sha256sum -c SHA256SUMS` 校验。再生文件的工具输出路径和测试用时可能随运行改变。应用与轨迹的规范状态哈希用于重跑对比。
