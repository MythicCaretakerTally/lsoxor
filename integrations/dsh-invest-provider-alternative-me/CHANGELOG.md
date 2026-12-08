# Changelog

## 0.1.0

- 首个版本：注册 dataset `alternative-me:fear-greed`（Alternative.me 加密恐慌贪婪指数）。
- 参数 `limit`（1–1000，缺省 30）：上游 `limit=0` 表示全量历史，下限钉在 1 是为了不越过
  dataset 的 512 KiB 载荷上限。
- 载荷 `{ latest?, points }`：`points` 按日期升序（上游是倒序），`latest` 是最后一条；
  `data: []` 是合法空，此时没有 `latest`。
- 时间戳是秒级，取日按 UTC（+08 时区按本地取日会整条序列错一天）。
- 错误：参数错 `bad-args`、429 `rate-limited`、5xx / 坏形状 `upstream-error`。
- 轮询下限与读缓存 TTL 都是 1 小时。
