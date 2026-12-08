# Changelog

## Unreleased

- 报价卡片的回包对齐键改成 `key`(核心自选报价面去掉了 `instrumentId`);画布自己的卡片订阅 id 不变。
- 画布铺满整个面板：不再吃一级导航条的内边距，导航的玻璃胶囊直接浮在方格上；
  底部的缩放 / 只读 / 提示件按导航几何抬到横栏上方，窄屏也不会被盖住。
- `canvas.apply_ops`：一次事务最多 200 条操作，只写一次盘；失败不产生半成品，返回变化摘要。
- 省略 x/y 的新卡落在现有内容右侧，不再压住第一张卡。

## 0.1.0

- 第一版:多画布(`<workspace>/.dsh/invest/canvas/<slug>/layout.json`)、自由卡片与
  网格/辅助线吸附、有向连线、每张卡片的场景订阅、窄屏只读、`canvas.*` 宿主动作。


---

📡 daily picks: [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
