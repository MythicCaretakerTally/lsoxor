# dsh-invest-provider-cninfo

把**巨潮资讯的上市公司公告**注册进核心 `dsh-invest` 的**标的详情面板**。

装上它，沪深京个股的详情面板会多出一个「公告」tab：

```text
标的详情:  资讯 | 公告 | 简况 | 盘口
```

卸掉它，公告 tab 显示空态 —— 不会报错，也不会影响其它 tab。

## 为什么是独立 section

公告与个股新闻**形状相同**（`NewsFeed`），但**不能塞进 `news`**：核心对同一个
section 的多个 provider 是**回退链**而不是合并（`host/detail/service.ts` 取第一个
成功的）。放进 `news` 只有两种结果 —— 要么挤掉东财的个股新闻，要么永远轮不到。

所以这个包贡献的是核心的新 section `announcements`，与 `news` 各走各的回退链。

## 提供什么

| 面 | 内容 |
|---|---|
| venue | `cninfo`（`markets: []` 的 detail-only manifest） |
| section | `announcements`（公告）、`profile`（投资者互动问答） |
| 覆盖 | 沪深京**个股**：`0/3/6/4/8/92` 段 |
| 不覆盖 | ETF/基金（不在 orgId 映射表里）、指数、港股/美股、加密 |
| 每页 | 缺省 20 条，上限 50；`nextCursor` 是页码 |

条目字段：`id`（公告 id）、`title`、`source`（证券简称）、`publishedAt`、
`url`（PDF 直链，`static.cninfo.com.cn`）、`kind: 'announcement'`、
`summary`（公告类型，如「年度报告」）。

## 简况里的投资者互动

`profile` 在核心是**合并**语义（多个 provider 的段落拼成一份文档），所以本包
贡献的「最新问答」表会**追加在东财 F10 之后**，不挤掉它。这也是本包 priority
设成 120（东财是 100）的原因：主来源必须是 F10。

互动易两步：`queryKeyboardInfo`（代码 → `secid`）+ `company/question`
（问答列表）。没有问答时返回 `not-covered` —— 合并会跳过它，不会留下一张空表。
沪市大多数公司没有互动易记录，表现就是简况里没有这一段（不是错误）。

## 两次请求

1. **代码 → orgId**：`new/data/szse_stock.json`（约 6200 条）。
   orgId 不是能算出来的（`601318→9900002221`、`601398→jjxt0000019`），只能查表。
   映射表在 provider 实例里**缓存一次**，拉失败不缓存。
2. **公告检索**：`new/hisAnnouncement/query`，表单 POST，`stock=<code>,<orgId>`。

## 失败语义

| 情况 | 结果 |
|---|---|
| 上游 `announcements: null` | `ok: true` + 空 `items`（这只标的确实没有公告） |
| 映射表里没有这个代码 | `not-covered` |
| 映射表读失败 | `upstream-error`（可重试，下次读重拉） |
| 429 | `rate-limited`（可重试） |
| 404 / 410 | `not-covered` |
| JSON 形状变了 | `upstream-error`（**不**当空表） |

所有失败都折成结果对象，不抛异常：一个 tab 失败不该让面板整块变成重试卡。

## 数据完整性

- 不下载公告正文、不解析 PDF；面板给的是标题 + 类型 + PDF 链接。
- 上游 `announcementTime` 是毫秒时间戳；缺时间戳的条目会被丢弃（不编时间）。
- 标题里的高亮标签（`<em>`）在折 `NewsItem` 时去掉。
- 同一页里重复的公告 id 只留一条。

## 安装

```bash
pnpm add dsh-invest-provider-cninfo
```

它是独立插件：装进 profile 后由宿主加载，不需要浏览器半。

## 许可

MIT。上游端点是公开接口，没有 SLA；使用前请自行确认服务条款。
