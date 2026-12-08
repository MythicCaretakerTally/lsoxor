# Changelog

## 0.1.0

- 首个版本：注册三个 dataset：
  - `defillama:chains` —— 按 TVL 降序的链清单（`limit` 1–200，缺省 50）与全部链合计；
  - `defillama:chain-tvl` —— 单链逐日 TVL（`chain` 缺省 `Ethereum`，`limit` 1–2000，
    缺省 365，取尾部）；
  - `defillama:stablecoins` —— 按流通量降序的美元稳定币（`limit` 1–100，缺省 30）与
    全部合计。
- 上游顺序不可信：链排行由包内按 `tvl` 降序重排。
- `chain-tvl` 把上游的 epoch **秒** 按 UTC 折成 `YYYY-MM-DD`，输出升序；404（链不存在）
  折 `not-covered`。
- 稳定币只收 `peggedUSD` 口径；从 587 KB 的响应里只保留五个字段，丢掉
  `chainCirculating` 等逐链拆分（dataset 载荷上限 512 KiB）。
- 三个 dataset 的轮询下限与缓存 TTL 都是 5 分钟。


---

📡 free trading signals — daily picks → [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
