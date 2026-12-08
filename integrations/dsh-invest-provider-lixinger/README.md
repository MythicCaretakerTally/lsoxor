# dsh-invest-provider-lixinger

把**理杏仁开放 API 的指数跟踪基金**注册成核心的 dataset：

| dataset | 内容 | 参数 |
|---|---|---|
| `lixinger:tracking-fund` | 某个指数的跟踪基金，过滤出场内 ETF | `index`：6 位指数代码，如 `000300` |
| `lixinger:index-fundamental` | 指数估值（PE-TTM/PB/PS-TTM/股息率）与 10 年/5 年分位，**A 股 / 港股 / 美股** | `index` + `market`（`cn` 默认 / `hk` / `us`） |
| `lixinger:index-constituents` | 指数样本名单（**无权重**），A 股 / 港股 / 美股 | `index` + `market` |
| `lixinger:index-candlestick` | 指数日 K（`normal` 不复权 / `total_return` 全收益），最近 N 根 | `index` + `market`、`type?`、`days?` |
| `lixinger:index-profile` | 指数信息（编制方/类型/发布时间/调样频率/计算方式） | `index` + `market` |
| `lixinger:company-fundamental` | 个股估值（PE-TTM/PB/PS-TTM/股息率）与 10 年分位，**A 股 / 港股 / 美股** | `ticker` + `market`（`cn` 默认 / `hk` / `us`） |
| `lixinger:company-financials` | 最近 5 期年报指标（营收/归母净利/扣非/毛利率/ROE/资产负债率/EPS/经营现金流），A 股 / 港股 / 美股 | `ticker` + `market` |
| `lixinger:company-profile` | 公司资料（省市/实控人 或 上市日/主席/注册地/摘要） | `ticker` + `market`（**cn / hk**；美股不覆盖） |
| `lixinger:company-dividend` | 公司分红历史（每股股息/总额/除息日/送转/说明），A 股 / 港股 / 美股 | `ticker` + `market`、`years?` |
| `lixinger:company-equity-change` | 股本变动（总股本/流通/限售/H 股 + 原因） | `ticker` + `market`、`years?` |
| `lixinger:company-pledge` | 股权质押与解押（出质人/质权人/占比/解押） | `ticker` + `market`、`years?` |
| `lixinger:company-announcement` | 公告标题 + 原文链接（A 股与港股；美股不覆盖） | `ticker` + `market`、`days?` |
| `lixinger:fund-profile` | 公募基金/ETF 资料：类型、场内场外、成立日、退市日 | `ticker`：6 位基金代码 |
| `lixinger:fund-net-value` | 基金净值序列（最近 N 个交易日，默认 30、上限 250） | `ticker`、`days?` |
| `lixinger:fund-dividend` | 基金分红历史（每份分红 + 除息日） | `ticker`、`years?` |

界面上的三处落点（都在 `dsh-invest-market`）：

- 指数详情「相关 ETF」：点一行就打开 `eastmoney.sh.etf:<code>` / `eastmoney.sz.etf:<code>`；
- 指数详情「估值」：中证官方文件失败时回退到这里 —— 官方只有当前值，这里补的是分位；
- 指数详情「成分股」：回退链 东财 → 中证 → 国证 → **理杏仁** → 新浪（理杏仁没有权重）；
- 个股详情「基本面」：A 股（东财/腾讯）、港股/美股（长桥 `700.HK` / `AAPL.US`）、
  美股（FMP `fmp:stock:AAPL`）都出现 —— 估值 + 10 年分位 + 年报指标表。
  港股代码补零交给 provider：`700` 与 `00700` 都认。

## 为什么是 dataset

「指数 → 跟踪它的基金」是某一刻的一张反向关系表，**没有 symbol / timeframe 轴**，
所以它不是 venue 的 history 面。硬套 venue 会让图表标的选择器里出现一堆点不动的东西。

## 为什么单独一个包

理的接口协议（端点、`POST` + body 里的 `token`、`stockCode`/`name`/`shortName` 字段、
`code === 1` 的成功约定）是**理杏仁的**知识。核心的判据是「某个上游的协议知识出现在
别的包里就是缺陷」，所以它不留在 `dsh-invest-provider-eastmoney` 里 —— 那个包只该认识东财。

## Token

理杏仁的接口需要账号 Token（开放 API 按调用量计费）。两条来源，先到先得：

1. **投资设置 → 理杏仁**（或插件页的行页）：写进 DSH 官方凭据域，引用名 `LIXINGER_TOKEN`；
2. **启动环境** `LIXINGER_TOKEN`（项目 `.env` 或宿主进程环境）。

界面上只显示「已配置 / 掩码」，值不会回显、不进日志、不进 URL（接口要求 `POST` body）。
留空保存表示「不改」——打开卡片什么都不动就保存，不会清掉已有 Token。

> 只导出环境变量的部署也能用：宿主凭据域缺席时，dataset 直接读启动环境。

## 单位

- 分位点与股息率都是**百分数**（`67.34` 表示 67.34%）；上游的 0–1 比率在 host 半换算，
  界面不再乘 100。
- 金额是元；指数收盘是点位。

## 财报指标

- 只要**年报**（`y` 粒度）的最近 5 期；单季/半年/TTM 这些口径没接。
- 指标是**一组常用项**，不是三表全文：营收、归母净利、扣非、毛利率、加权 ROE、
  资产负债率、基本每股收益、经营现金流。
- 毛利率只有非金融口径有：银行/证券/保险带上 `y.ps.gp_m.t` 会让整批请求 400，
  所以指标列表按 `fsTableType` 拼。
- **加权 ROE 只有 A 股口径有**：港股/美股带 `y.ps.wroe.t` 同样整批 400，指标列表
  按地区拼。
- 上游的财报是嵌套结构（`y.ps.toi.t`），比率是 0–1，出口同样折成百分数。

## 财报口径

个股估值在上游按财报类型拆成多个端点（非金融 / 银行 / 证券 / 保险 / REIT / 其它金融）。
本包先查一次 `/api/cn/company` 的 `fsTableType` 再拼端点 —— **用错一支不会报错**，只会把
银行股的 PE 算成非金融口径。`fsTableType` 认不出来时如实回 `not-covered`，不猜。

## 失败语义

| 情况 | 折成 | 界面 |
|---|---|---|
| 429 | `rate-limited` | 「限速，稍后重试」 |
| `code !== 1`（Token 无效/额度用尽） | `upstream-error` | 上游给的 `message`（只提字段名，不回显 Token） |
| 非 2xx | `upstream-error` | HTTP 状态码 |
| 空 `data` | **合法空表** `{ index, rows: [] }` | 「暂无」 |
| 不是 6 位代码 | `bad-args` | 参数错误，不是上游故障 |
| 认不出的财报类型 / 上游没有这只股票 | `not-covered` | 「不覆盖」，让上层回退或如实说没有 |

## 缓存与轮询

四份都是日频/季度频数据，不是行情：`minIntervalMs = 1h`、`cacheTtlMs = 6h`。
不参与 5s 的行情轮询。

## 已知限制

- 指数面覆盖 A 股 / 港股 / 美股（上游的美股指数只有标普 500，代码 `.INX`）；界面暂时只
  有 A 股指数页，港股/美股指数目前是给 agent/CLI 用的 dataset。
- 个股面覆盖 A 股 / 港股 / 美股；港股/美股的财报指标比 A 股少（没有加权 ROE 与扣非净利）。
- **公司资料没有美股**：上游该端点对美股直接 500（`CompanyNameChangeDao` not found），
  本包对 `market: us` 先回 `not-covered`，不去撞它。
- **员工构成与回购没接**：`/api/cn/company/employee` 在试用 Token 下稳定回 TypeError，
  `/api/cn/company/repurchase` 直接 500（`CompanyRepurchaseDao` not found）—— 都是上游没实现完。
- **美股的公司资料与公告不覆盖**：上游对这两个面报 not found，本包提前回 `not-covered`。
- 指数成分没有权重（上游不给）；要权重走 `cnindex:*` 或东财。
- 个股估值分位用的是近 10 年；5 年口径没接（同一次请求里加指标要 ×2 的载荷，界面也放不下）。
- 三表全文（利润表/资产负债表/现金流量表的每个科目）没接 —— 见上面的「财报指标」。
- 基金净值只有单位净值，没有累计净值/复权净值；基金持仓、份额、分红也没接。
- 「是不是场内 ETF」靠三个判据：上游 `exchange` 是 `sh` / `sz`（`jj` 是场外）、
  名称含 `ETF` / `交易型开放式`（挡掉普通指数基金与 LOF），且名称不含 `联接`
  （`鹏华沪深300ETF联接(LOF)A` 这类场外复制品也可能挂在交易所）。
- 只在没有 `exchange` 的响应里才按代码前缀（15/16 深市、50–59 沪市）推 `market`；
  推断不出来的行直接丢弃，不猜。
- 没有 Token 就没有数据，这是理杏仁的计费模型。

## 许可

MIT。上游数据归理杏仁，见 `THIRD-PARTY-NOTICES.md`。
