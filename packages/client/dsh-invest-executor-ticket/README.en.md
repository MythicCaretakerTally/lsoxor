# dsh-invest-executor-ticket

[中文](README.md) | English

**The order ticket of an executor session**: one ticket per product variant, derived from the
variant selected out of `compose.actions()`, validated into a single `ActionCall` that is pinned to
one executor/account, with a five-level order book beside it.

Within the executor stack it only answers "what does the ticket look like, which input is legal, and
what gets sent when the user presses submit". Deciding *which* executor gets a ticket belongs to
[`dsh-invest-executor-session-ui`](../dsh-invest-executor-session-ui); what happens after the call is
sent belongs to the session log and its projection.

## Responsibility

It **owns** four things: the product parameters of the four variants (`perp` / `spot` / `hk` /
`ashare` quantity unit, price unit, lot size, tick size, order types, TP/SL support), the single
legality check of a draft (`validate.ts`), the single builder from draft to `ActionCall` (`call.ts`),
and the rendering of the ticket and the order book plus one scoped stylesheet.

It **does not own**: picking the executor or the variant, where instruments come from (the symbol
menu only shows the `instruments` the capability provides; the session container backfills them from
orders and positions), fetching the order book (`loadBook` first paint + `subscribeBook` updates, both injected by the caller — the core's
`src/client/executor-depth.ts` folds both `/dsh-invest/detail/.../depth` snapshots and `/dsh-invest/detail/ws` depth pushes into `OrderBookLevel[]`), the
receipt or the order state after submission, or any network call and any Cordis lifecycle. It
imports no provider, reads no session log, and registers no slot.

## Place in the dependency graph

| Direction | Package | Notes |
|---|---|---|
| Upstream | [`dsh-invest-executor-api`](../../api/dsh-invest-executor-api) | **Types only**: `ActionView`, `ActionCapabilities`, `ActionCall` (`import type`, nothing is loaded at runtime) |
| Upstream | `react` / `react-dom` | peer dependency, 18.x |
| Downstream | [`dsh-invest-executor-session-ui`](../dsh-invest-executor-session-ui) | Uses `createTicketModel` / `createTicketDraft` / `resolveTicketVariant` / `Ticket` to assemble the order tab |
| Downstream | [`dsh-invest`](../../dsh-invest) (browser half) | `src/client/executor-session.tsx` calls `ensureTicketStyles()`; `src/client/executor-depth.ts` folds depth into `OrderBookLevel[]` |

Cross-package imports always use the package name
(`import { Ticket } from 'dsh-invest-executor-ticket'`); nothing deep-imports `src/*`. The manifest is
`private: true` with `main`/`types` pointing at `src/index.ts`: a workspace-inlined library that is
never published and is not a Cordis plugin — the core's esbuild bundles it.

## Public surface

`src/index.ts` re-exports every file with `export *`, so this is the complete surface.

**Product parameters and model**

```ts
type TicketKind = 'perp' | 'spot' | 'hk' | 'ashare';
type QuantityUnit = 'coin' | 'quote' | 'share' | 'lot';
type OrderSide = 'buy' | 'sell';
type OrderType = 'limit' | 'market';
type TicketCapability = ActionCapabilities;

// keys are variants; values are that variant's defaults (a model minus identity and instruments)
const TICKET_VARIANTS: Readonly<Record<TicketKind, Omit<TicketModel,
  'executorId' | 'accountId' | 'mode' | 'pluginId' | 'instruments' | 'priceLimit'>>>;
function createTicketModel(
  action: ActionView,
  capability?: TicketCapability,
  options?: { readonly allowEmptyInstruments?: boolean },
): TicketModel;
class ExecutorTicketError extends Error { readonly code: 'unsupported-kind' | 'missing-target' | 'missing-instruments' | 'mode-mismatch' }
```

**Validation**

```ts
type TicketErrorCode = 'missing-instrument' | 'unsupported-type' | 'bad-qty' | 'lot-size'
  | 'missing-price' | 'bad-price' | 'price-limit' | 'bad-tp-sl' | 'tp-sl-not-supported';
type TicketValidation = { readonly ok: true } | { readonly ok: false; readonly code: TicketErrorCode };
function validateTicket(model: TicketModel, input: TicketInput): TicketValidation;
function orderValueOf(input: TicketInput): string | null;
```

**Draft and call**

```ts
function createTicketDraft(model: TicketModel): TicketDraft;
function ticketActionCall(model: TicketModel, input: TicketInput, actionId: string): TicketCallResult;
```

**Rendering**

`Ticket` (props type `TicketProps`), `OrderBook` (`OrderBookProps` / `OrderBookLevel`),
`TICKET_CSS`, `ensureTicketStyles(doc?: Document): () => void`.

**Executor-specific tickets**

```ts
interface TicketVariant { readonly pluginId: string; readonly kind?: string; readonly Component: ComponentType<TicketVariantProps> }
function registerTicketVariant(variant: TicketVariant): () => void;
function resolveTicketVariant(pluginId: string, kind: string | undefined): ComponentType<TicketVariantProps> | undefined;
function ticketVariantKeys(): readonly string[];
```

## Usage

Derive the model, validate, build the call (taken from `tests/validate.spec.ts` and
`tests/ticket.spec.tsx`; `actionView` is a fixture from `tests/helpers.ts` — in production this is a
real `ActionView`):

```ts
import { createTicketModel, validateTicket, ticketActionCall } from 'dsh-invest-executor-ticket';

const model = createTicketModel(actionView({
  kind: 'ashare',
  capabilities: { instruments: [{ symbol: '600519.SH' }], priceLimit: { up: '1867.80', down: '1528.20' } },
}));
// { kind: 'ashare', quantityUnit: 'lot', priceUnit: 'CNY', lotSize: 100, ... }

validateTicket(model, { instrument: '600519.SH', side: 'buy', type: 'limit', qty: '150', price: '1698' });
// { ok: false, code: 'lot-size' }

ticketActionCall(model, { instrument: '600519.SH', side: 'buy', type: 'limit', qty: '2', price: '1698' }, 'act-1');
// { ok: true, call: {
//     actionId: 'act-1', name: 'order.place', actor: 'human', admission: 'next-step',
//     target: { kind: 'executor', executorId: 'paper:binance:linear-usdt', accountId: 'a-perp' },
//     args: { instrument: '600519.SH', side: 'buy', type: 'limit', qty: '2', price: '1698' },
// } }
```

The rendering side is **fully controlled** — the caller holds the draft, and the component keeps only
two pieces of local state: whether the user has touched the form yet (which gates the error message)
and the book (the `loadBook` first paint / `subscribeBook` snapshots).

```tsx
<Ticket
  model={model}
  draft={draft}
  onChange={setDraft}
  onSubmit={(call) => submit(call)}
  loadBook={async (venue, instrument) => levels}
  subscribeBook={(venue, instrument, onLevels) => /* usually sharedDetailStream */ {}}
/>
```

`onChange` receives the next complete draft, which must be stored and passed back in; `onSubmit`
fires only after `newActionId` (defaults to `crypto.randomUUID`) produced an id.

## Invariants

- **Four variants, only four.** An unknown `kind` throws
  `ExecutorTicketError('unsupported-kind')` in `createTicketModel` instead of degrading to a generic
  ticket; a `target.kind` other than `'executor'` throws `missing-target`, and a `mode` other than
  `paper`/`live` throws `mode-mismatch`.
- **The instrument entry is replaceable**: the default is a native `select` (tests and older callers). With `onPickSymbol`, the row becomes a button that opens the caller's symbol search (the core picker scoped to the executor's market). It returns a ticker, or `undefined` on cancel without touching the draft; the book, order value and summary follow the new instrument.
- **One ticket targets one executor/account**: `executorId`, `accountId` and `mode` come from
  the `ActionView` into the model and from there into every `ActionCall.target`; callers get no
  override point.
- **Units are never converted.** `legalUnit` only clamps an illegal capability unit back to the
  variant default (perp/spot accept `coin`/`quote`, hk accepts `share`/`lot`, ashare is always `lot`);
  quantities are never multiplied or divided — an A-share `qty` is submitted as-is in lots, HK as the
  `share` or `lot` unit the capability declared.
- **A market order carries no price.** For `type: 'market'` `ticketActionCall` never puts `price` into
  `args`, and `Ticket` passes `price` as `undefined`, so a number left over from a limit order cannot
  leak into a market order.
- **The validation order is fixed**: `missing-instrument` → `unsupported-type` → `bad-qty` →
  `lot-size` → `missing-price` → `bad-price` → `price-limit` → `tp-sl-not-supported` → `bad-tp-sl`;
  only the first failure is returned.
- **The only number grammar is `/^\d+(\.\d+)?$/`**: negatives, scientific notation, `1,000` and `.5`
  are all format errors. The thousands separators in the summary's order value are display only and do
  not affect validation.
- **Lot rules**: a `share` unit must be an integer and a multiple of `lotSize`; a `lot` unit must be an
  integer that is either below one lot or a whole multiple of it (A-share `qty: '150'` returns
  `lot-size`, never rounded). `coin`/`quote` only require a positive number.
- **The price band applies only when the capability provides both parseable `up` and `down`**;
  when either is missing the band is not enforced.
- **TP/SL follows the capability**: with `supportsTpSl: false` the `Ticket` draws the toggle as
  disabled *and* `validateTicket` returns `tp-sl-not-supported` — UI disabling alone is not the rule.
- **The model is frozen** (`Object.freeze`, including `instruments`, `orderTypes` and `priceLimit`):
  to change the instrument, build another model; never mutate one in place.
- **The order book is not sorted.** `OrderBook` treats the last `ask` row as the best ask and the first
  `bid` row as the best bid, taking `maxLevels` (5 by default) rows per side; asks must therefore
  arrive in ascending price order and bids in descending order, or the mid price and spread are wrong.
- **No book means an empty state** ("暂无盘口"), never fabricated prices. A failed `loadBook` collapses
  to `[]`, so "could not fetch" and "empty" read the same in the UI.
- **There is exactly one stylesheet**: `ensureTicketStyles` inserts a single
  `<style data-dsh-invest-executor="ticket">` per `Document` and its disposer is idempotent; every
  top-level selector in the CSS starts with `.dsh-invest-ticket`, and responsiveness uses `@container`
  (560px / 380px) with no viewport media query.
- **The book always sits after the submit button** in DOM order (the right column on desktop, below
  the form once the layout is single-column at `≤560px`), and `tests/order-book.spec.tsx` pins it.
  The book header carries the instrument and quote unit; rows do not repeat the unit. The quantity
  unit comes from the instrument base (`BTC/USDT` → `BTC`) and is display-only. Prices share one
  decimal precision (at least one digit) with thousands separators, including the mid/spread row;
  a 3px bid/ask share bar sits under the foot labels.
- **Depth bars are vertically contiguous**: each ask/bid row is `flex: 1` with no vertical padding or row gap,
  so a bar fills its row edge-to-edge and touches the next one. On refresh, bar widths transition over
  `.36s` and changed prices/quantities fade in over `.22s`; both are disabled under
  `prefers-reduced-motion`.
- **Quick amounts appear only for limit orders on perp/spot with a price > 0**: they derive the base
  quantity from amount / price, floored to six decimals; labels use the quote currency mark (USDT → `$`).
- **Variant registration is a process-wide `Map`**: registering the same key twice throws
  `duplicate-ticket-variant` and the disposer is idempotent; `resolveTicketVariant` tries the exact
  `kind`, then the plugin-wide wildcard (absent `kind`), then `undefined` so the caller falls back to
  the generic `Ticket`. There is no entry point that clears the whole table.

## Known limitations and deferred work

- **Copy lives in `src/i18nZh.ts` / `src/i18nEn.ts`** (keys start with `executor.`). Units, variants,
  sides, error messages and the book's empty state go through `t`; components accept an optional
  `t?: Translate` and fall back to Chinese. `locale/*.json` is still package metadata only
  (`meta.title` / `meta.description`) and does not take part in rendering.
- **The summary has four rows**: order value, current position, executor, mode. Margin, estimated
  liquidation, fees, TIF and leverage are still not projected; `reduceOnly` is a declared
  `supportsReduceOnly` switch (on by default for perps, absent elsewhere) and travels into `args`.
- **The ticket footer is sticky**: summary, error and primary button live in
  `.dsh-invest-ticket-footer` and stay at the bottom of the dock's scrollport; the book still follows
  the submit button in DOM order (right column on desktop).
- **Only `market` / `limit` order types exist.** Other values in a capability are silently filtered out
  at model creation rather than rejected, so "this executor only supports advanced orders" surfaces as
  a ticket with two buttons.
- **The second click of a double click is the caller's problem.** `Ticket` keeps no in-flight state;
  `disabled` is the only mechanism, so a parent that neither passes it nor disables the form right
  after `onSubmit` can receive two calls.
- **Once `loadBook` has resolved, `props.book` is no longer used** — it is only the fallback while
  `loadBook` is absent or the instrument is empty.

## Development

```bash
pnpm --filter dsh-invest-executor-ticket exec tsc --noEmit -p tsconfig.json
pnpm --filter dsh-invest-executor-ticket exec tsc --noEmit -p tsconfig.tests.json
pnpm --filter dsh-invest-executor-ticket exec vitest run
```

- spec: [`docs/invest/index.html`](../../../docs/invest/index.html) §5.5 (product ticket matrix),
  §5.6 (responsiveness and book placement), §11.2 I7 / I10 (account separation and
  1 executor = 1 account)
- plan: [`2026-11-21-invest-executor-11-client-ticket.md`](../../../docs/superpowers/plans/2026-11-21-invest-executor-11-client-ticket.md)
- Neighbours: the container above is [`dsh-invest-executor-session-ui`](../dsh-invest-executor-session-ui),
  types come from [`dsh-invest-executor-api`](../../api/dsh-invest-executor-api), and the browser-half
  assembly is [`dsh-invest`](../../dsh-invest)


---

📡 Signals: [free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
