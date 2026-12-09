# Context–Cache：传输路径对照（2026-12-09 UTC）

**可复现的故障机制：** Stage 1 把会选择 HTTPS 代理的发送器换成了默认直连的发送器，而已测云进程的直连路径不通。同一目标、请求体和代理环境下，只替换发送器即可让第一个解析目标从代理变成 MaaS 主机。底层 HTTPSConnection 支持隧道，原发送器没有配置隧道。

| 对照 | 结果 |
|---|---|
| 五组代理环境：分别设置 HTTPS_PROXY、https_proxy、命中的 NO_PROXY、仅 HTTP_PROXY、无代理 | 前两种仅历史 urllib 选择代理，Stage 1 始终直连；后三种两者都尝试直连。拦截解析调用，不执行 DNS。 |
| 四组模拟传输：目标 200、代理拒绝、证书失败、目标 302 | 代理拒绝或证书失败均不发送目标 POST；目标 302 不跟随；代理 CONNECT 不包含假凭据或正文。每组只打开一次连接。 |
| 同一底层客户端显式配置 set_tunnel | 同一个 HTTPSConnection 会走代理，并在 TLS 中使用 MaaS 主机名。问题在路由选择，不是底层客户端不支持 HTTPS 代理。 |
| 五种异常注入原 runner：DNS、TCP、TLS、请求写入、等待响应 | 五种异常产生同一条 send_outcome_uncertain。历史首槽无法从这一行反推出故障阶段，也无法认定请求一定没到服务。 |
| 在隔离副本仅修正两项测试夹具 | 302 测试未给 mock 响应设置 closed=False；凭据拦截误拦 argparse/gettext 的普通环境读取。修正夹具后 10/10 通过，发送器源码不变。 |

前次直连诊断已测到 EAI_AGAIN；改用环境代理的 CONNECT 和目标 TLS 1.3 已通过。当前进程可见的路由表未显示 IPv4 默认路由，但这一快照不能反推故障时的平台网络策略。此次不重复直连 DNS，不向 MaaS 发 HTTP，不验证真实推理，不预热缓存。原矩阵仍关闭，首槽仍未决，预算预留不变。没有部署或修改原运行器。

[对照脚本](./route-controls.py) · [脱敏输出](./route-controls.txt) · [先前真实 CONNECT/TLS 结果](../transport-recovery/REVIEW.md)

复现：将历史 SWI 源码 85cccf5 所在目录、以及从 753b38a 依照传输诊断说明应用归档风险补丁还原的原 Stage 1 runner 目录置于 PYTHONPATH，执行 python route-controls.py。不要应用后来的观测补丁来复现旧日志归并。脚本拦截网络并只写临时账本；IPv4 默认路由随环境变化。
