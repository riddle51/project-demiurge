# Stage 2 CONNECT 断连专项调查

- **历史事件**：2026-12-11 03:12:11 UTC，第 27 笔，代理 TCP 已建立；等待代理 CONNECT 状态时遇到 `RemoteDisconnected`，54.68 ms。未到目标 TLS，也未发出模型 HTTP 请求。前 26 次串行 Wake 均返回 200；全段 158 秒，失败前一次派发间隔 6.55 秒，在此前约 3.69–12.88 秒的正常范围内。Stage 1 续跑曾通过代理连续收到 35 条真实回执。不支持固定“第 27 笔封顶”、模型拒绝或服务端 Token 门禁的解释。
- **非推理复测**：在已重新启动的同一云执行环境上，使用标准库 HTTP/1.1 CONNECT、相同配置的 HTTPS 代理选择、不绕开代理，成功后仅作目标 TLS 证书及主机名验证。串行共 34 次，每次独立连接，目标间以约 4.5 秒起步间隔安排，慢连接不会并发；每次 socket 超时 12 秒。对照为同一代理访问千问文档主站。没有凭据、没有对目标发送 HTTP 请求、更没有模型调用。复测不能证明当时的代理进程或上游路径完全相同。
- **结果**：MaaS 27/28 通过（成功 CONNECT 中位数 5.08 s，范围 4.38–11.79 s），另有一次 CONNECT 等待 12.01 s 超时；前后 MaaS 样本均通过。文档站 6/6 通过（CONNECT 中位数 4.46 s）。未重现 54.68 ms 的立即断开。这证明复测窗口发生过单次 MaaS 隧道等待异常，不能从如此小的对照认定目标特有故障，更不能用这次超时解释或归因历史 EOF。延长超时可能只对复测的等待类故障有帮助，不解决原始远端主动断开。
- **结论**：故障边界是执行环境代理到 MaaS 的隧道建立阶段；原始主动断开属于何种代理策略、代理故障或代理上游异常，缺少 03:12:11 UTC 的代理 CONNECT/上游事件日志，无法进一步区分。原账本哈希未变；未重开 Stage 2、不补发第 27 槽，无新增模型费用，未变更代码或安全门禁。

## 脱敏探针逐次记录

```jsonl
{"probe":1,"destination":"control","utc":"2026-12-11T05:59:52.363916+00:00","stage":"done","dns_ms":0.03,"tcp_ms":0.15,"connect_ms":5630.36,"tls_ms":9.8,"tls":"TLSv1.3","ok":true}
{"probe":2,"destination":"maas","utc":"2026-12-11T05:59:58.406727+00:00","stage":"done","dns_ms":0.03,"tcp_ms":0.28,"connect_ms":4435.26,"tls_ms":5.7,"tls":"TLSv1.3","ok":true}
{"probe":3,"destination":"maas","utc":"2026-12-11T06:00:03.248363+00:00","stage":"done","dns_ms":0.03,"tcp_ms":0.13,"connect_ms":6974.45,"tls_ms":2.86,"tls":"TLSv1.3","ok":true}
{"probe":4,"destination":"maas","utc":"2026-12-11T06:00:10.626178+00:00","stage":"done","dns_ms":0.13,"tcp_ms":0.12,"connect_ms":4487.68,"tls_ms":2.75,"tls":"TLSv1.3","ok":true}
{"probe":5,"destination":"maas","utc":"2026-12-11T06:00:15.517204+00:00","stage":"done","dns_ms":0.02,"tcp_ms":0.13,"connect_ms":4382.15,"tls_ms":2.74,"tls":"TLSv1.3","ok":true}
{"probe":6,"destination":"control","utc":"2026-12-11T06:00:20.302588+00:00","stage":"done","dns_ms":0.02,"tcp_ms":0.11,"connect_ms":4410.93,"tls_ms":3.33,"tls":"TLSv1.3","ok":true}
{"probe":7,"destination":"maas","utc":"2026-12-11T06:00:25.117412+00:00","stage":"done","dns_ms":0.02,"tcp_ms":0.11,"connect_ms":4437.78,"tls_ms":2.72,"tls":"TLSv1.3","ok":true}
{"probe":8,"destination":"maas","utc":"2026-12-11T06:00:29.958564+00:00","stage":"done","dns_ms":0.02,"tcp_ms":0.11,"connect_ms":5193.25,"tls_ms":2.95,"tls":"TLSv1.3","ok":true}
{"probe":9,"destination":"maas","utc":"2026-12-11T06:00:35.555275+00:00","stage":"done","dns_ms":0.03,"tcp_ms":0.19,"connect_ms":5435.19,"tls_ms":2.67,"tls":"TLSv1.3","ok":true}
{"probe":10,"destination":"maas","utc":"2026-12-11T06:00:41.393847+00:00","stage":"done","dns_ms":0.02,"tcp_ms":0.16,"connect_ms":4496.11,"tls_ms":3.35,"tls":"TLSv1.3","ok":true}
{"probe":11,"destination":"maas","utc":"2026-12-11T06:00:46.293928+00:00","stage":"done","dns_ms":0.03,"tcp_ms":0.12,"connect_ms":4411.61,"tls_ms":3.15,"tls":"TLSv1.3","ok":true}
{"probe":12,"destination":"control","utc":"2026-12-11T06:00:51.109195+00:00","stage":"done","dns_ms":0.03,"tcp_ms":0.12,"connect_ms":4479.05,"tls_ms":3.08,"tls":"TLSv1.3","ok":true}
{"probe":13,"destination":"maas","utc":"2026-12-11T06:00:55.991878+00:00","stage":"done","dns_ms":0.03,"tcp_ms":0.12,"connect_ms":4890.49,"tls_ms":3.12,"tls":"TLSv1.3","ok":true}
{"probe":14,"destination":"maas","utc":"2026-12-11T06:01:01.286153+00:00","stage":"done","dns_ms":0.02,"tcp_ms":0.11,"connect_ms":5119.74,"tls_ms":3,"tls":"TLSv1.3","ok":true}
{"probe":15,"destination":"maas","utc":"2026-12-11T06:01:06.809557+00:00","stage":"done","dns_ms":0.02,"tcp_ms":0.12,"connect_ms":4476.71,"tls_ms":2.44,"tls":"TLSv1.3","ok":true}
{"probe":16,"destination":"maas","utc":"2026-12-11T06:01:11.689615+00:00","stage":"done","dns_ms":0.02,"tcp_ms":0.11,"connect_ms":4532.68,"tls_ms":4.65,"tls":"TLSv1.3","ok":true}
{"probe":17,"destination":"maas","utc":"2026-12-11T06:01:16.627514+00:00","stage":"done","dns_ms":0.02,"tcp_ms":0.11,"connect_ms":5697.27,"tls_ms":4.21,"tls":"TLSv1.3","ok":true}
{"probe":18,"destination":"control","utc":"2026-12-11T06:01:22.730069+00:00","stage":"done","dns_ms":0.02,"tcp_ms":0.96,"connect_ms":8079.53,"tls_ms":3.02,"tls":"TLSv1.3","ok":true}
{"probe":19,"destination":"maas","utc":"2026-12-11T06:01:31.214073+00:00","stage":"done","dns_ms":0.04,"tcp_ms":0.4,"connect_ms":4645.02,"tls_ms":3.79,"tls":"TLSv1.3","ok":true}
{"probe":20,"destination":"maas","utc":"2026-12-11T06:01:36.263780+00:00","stage":"done","dns_ms":0.03,"tcp_ms":0.6,"connect_ms":6101.58,"tls_ms":3.32,"tls":"TLSv1.3","ok":true}
{"probe":21,"destination":"maas","utc":"2026-12-11T06:01:42.769739+00:00","stage":"done","dns_ms":0.02,"tcp_ms":0.53,"connect_ms":5079.59,"tls_ms":2.36,"tls":"TLSv1.3","ok":true}
{"probe":22,"destination":"maas","utc":"2026-12-11T06:01:48.252988+00:00","stage":"done","dns_ms":0.02,"tcp_ms":0.3,"connect_ms":7271.96,"tls_ms":3.82,"tls":"TLSv1.3","ok":true}
{"probe":23,"destination":"maas","utc":"2026-12-11T06:01:55.929554+00:00","stage":"done","dns_ms":0.03,"tcp_ms":0.54,"connect_ms":4493.4,"tls_ms":3.17,"tls":"TLSv1.3","ok":true}
{"probe":24,"destination":"control","utc":"2026-12-11T06:02:00.827031+00:00","stage":"done","dns_ms":0.02,"tcp_ms":0.7,"connect_ms":4442.6,"tls_ms":3.4,"tls":"TLSv1.3","ok":true}
{"probe":25,"destination":"maas","utc":"2026-12-11T06:02:05.674114+00:00","stage":"done","dns_ms":0.03,"tcp_ms":0.56,"connect_ms":11788.7,"tls_ms":15.87,"tls":"TLSv1.3","ok":true}
{"probe":26,"destination":"maas","utc":"2026-12-11T06:02:17.880989+00:00","stage":"done","dns_ms":0.04,"tcp_ms":0.46,"connect_ms":5827.98,"tls_ms":5.47,"tls":"TLSv1.3","ok":true}
{"probe":27,"destination":"maas","utc":"2026-12-11T06:02:24.116142+00:00","stage":"done","dns_ms":0.03,"tcp_ms":0.36,"connect_ms":6835.39,"tls_ms":4.03,"tls":"TLSv1.3","ok":true}
{"probe":28,"destination":"maas","utc":"2026-12-11T06:02:31.356442+00:00","stage":"done","dns_ms":0.03,"tcp_ms":0.11,"connect_ms":5504.49,"tls_ms":3.74,"tls":"TLSv1.3","ok":true}
{"probe":29,"destination":"maas","utc":"2026-12-11T06:02:37.265207+00:00","stage":"done","dns_ms":0.03,"tcp_ms":0.28,"connect_ms":5626.9,"tls_ms":6.22,"tls":"TLSv1.3","ok":true}
{"probe":30,"destination":"maas","utc":"2026-12-11T06:02:43.299063+00:00","stage":"connect","dns_ms":0.03,"tcp_ms":0.41,"connect_ms":12012.4,"ok":false,"exception":"TimeoutError","errno":null}
{"probe":31,"destination":"maas","utc":"2026-12-11T06:02:55.712531+00:00","stage":"done","dns_ms":0.02,"tcp_ms":0.42,"connect_ms":4390.67,"tls_ms":4.28,"tls":"TLSv1.3","ok":true}
{"probe":32,"destination":"maas","utc":"2026-12-11T06:03:00.508342+00:00","stage":"done","dns_ms":0.03,"tcp_ms":0.16,"connect_ms":4473.78,"tls_ms":4.21,"tls":"TLSv1.3","ok":true}
{"probe":33,"destination":"maas","utc":"2026-12-11T06:03:05.387018+00:00","stage":"done","dns_ms":0.03,"tcp_ms":0.29,"connect_ms":6519.65,"tls_ms":2.96,"tls":"TLSv1.3","ok":true}
{"probe":34,"destination":"control","utc":"2026-12-11T06:03:12.310327+00:00","stage":"done","dns_ms":0.03,"tcp_ms":0.21,"connect_ms":4391.45,"tls_ms":3.81,"tls":"TLSv1.3","ok":true}
```
