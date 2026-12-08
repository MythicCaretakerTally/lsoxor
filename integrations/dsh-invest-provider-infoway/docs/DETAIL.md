Nine markets under one API key: US, Hong Kong, China A-shares, Japan, India, Korea, Taiwan, crypto and FX/metals. Each market is its own venue with a symbol directory, multi-timeframe K-lines (1m–1M) and order-book depth. Local paper trading estimates queue positions from depth snapshots and supports partial fills and cancellation. Replay uses historical bars. No orders reach a real account.

Quotes come from Infoway over HTTPS; the key lives under Invest → Settings → Data sources → Infoway, or in `INFOWAY_API_KEY` in `.env`. The free plan allows about one request per second, roughly half a year of intraday history and a subset of symbols; the plugin backs off automatically on HTTP 429 and keeps a 6-hour catalog cache.

This page also exposes the plugin settings: the API key (saved to the credential store), the credential reference name, the request interval and the catalog cache duration. Changes apply on the next request; no reload needed.

[Setup & known limits](https://github.com/LinXueyuanStdio/dsh-invest/tree/main/integrations/dsh-invest-provider-infoway) · [API docs](https://docs.infoway.io/en-docs/getting-started/quickstart) · [Get an API key](https://docs.infoway.io/en-docs/getting-started/api-key-application)


---

📡 Signals: [free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
