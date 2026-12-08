# Changelog

## Unreleased

### Changed

- Price-alert and event-alert hits now write one durable message to
  `ctx.investOutbox`; the message center renders it in the home header and the
  chart topbar. The client-side alert outbox (toast-only, 24h catch-up, localStorage
  cursor) is removed — every hit is already in the host outbox.

## 0.3.0

- Hit delivery goes straight into agent sessions: event alerts and price alerts carry
  `agentSessionIds` (empty records the hit only, several deliver to each target). The
  `ctx.schedule.create` one-shot host task, the global host-delivery switch and the
  `delivery` enum are gone; old `delivery` / `sessionId` fields are still decoded but
  never written.
- Offline and archived sessions are never activated or woken; the binding UI marks them.
  Sub-agent sessions are allowed and only receive a hit while their agent is alive.
- `/agent-sessions` lists bindable sessions with live/archived/sub-agent state. Hits keep
  one result per target (`deliveries`), and the UI shows delivered/skipped/failed.

## 0.2.0

- Event reminders are the only built-in schedule handler; the retired emit-only handlers
  are cleaned up with their runs/hits on startup.
- "Me → Event alerts" is its own entry, level with price alerts. An event reminder is no
  longer created or listed under "Me → Scheduled tasks"; that page keeps built-in
  declarations and non-event handlers.
- `ctx.investEventWatch` / `ctx.investEventSources`: subscribe by structured subjects and
  query, register event sources, persist the cursor and the 200 most recent occurrence keys.
  Built-in sources: instrument filings/news, CNINFO full-text search, Eastmoney forecasts and
  the financial calendar. Keyword prefilter plus optional LLM judgement; `inbox` hits and
  `host` one-shot tasks share one delivery module.
- "Me → Event alerts": clock-first board, detail page with live countdown, run history and
  hits, editor with the core symbol picker and source selection. "Me → Scheduled tasks"
  keeps the declared tasks and the host-page switch.
- Price alerts as a separate long-running runtime: closed-bar close crossing, `alerts` +
  `price_hits` tables, transactional arm/seed, bar-close timer for the last bar of a session,
  retry with backoff, and in-memory runtime status.
- Core `ctx.investMarketWatch` (read / supports / subscribe over 1m–1h), `ctx.investAlertStream`,
  mux `alerts` kind, browser `ctx.invest.alerts`, and `hit` / `changed` / `status` events.
  Agent subscriptions reuse the executor session `subscribe` action.
- Agent actions are named after the two entries: `me.schedule.event-alert.*`
  (list/create/update/pause/resume/run/lastResult, `create` fixed to the `event-alert`
  handler) replaces the generic `me.schedule.*`, and price alerts move to
  `me.schedule.price-alert.*` (was `me.schedule.alert.*`).
- "Me → Price alerts": list with status and recent close, editor, detail with recent hits,
  pause/resume/edit/delete, plus `me.schedule.price-alert.*` actions and `/dsh-invest-schedule/alerts`.
- Global alert outbox: price-alert hits show a right-bottom toast on any page, with push refresh
  and 10-second polling as the fallback.
- E2E: deterministic price-alert market watch (`DSH_E2E_PRICE_ALERT=1`) and the schedule story.

## 0.1.0

- Host storage domain `dsh_invest_schedule` with `tasks` and `runs` tables.
- Cron and RRULE timings, committed `scheduledAt`, restart catch-up of the latest occurrence only.
- Six timing input forms (`cron` / `rrule` / `once` / `every` / `daily` / `weekly`), normalized to
  the stored cron/RRULE forms before writing. The page form exposes all six; tasks keep the
  original input in an optional `rule` field so editing returns to the same form.
- Single execution per task, timeout, exponential backoff and `disabled` after the threshold.
- `/dsh-invest-schedule/*` routes, SSE change feed and `me.schedule.*` actions
  (`list` / `create` / `update` / `pause` / `resume` / `run` / `lastResult`).
- `ctx.investScheduleTasks` service surface for handler registration, task CRUD and runs;
  tasks are driven by core `ctx.investSchedule.define`.
- Built-in declarations: catalog refresh, executor session schedules and lake sync (read-only;
  their own timers keep driving them).
- Global tasks by default: `workspace` is optional and clearable; agent-created tasks record
  the caller `sessionId` and pass it to the handler.
- "Me → Scheduled tasks" page as a time board: clock-first rows ordered by next fire, a single
  blue "next" marker, and recommendation rows that look like real rows.
- Task detail as its own page-stack page: next clock, relative day and a live countdown, the raw
  rule, run/pause/delete, a run-history strip plus per-run rows (trigger, duration, result, error),
  and task info.
- New/edit as a page-stack editor page with the six timing inputs; validation stays in the form.
- Filters and the experimental Host-page switch.


---

📡 free trading signals — daily picks → [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
