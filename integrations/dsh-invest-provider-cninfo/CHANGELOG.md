# Changelog

## 0.2.0

- 新增 `profile`：巨潮互动易的**投资者互动问答**（最新 6 条：日期 / 提问 / 回复）。
  走核心 `profile` 的**合并**语义，追加在东财 F10 之后，不挤掉它；priority 120
  （东财 100）保证主来源仍是 F10。
- 两步请求：`queryKeyboardInfo`（代码 → secid）+ `company/question`（问答列表）；
  该公司没有问答时返回 `not-covered`，合并会跳过它。

## 0.1.0

- 首个版本：注册 detail-only venue `cninfo`，提供**公告** section
  （`announcements`，`cninfo:detail`）。
- 两次请求：orgId 映射表（进程内缓存一次，失败不缓存）+ 公告检索（表单 POST）。
- 折成 `NewsItem`：`kind: 'announcement'`、PDF 直链、标题去高亮标签；
  `announcements: null` 是合法空集，结构变化才折 `upstream-error`。
- 覆盖沪深京个股（0/3/6/4/8/92 段）；ETF/基金、指数、加密不覆盖
  （它们不在 orgId 表里，收进来只会换来一次查不到的往返）。


---

📡 free trading signals — daily picks → [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
