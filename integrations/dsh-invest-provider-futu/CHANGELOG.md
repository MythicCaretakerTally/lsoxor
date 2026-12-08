# Changelog

## Unreleased

- 新增原生交易：本机 FutuOpenD WebSocket 的 Futu 模拟账户（`testnet`，`TrdEnv_Simulate=0`）与真实账户（`live`，`TrdEnv_Real=1`），与现有本地 `paper` 并存。下单 / 查单 / 当日挂单 / 撤单 / 资金与持仓快照 / 私有推送；不需要 API Key，不保存交易密码、不自动解锁。
- 交易传输新增 `connID` / 每连接单调 `PacketID`、推送帧（2208/2218）与响应多路复用、`onPush`/`onDisconnect`；64 位整数（orderID/accID/connID）用 bigint 保留精度。
- 交易所适配器 `futu`：只读 `Trd_GetAccList` 探针、每个 `TrdAcc × 授权市场` 账户卡（`market` 写 `hk-<accID>` 等 token）、聚合行情 venue `futu`（目录 / K 线 / 推送委派四个行情 venue）。


- 修复 OpenD 未启动时把宿主进程带崩：连接失败不再留下未消费的 Promise 拒绝（宿主对未处理的拒绝是 fail-loud），下一次读取会重新连接；握手失败时关掉已打开的连接。
- 目录改成 `Qot_GetStaticInfo` 全市场拉取（港股/美股/沪股/深股），退市行过滤；删除内置蓝筹种子，OpenD 未连接时目录明确失败。

## 0.1.0

- 新增四个 venue（`futu.hk` / `futu.us` / `futu.sh` / `futu.sz`）：`1m / 5m / 15m / 30m / 1h / 1d`。
- 走本机 FutuOpenD 的 WebSocket 33333；协议帧与最小 protobuf 编解码自带，无运行期依赖。


---

[📡 free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
