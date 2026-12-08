# 安全策略

## 支持的版本

| 版本 | 支持 |
| --- | --- |
| `latest`（npm 默认 tag） | 是 |
| `next`（候选 tag） | 是，仅限最新一版 |
| 更早的版本 | 否，请先升级 |

DSH 宿主的兼容范围见 [COMPATIBILITY.md](./COMPATIBILITY.md)。

## 报告漏洞

不要开公开 issue。用 GitHub 的[私密漏洞报告](https://github.com/LinXueyuanStdio/dsh-invest/security/advisories/new)，
或发邮件到 `support@dsh-invest.com`。

报告里请写：受影响版本、DSH 版本、复现步骤、影响面。日志与截图请先去掉令牌、账户、持仓与路径。

## 范围

重点关注：

- 凭据的读取、落盘、日志与接口返回（DSH 凭据域、工作区 `.env`、provider 配置）。
- `/dsh-invest/*` 路由的 loopback 与 token 门；跨工作区读写。
- 下单门、审批队列、风控规则与执行会话的越权路径。
- provider 插件与宿主之间的信任边界；插件能否读到不属于自己的凭据或工作区。
- 遥测上报是否泄露账户、持仓、标的代码或请求体。

不在范围：上游数据源自身的漏洞、DSH 宿主本身的漏洞（请报给上游）、使用者自己配置的弱口令或泄露的 Key。

## 处理

收到报告后先确认影响面，再决定修复与披露时间。修复发布后会在 GitHub Security Advisory 与
CHANGELOG 里说明；报告者可以选择署名。


---

📡 free trading signals — daily picks → [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
