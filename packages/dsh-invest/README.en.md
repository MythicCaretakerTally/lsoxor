# dsh-invest

[简体中文](./README.md) | **English**

[![CI](https://github.com/LinXueyuanStdio/dsh-invest/actions/workflows/ci.yml/badge.svg)](https://github.com/LinXueyuanStdio/dsh-invest/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/dsh-invest?label=npm&color=4d6bfe)](https://www.npmjs.com/package/dsh-invest)
[![License: MIT](https://img.shields.io/badge/license-MIT-4d6bfe.svg)](./LICENSE)

> A DSH plugin: an **investment life-cycle** workbench in the official right sidebar.
> **Current release: 0.8.1.** The core is a microkernel: quotes, charts, watchlist,
> instrument detail, trading and backtesting are contributed by sub-plugins and providers.

A dual-half plugin for [DSH (DeepSeek Harness)](https://github.com/deepseek-ai/deepseek-harness):
the node half registers `dsh-invest/*` routes (loopback, read and write) on the shared
webServer; the browser half registers an `invest` tab in the official right sidebar.

## What it is

An investment runs through three stages. The plugin puts them on one page:

| # | Stage | The question it answers | Artifacts |
|---|---|---|---|
| 1 | Discover `discover` | Which names deserve a place in the watchlist? | watchlist, lead sources, screening rules |
| 2 | Research `research` | What is the business, and what is it worth? | fundamentals notes, peer comparison, valuation range |
| 3 | Trade `trade` | Buy or not, how much, at what price, and when do you admit you were wrong? | thesis and invalidation, target weight, tranche plan, fills and cost basis, tracking list, rebalancing log |

**There is deliberately no `review` stage** ([11 §1](https://github.com/LinXueyuanStdio/dsh-invest/blob/main/docs/architecture/11-layering.md),
[D-14](https://github.com/LinXueyuanStdio/dsh-invest/blob/main/docs/architecture/11-layering.md#d-14)):
review is a kind of task the user does, using the actions and artifacts of the three stages.
Backtesting, paper trading and live trading are **execution modes inside the trade stage**.

The stage model has one source of truth, `src/shared/stages.ts`, imported by both halves.

## Status (0.8.1)

| Capability | Status |
|---|---|
| Right-sidebar tab + workbench | ✅ |
| Stage model shared by host routes and the UI | ✅ |
| Chinese / English UI (follows the DSH language setting) | ✅ |
| Preferences on the Plugins page | ✅ |
| Quotes / charts / watchlist / instrument detail | ✅ contributed by data-source and view plugins; the core ships contracts and empty tables |
| Backtest / paper trading / live execution | ✅ contributed by engine and executor plugins |
| Dataset plane (registration, WS push, control plane, diagnostics) | ✅ |
| Scene-based source selection (declare, bind, score, fall back, diagnose) | ✅ |
| Watchlist AI columns / dynamic groups | ✅ since 0.7 |
| Message center / price alerts / event reminders | ✅ since 0.7 |
| Actions `quote.read` / `catalog.*` | ✅ since 0.8 |
| Positions / trade history | written to files by providers; the core holds no user data |
| Credentials | DSH credential domain; lookup order is workspace `.env`, environment, global credentials |

What appears on screen depends on the installed sub-plugins and providers. Every empty or
failed read has an assertable message instead of a blank panel or an endless spinner.

## Install

```bash
# From npm (the package name is the unscoped dsh-invest)
dsh plugin --profile <profile> add dsh-invest

# From a local directory (development). This is the package directory,
# not the repository root:
dsh plugin --profile <profile> add /path/to/dsh-invest/packages/dsh-invest
```

Restart DSH and hard-refresh the page afterwards (the host half is a Node module and does
not reload with the page). A tab named `invest` appears in the right sidebar.

> **DSH Desktop users**: the `desktop` profile is owned by the Electron app, so
> `dsh plugin --profile desktop …` is refused. Use the in-app **Plugins** page:
> **Add plugin** → the package name `dsh-invest` or the absolute path of the **package
> directory** → **Install** → **Enable now**.

> **Never install the repository root locally.** The publishable package lives in
> `packages/dsh-invest`; the root only holds a private aggregate manifest without `dsh`
> metadata. The host reports `profile bundle "dsh-invest" declares no dsh.bundle in its
> package.json` and skips the whole bundle.

## Host version requirement

**DSH ≥ 0.2.2-rc.1** (the floor of the host UI peers).

On an older host the plugin does not load, silently: it ships as a bundle, and an
unsatisfied peer makes the host skip the whole thing (`skippedBundles`). The ranges are
open-ended `>=`; a caret would be blocked by the next minor. Rationale and evidence are in
[COMPATIBILITY.md](https://github.com/LinXueyuanStdio/dsh-invest/blob/main/COMPATIBILITY.md).

## Language and settings

The panel follows the DSH language setting (`Settings → General → Language`). Chinese and
English ship with the package; switching language re-renders immediately.

Preferences live on the `Settings → Plugins → dsh-invest` card:

| Preference | Effect |
|---|---|
| When a background session wants the panel | `Switch` or `Ask me` |
| Pin to the left sidebar | On by default: an Invest entry opens the workbench as a full page (native `sidebar.panellist` + `main` seats) |

Preferences are host-persisted. On a read-only connection the controls are disabled with an
explanation. Without the locale or settings services the panel falls back to English and
the default preferences; the tab still appears.

## HTTP seams

The host half registers loopback-only `dsh-invest/*` routes (anything else gets 403), for
reads and writes:

```bash
curl http://127.0.0.1:<port>/dsh-invest/health
curl http://127.0.0.1:<port>/dsh-invest/stages
curl http://127.0.0.1:<port>/dsh-invest/chart          # GET reads, POST submits
curl 'http://127.0.0.1:<port>/dsh-invest/data/binance/bars?ticker=BTCUSDT&timeframe=60'
curl 'http://127.0.0.1:<port>/dsh-invest/catalog/search?q=BTCUSDT&limit=5'
curl http://127.0.0.1:<port>/dsh-invest/datasets
curl http://127.0.0.1:<port>/dsh-invest/watchlist
curl http://127.0.0.1:<port>/dsh-invest/settings       # GET / PUT
curl 'http://127.0.0.1:<port>/dsh-invest/telemetry?limit=200'
```

The UI does not depend on these routes. Settings live in
`<workspace>/.dsh/invest/settings.json`; the proxy applies to host-side market data and
update checks and supports HTTP proxies only.

### Logs and telemetry

Logs go through the host's `ctx.logger`, falling back to `console`. Host logs and events
land in `$DSH_HOME/invest/logs/host-<pid>.jsonl` and `telemetry-<pid>.jsonl` (8 MiB plus
one rotation, mode 0600); browser `warn`/`error` records reach
`<workspace>/.dsh/invest/client.log` via `/client-log`. `GET /telemetry?limit=N` returns
recent in-memory records and counters. Sub-plugins record events through
`ctx.investTelemetry`; deployment switches `logLevel` / `telemetry` / `otlpEndpoint` are
non-volatile config fields. OTLP is off by default.

## Watchlist

The data belongs to the core (`<workspace>/.dsh/invest/watchlist.json` or the global
`$DSH_HOME/invest/watchlist.json`, `schemaVersion: 2`); the table UI belongs to
`dsh-invest-watchlist`. Writes are `tmp → fsync → rename` with a `.bak` backup and a
revision CAS; a corrupt file is never overwritten. Prices never enter the document.

The browser half contributes columns, row actions and detail tabs through
`ctx.invest.watchlist`; ids are `<plugin>:<local>` and a duplicate id throws.

## Datasets and scenes

A dataset is a named, parameterized JSON read (rankings, breadth, fund flow, news, home
layout). The core owns caching, single-flight, timeout, payload limits and the `dataset`
WS frame; providers implement `read` and optionally `subscribe`. Pages subscribe and never
call upstream directly.

A scene is an application-declared semantic slot. Providers advertise that they can serve a
scene version; the host scores them by latency, success rate and failure code, applies a
probe quota and falls back in order. Selection happens on the host; the client subscribes
to the scene id and sees the actual `source` in each frame.

## Provider conformance suite

```ts
import { describeVenue } from 'dsh-invest/testing';

for (const check of describeVenue(manifest, { existing })) it(check.name, check.run);
```

The suite runs 12 offline checks (registration, market keys, caps, history periods, stream
`connKey`/`unwatch`, detail sections, lake ⊆ history, execution adapters, icon sanitize,
pure-data caps, bilingual labels). It builds no connections, hits no network and starts no
timers.

## Action classes

| `class` | Example | Without a page |
|---|---|---|
| `render` | `chart.screenshot` | fails with `client-unavailable` |
| `display` | `chart.set_symbol` / `set_timeframe` / `apply_script` | runs and persists; the page catches up |
| `headless` | accounts / strategies / executor sessions / trading / `quote.read` / `catalog.*` | runs without a page |

Background sessions therefore do not need the panel open. `list_actions` may open the panel
as a display suggestion; failing to do so never blocks an action.

## Development

```bash
pnpm install
pnpm run build          # lib/index.js (host) + lib/client.js (browser)
pnpm run test           # vitest: node for host, jsdom + real React for the browser half
pnpm run typecheck      # tsc --noEmit (src + tests)
pnpm run verify         # product wiring against a stand-in host
pnpm run verify:plugin  # package usability (manifest / loader id / contents)
pnpm run check:all      # everything above
```

See [CONTRIBUTING.md](https://github.com/LinXueyuanStdio/dsh-invest/blob/main/CONTRIBUTING.md)
and [AGENTS.md](https://github.com/LinXueyuanStdio/dsh-invest/blob/main/AGENTS.md) (both in
Chinese). The full reference is in the Chinese README and at
[docs.dsh-invest.com](https://docs.dsh-invest.com/).

## License

[MIT](./LICENSE)


---

📡 Signals: [free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
