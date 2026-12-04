# 复现

以 `ca05ab12438f45962bb5a00ce7d25be104bda97a` 独立 checkout 为基线。应用源码补丁，解包 `reports/`，或直接使用本地研究分支。Python 3.11+，标准库即可。

```sh
python -B -m unittest discover -s tests
python -B -m tools.semantic_study --out /tmp/demiurge-semantic-offline
gzip -dc /tmp/demiurge-semantic-offline/7-native-P2.trace.json.gz > /tmp/demiurge-semantic-p2.json
python -B -m demiurge replay --input /tmp/demiurge-semantic-p2.json
```

`offline/schemas.json` 是文本和原生两套渲染。 `frozen-rendered.json` 保存每题完整请求体、SHA-256、行动与真实本地 Kernel 结算。 `fixed.json` 保存配对物理哈希、累计历史、各项字节和运行调用。 `natural-budget-projection.json` 记录原 Runtime 的预算敏感性与候选字节投影。

历史轨迹需要其兼容代码版本。到保存旧原生研究源码的 `a25a96dfceb1ebd71bc94c6d3892f674ebf8cffc` checkout（或按上一轮报告从 `8855fbd` 应用其源码补丁）。保留该 checkout 为当前目录。把语义研究的绝对路径放入 `PYTHONPATH`，重复传入三个旧真实 P0 路径。历史文件提供分支记录，当前包只随附派生指标。

```sh
PYTHONPATH="$SEMANTIC_STUDY_ROOT" python -B -m tools.semantic_study --out /tmp/semantic-historical \
  --historical-trace "$P0_SEED7_30" --historical-trace "$P0_SEED23_30" --historical-trace "$P0_SEED7_42"
```

## 线上状态

当前 main 缺 Native Provider。按交接，本包没有线上 runner，也不会搜索或接收凭据。只冻结 `online-plan.json` 的配对和限额，供同步完成后在已审的 Runner 上移植。线上需同时满足连续 Wake 与 Dream 后 Native Wake 的兼容性、同步主线及单独授权。计划只比较同传输 N1 与 Native P2。首批候选 4 道 smoke，随后两臂各 5 道诊断，共至多 14 个初始请求；真正的累计硬上限为 48 次 HTTP 尝试或更低的授权值。兼容性 smoke、失败、重试都要计入。遇到协议错误、smoke 失败、意外效果、同组两次严格错误或用尽限额即停。有在途不确定请求先结清。保留使用原始模型、配置和同题基线的义务；不自动追加完整套题、自然运行或短链。
