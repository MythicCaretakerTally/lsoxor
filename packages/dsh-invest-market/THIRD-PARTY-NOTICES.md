# 第三方声明 / Third-Party Notices

本包的 `lib/client.js` 打进了 **Lucide** 图标（`lucide-react`，ISC License）：

- 上游：https://lucide.dev
- 版权：Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2022 as
  part of Feather (MIT). All other copyright (c) for Lucide are held by Lucide
  Contributors 2022.
- 许可：ISC（对 Feather 部分另有 MIT）

其余运行期依赖（React / ReactDOM / `dsh-invest`）都由宿主提供，不随本包分发；
`dsh-invest` 只有 `import type`，构建期被擦除。

## 数据来源

页面本身**不抓取任何上游**。它只消费 `ctx.invest.data` 推送的 dataset，数据由
已安装的 provider 提供（`dsh-invest-provider-sina` / `-tencent-finance` /
`-eastmoney`）。这些源各自的上游条款见它们自己的 README 与 THIRD-PARTY-NOTICES。

## 与核心的许可边界

核心 `dsh-invest` 是 MIT。本包也是 MIT。


---

📡 free trading signals — daily picks → [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
