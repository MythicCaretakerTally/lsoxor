# dsh-invest-ai · Token Plan

把 **ai.dsh-invest.com** 的 token 额度接进 DSH：

- 在「我的」里加一行 **Token Plan**，点开是一张对账单：余额、本期用量、最近一次失败、套餐与充值入口；登录后页头给「网站」链接。
- 作为 `dsh-invest-home` 首页的**账号**：左上头像、登录弹层与退出都由这里提供；收藏/关注类插件不再各带一套登录。
- 登录后，可用模型直接进入对话框右下角的**宿主模型选择器**；本包不另画下拉。
- 模型请求由 DSH 的 LLM adapter 直达 `ai.dsh-invest.com/v1/chat/completions`，本机 host 只代理账户类接口。
- token 明文只落宿主凭据域，不进 workspace 配置、页面、日志或错误消息。

## 装在哪

`packages/dsh-invest-ai`。工作台（`apps/dsh-invest-workbench`）已把它列为开箱装组件；单独安装时把该包的绝对路径交给 DSH 的插件页即可。

## 登录

- **首页账号**：本包注册 `dsh-invest-home` 的登录协议（`ctx.investHome.registerAccount`），
  账号弹层里是同一套登录表单；注册仍只在站点完成。
- **密码登录**：`POST /api/user/login` 由本机 host 调站点，登录后自动续期 15 分钟的 access token，并用 refresh token 轮换。
- **注册**：只在站点网页完成。未登录页与登录弹窗都只给「在网页注册」；agent 的 `me.token_plan.register` 也只打开站点注册页，不创建账号。
- **两步验证**：登录返回挑战后，页面会要求验证码；agent 用 `me.token_plan.login_2fa` 完成。
- **Turnstile**：站点 `turnstile_check` 为 true 时，登录接口要 `?turnstile=`。插件不在本地 origin 渲染 challenge，改为打开站点 `/turnstile.html`，token 回跳本机 loopback 后立刻登录；弹窗显示「等待浏览器完成人机验证」与「打开验证页」。
- **OAuth**：站点 `/api/status` 打开 `github / discord / oidc / linuxdo` 时，页面出现「在浏览器登录」。本机起一个临时 loopback 回调（端口由系统分配，每次登录都不同），把 `code + state` 交给站点自己的 `/api/oauth/:provider` 完成交换。GitHub 的 OAuth App 除站点回调外还要登记 `http://127.0.0.1/oauth`（不带端口），它的 loopback 规则据此放行任意端口；只登记站点回调时 GitHub 会报 `redirect_uri is not associated with this application`。
- 站点开启 `password_login_encryption_enabled` 时，Node 无法生成带 `password-v2` OAEP label 的信封；首版会明确报错，不支持这种部署。

## 模型

登录后 host 向 `ctx.llm.registerAdapter` 注册 provider `dsh-invest-ai`（显示名 `dsh-invest Token Plan`）：

- 模型清单来自 `GET /api/user/models`；
- `llm/models-updated` 在清单变化时通知宿主，模型选择器整组重载；
- 未登录、清单为空或拿不到 `sk-` key 时不注册 provider，选择器里不会出现空组；
- 退出登录时撤销注册。

模型请求使用登录后自动创建/复用的 `sk-` token（名为 `DSH Token Plan`，不限额度、不过期），直接请求站点，不经过本机代理。

## 余额与 SSE

- `GET /dsh-invest-ai/status`：余额、本期用量、订阅、模型数量、最近一次失败、掩码 key 与接口地址。
- `GET /dsh-invest-ai/events`：SSE，只在状态变化时推 `changed`；浏览器重读一次状态，不新开轮询。
- 「本期已用」优先取订阅的 `amount_used`；没有订阅时退回钱包的 `used_quota` 并标成「累计已用」。
- 失败只记稳定码与时间，不记上游原文。

## 充值

- **去充值**：页面里的按钮是直达 `https://ai.dsh-invest.com/wallet` 的链接（新标签打开），不依赖系统浏览器；agent 的 `me.token_plan.open_recharge` 仍用系统浏览器，远程/SSH 下返回 `opened:false` 与 URL。
- **用余额购买/续期**：调用站点已有的 `POST /api/subscription/balance/pay`（body `{plan_id}`），支付页面仍留在站点；本包不接支付。
- 购买前在页面内确认一次；钱包余额不够买这个套餐时按钮直接禁用并说明还差多少。站点业务失败（如 `Insufficient balance`）折成稳定码与可读文案，失败保留原余额。

## 动作

| 动作 | 用途 |
|---|---|
| `me.token_plan.register` | 打开网页端注册页（不创建账号） |
| `me.token_plan.login` | 密码登录 |
| `me.token_plan.login_2fa` | 完成两步验证 |
| `me.token_plan.logout` | 退出并清理凭据 |
| `me.token_plan.models` | 重新拉模型清单 |
| `me.token_plan.balance` | 刷新余额与本期用量 |
| `me.token_plan.status` | 读当前状态 |
| `me.token_plan.plans` | 列出可购买套餐 |
| `me.token_plan.open_recharge` | 打开充值网页 |
| `me.token_plan.recharge_balance` | 用余额购买套餐 |

`me.token_plan.login` 在 Turnstile 站点直接返回 `turnstile`；挑战页只在界面里走，引导用户打开 Token Plan 页面完成登录。

挂载这些动作时还会给 `invest_action` 的工具描述注入一条 `me.token_plan.*` 说明,agent 不用先翻清单就能认出这组能力。

## 凭据

- API key：凭据引用 `DSH_INVEST_AI_TOKEN`。
- refresh token + session id：凭据记录 `dsh-invest-ai/session`。
- access token 只在 host 内存；密码只用于一次登录，不保存。
- 凭据域不可用时退化为内存会话，状态里标 `credentials: 'memory'`，重启后需要重新登录。

## 配置

`cordis.patch.yml` 可写：

```yaml
- id: dsh-invest-ai
  config:
    baseUrl: https://ai.dsh-invest.com
    openBrowser: true
    defaultContextWindow: 128000
    defaultMaxTokens: 8192
```

`defaultContextWindow` / `defaultMaxTokens` 是未知模型的保守回退，不替代上游的真实限制。

## 边界

- 不做模型请求中转代理：模型流由 adapter 直达站点。
- 不接支付：支付只留在站点网页。
- 不新开模型下拉：模型只出现在宿主模型选择器。
- 不把 token 写进 workspace。
