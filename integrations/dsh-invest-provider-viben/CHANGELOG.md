# Changelog

## 0.4.0

- **登录/注册移出首页**:首页账号由 `dsh-invest-ai` 提供,本包不再注册登录协议,删除
  浏览器半的认证面板与登录相关 i18n/样式;host 的 OAuth、session 与邮箱登录路由保留。
- **云 trace 移到 `dsh-invest-telemetry`**:本包删除 `src/host/telemetry.ts` 与
  `@opentelemetry/*` 依赖,改为注入 `ctx.investTrace`,只包自己的出站 fetch 与路由。
- 首页默认 tab 提名仍为 `discover`。

## Unreleased

- **移出开箱装**:改为只发 `next`(`dsh.releaseChannels`),不再随 `dsh-invest-workbench`
  安装;单独安装用 `dsh-invest-provider-viben@next`。

- **移除「今天炒什么」的残留实现**：卡片、详情、`viben:today` dataset 与对应测试都已经
  没有注册入口；功能迁到 `dsh-invest-home`，本包只保留关注 / 推荐两个 tab。

- **云 trace 的 OTel 依赖改成可选依赖**：`@opentelemetry/*` 由包管理器随包安装、兼容版本
  复用，装不上只降级（云 trace 默认仍可用）。`@opentelemetry/api` 兼容 `1.9.x` 与 `1.10.x`
  （`>=1.9.1 <1.11.0`；SDK 2.12 的 peer 元数据还写着 `<1.10`，运行时已验证 1.10 可用）。

- **「今天炒什么」卡的失败态与首页其它卡统一**：body 只答原因（两行以内）并给「重试」，
  状态词交给外框状态章；配色从涨跌红换成警告琥珀，不再套第二层卡片框。

- 首页「热榜」重做：同花顺人气榜改成「名次 | 名称/归因 | 涨跌幅」三列（前三名有层级，归因退到第二行），涨跌幅与名称首行对齐；7×24 快讯改成时钟 + 标题即链接，与标题重复的摘要不再画第二遍；两块各自有加载骨架、空态与可重试的失败。宽档（全局面板 ≥900px）两块并排：榜单列定宽 440px，快讯在 ≥1220px 分两栏、≥1600px 分三栏；「查看更多」的整页 50 行在 ≥1100px 分两栏、≥1700px 分三栏。
- 同花顺热榜加「查看更多」：打开页面栈里的 `viben:hot` 整页，画完整 50 名，带名次变化、连板/人气标签与归因；页面栈缺席时只是少了这个入口。

- 移除「今天炒什么」卡片、dataset 与宿主注册；Viben 只保留登录/账号。Trending（热榜）改为订阅 `ths:hot-list` 与 `eastmoney:flash`，不再使用 Viben 的金融接口。

- 首页「今天炒什么」卡：第一条作为导语放大（标题 + 摘要），其余退成紧凑列表；顶部增加条数与总赞数摘要。

## [0.1.0] - 2026-11-18

0.1.0 从未发布到 registry；这里合并了原 `Unreleased` 的今天炒什么卡与发现 tab 删除，
发布任务按这一版直接落日期即可，不需要再升版本。

### Added

- 首页「今天炒什么」卡：host 注册 `viben:today` dataset（复用 feed 客户端读
  `api/moments/feed?feed_type=latest`，60s 轮询；429 折 `rate-limited`，空流是
  `{ rows: [] }`）与卡片元数据；浏览器半在 `dsh-invest-home.cards` /
  `dsh-invest-home.card-details` 注册卡片与详情（6–8 条动态、代码 chip 进东财标的详情）。
- 新插件 `dsh-invest-provider-viben`：把 Viben 社区接进 `dsh-invest-home` 首页。
  - host 半：`/dsh-invest-viben/*` 只读代理 + 登录/注册（仅本机、会话只在内存、响应不含 cookie）。
  - 浏览器半：登录协议注入 `ctx.investHome`，三个 tab（关注 / 推荐 / 热榜）
    注入 `dsh-invest-home.tabs` 席位；发现页由 `dsh-invest-home` 内建。
  - `baseUrl` 配置（volatile，默认 `https://viben.linxueyuan.online`；本地开发改成 `http://localhost:3000`）。
  - 数据态：加载 / 空 / 未登录（关注流）/ 失败可重试；热榜缺快照时退回热门搜索并标明来源。

### Changed

- 发现 tab 由 `dsh-invest-home` 内建，viben 不再注册它（只保留关注 / 推荐 / 热榜）；
  默认 tab 仍提名 `discover`，指向 home 的内建发现页。
- **登录改成浏览器 OAuth**:点击 GitHub/Google 打开系统浏览器,Viben 完成登录/注册后
  把 JWE session 回调到 `127.0.0.1:<port>/oauth`；浏览器面板不再收集邮箱密码。
- **登录自动打开授权页**:host 用系统默认浏览器打开(`open`/`xdg-open`/`cmd start`),
  可用 `openBrowser: false` 关闭；SSH/远程或打不开时，浏览器半自动退化为弹窗/同标签页
  (`tabUrl` + `returnUrl`，回调后自动回到 DSH)。
- **修正自定义域下的 `invalid_state`**:授权前先预检回调域；如果 Viben 的
  `NEXT_PUBLIC_APP_URL` 指向 `*.vercel.app` 而 `baseUrl` 是自定义域，就把浏览器改到
  回调域发起授权，`oauth_state` cookie 与回调同域。
- **本地缓存**:`$DSH_HOME/invest/cache/viben.sqlite` 存 bearer 会话与 feed/hot 响应
  (60s 新鲜、失败回退 24h，登录后的 key 带用户 id)；host 启动后台预热，浏览器启动
  `preload()`，并发请求去重。
- **默认 tab = 发现**：注册时提名 `discover`，匿名首屏先给内容。
- **未登录的关注流就地给登录按钮**；加载态改成骨架卡；空态/错误态统一 radius 10、
  字重 500；卡片边框与业务蓝换成宿主 token；认证弹窗主按钮吸底。
- **登录注册重做**：认证面板改成「登录 / 注册」两档，注册字段（邮箱 / 用户名 / 显示名 / 密码）、
  字段级校验、密码强度、显示/隐藏密码；错误码新增 `account-taken` / `invalid-register-input` /
  `rate-limited` / `register-failed`。协议入口 `LoginPanel` 改名为 `AuthPanel`（同时负责两种模式）。


---

📡 Signals: [free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
