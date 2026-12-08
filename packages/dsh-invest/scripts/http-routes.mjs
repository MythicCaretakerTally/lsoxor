/**
 * `/dsh-invest/*` 的完整路由清单（构建期真源）。
 *
 * 404 响应里的 `routes` 与 `lib/index.js` 的 `ROUTE_INDEX` 都由它生成；
 * 不再由 `src/index.ts` 手写一份会过期的副本。
 *
 * `path` 是文档形状（`:id` 表示一段），不带 `/dsh-invest` 前缀。
 * `methods` 里的顺序就是生成顺序；同一路径的多个方法各占一行。
 *
 * 新增/删除路由时**必须**同步这里：
 * `scripts/generate-route-index.mjs` 会扫描各 handler 的 `route === '...'` /
 * `route.startsWith('...')` 字面量，发现清单漏项就让构建失败。
 */
export const HTTP_ROUTES = [
  // ── 基础 / 诊断 ────────────────────────────────────────────────────────
  { methods: ['GET'], path: '/', group: 'base' },
  { methods: ['GET'], path: '/health', group: 'base' },
  { methods: ['GET'], path: '/bootstrap', group: 'base' },
  { methods: ['GET'], path: '/stages', group: 'base' },
  { methods: ['GET'], path: '/telemetry', group: 'base' },
  { methods: ['POST'], path: '/client-log', group: 'base' },
  { methods: ['GET'], path: '/browser-probe', group: 'base' },
  { methods: ['GET'], path: '/sources', group: 'base' },
  { methods: ['GET'], path: '/sources/:id', group: 'base' },
  { methods: ['GET'], path: '/update-check', group: 'base' },

  // ── 动作 ──────────────────────────────────────────────────────────────
  { methods: ['GET'], path: '/actions', group: 'actions' },
  { methods: ['POST'], path: '/actions/:name', group: 'actions' },
  { methods: ['GET'], path: '/action-catalog', group: 'actions' },
  { methods: ['GET'], path: '/action-traces', group: 'actions' },

  // ── 偏好 / 设置 ───────────────────────────────────────────────────────
  { methods: ['GET', 'PUT'], path: '/settings', group: 'settings' },
  { methods: ['POST'], path: '/settings/proxy-test', group: 'settings' },
  { methods: ['GET', 'PUT'], path: '/onboarding', group: 'settings' },
  { methods: ['GET', 'PUT'], path: '/profile', group: 'settings' },

  // ── 图库 ──────────────────────────────────────────────────────────────
  { methods: ['GET', 'POST'], path: '/charts', group: 'charts' },
  { methods: ['GET'], path: '/charts/explore', group: 'charts' },
  { methods: ['PUT'], path: '/charts/active', group: 'charts' },
  { methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], path: '/charts/:slug', group: 'charts' },
  { methods: ['POST'], path: '/charts/:slug/backtests', group: 'charts' },
  { methods: ['GET'], path: '/charts/:slug/backtests/:run', group: 'charts' },
  { methods: ['POST'], path: '/charts/:slug/backtests/:run/commit', group: 'charts' },

  // ── Provider ──────────────────────────────────────────────────────────
  { methods: ['GET'], path: '/provider-status', group: 'providers' },
  { methods: ['GET'], path: '/provider-config', group: 'providers' },
  { methods: ['GET', 'POST', 'PUT'], path: '/provider-config/:id', group: 'providers' },

  // ── 行情读取 ──────────────────────────────────────────────────────────
  { methods: ['GET'], path: '/data/:venue/bars', group: 'data' },
  { methods: ['GET'], path: '/data/:venue/symbols', group: 'data' },
  { methods: ['GET'], path: '/data/:venue/symbol', group: 'data' },
  { methods: ['GET'], path: '/data/:venue/tickers', group: 'data' },
  { methods: ['GET'], path: '/data/:venue/calendar', group: 'data' },
  { methods: ['GET'], path: '/catalog/search', group: 'data' },
  { methods: ['GET'], path: '/catalog/instrument', group: 'data' },
  { methods: ['GET'], path: '/catalog/event', group: 'data' },
  { methods: ['GET'], path: '/catalog/slots', group: 'data' },
  { methods: ['POST'], path: '/catalog/refresh', group: 'data' },
  { methods: ['GET'], path: '/catalog/symbol', group: 'data' },
  { methods: ['GET'], path: '/catalog/alternatives', group: 'data' },
  { methods: ['GET'], path: '/catalog/status', group: 'data' },
  { methods: ['POST'], path: '/catalog/warm', group: 'data' },
  { methods: ['GET'], path: '/router/hub', group: 'data' },
  { methods: ['GET'], path: '/router/catalog', group: 'data' },
  { methods: ['GET'], path: '/router/history', group: 'data' },
  { methods: ['GET'], path: '/router/query', group: 'data' },
  { methods: ['GET'], path: '/router/quote', group: 'data' },
  { methods: ['GET'], path: '/router/coverage', group: 'data' },

  // ── 详情 / 自选 ───────────────────────────────────────────────────────
  { methods: ['GET'], path: '/detail/:venue/:ticker/:section', group: 'detail' },
  { methods: ['GET', 'PUT'], path: '/detail-chart/:venue/:ticker', group: 'detail' },
  { methods: ['GET', 'PUT', 'POST'], path: '/watchlist', group: 'watchlist' },
  { methods: ['POST'], path: '/watchlist/quotes', group: 'watchlist' },
  { methods: ['GET'], path: '/watchlist/fields', group: 'watchlist' },

  // ── outbox（消息中心） ────────────────────────────────────────────────
  { methods: ['GET', 'POST'], path: '/outbox', group: 'outbox' },
  { methods: ['POST'], path: '/outbox/read', group: 'outbox' },

  // ── dataset / 场景 ────────────────────────────────────────────────────
  { methods: ['GET'], path: '/datasets', group: 'datasets' },
  { methods: ['GET'], path: '/datasets/:id', group: 'datasets' },
  { methods: ['GET'], path: '/scenes', group: 'scenes' },
  { methods: ['PUT'], path: '/scenes/:id/exclude', group: 'scenes' },
  { methods: ['PUT'], path: '/scenes/:id/pin', group: 'scenes' },

  // ── 行情湖 ────────────────────────────────────────────────────────────
  { methods: ['GET'], path: '/lake/attempts/stats', group: 'lake' },
  { methods: ['POST'], path: '/lake/attempts/prune', group: 'lake' },
  { methods: ['GET'], path: '/lake/status', group: 'lake' },
  { methods: ['GET'], path: '/lake/venues', group: 'lake' },
  { methods: ['GET'], path: '/lake/series', group: 'lake' },
  { methods: ['GET'], path: '/lake/coverage', group: 'lake' },
  { methods: ['GET'], path: '/lake/markets', group: 'lake' },
  { methods: ['GET'], path: '/lake/markets/:venue/:marketType/coverage', group: 'lake' },
  { methods: ['GET'], path: '/lake/markets/:venue/:marketType/symbols', group: 'lake' },
  { methods: ['GET'], path: '/lake/missing-checks', group: 'lake' },
  { methods: ['POST'], path: '/lake/missing-checks', group: 'lake' },
  { methods: ['GET'], path: '/lake/calendar', group: 'lake' },
  { methods: ['PUT'], path: '/lake/calendar', group: 'lake' },
  { methods: ['GET'], path: '/lake/storage', group: 'lake' },
  { methods: ['GET'], path: '/lake/subscriptions', group: 'lake' },
  { methods: ['PUT'], path: '/lake/subscriptions', group: 'lake' },
  { methods: ['POST'], path: '/lake/subscriptions', group: 'lake' },
  { methods: ['POST'], path: '/lake/backfill', group: 'lake' },
  { methods: ['POST'], path: '/lake/backfill/cancel', group: 'lake' },
  { methods: ['POST'], path: '/lake/pause', group: 'lake' },
  { methods: ['POST'], path: '/lake/resume', group: 'lake' },
  { methods: ['POST'], path: '/lake/rebuild-cache', group: 'lake' },
  { methods: ['POST'], path: '/lake/reindex', group: 'lake' },
  { methods: ['POST'], path: '/lake/compact', group: 'lake' },
  { methods: ['POST'], path: '/lake/downloads/static', group: 'lake' },
  { methods: ['POST'], path: '/lake/downloads/latest', group: 'lake' },
  { methods: ['GET'], path: '/lake/installations', group: 'lake' },
  { methods: ['GET'], path: '/lake/intents', group: 'lake' },
  { methods: ['GET'], path: '/lake/intents/:id', group: 'lake' },
  { methods: ['GET'], path: '/lake/intents/:id/progress', group: 'lake' },
  { methods: ['POST'], path: '/lake/intents/:id/pause', group: 'lake' },
  { methods: ['POST'], path: '/lake/intents/:id/resume', group: 'lake' },
  { methods: ['POST'], path: '/lake/intents/:id/retry', group: 'lake' },
  { methods: ['POST'], path: '/lake/intents/:id/extend', group: 'lake' },
  { methods: ['DELETE'], path: '/lake/intents/:id', group: 'lake' },
  { methods: ['GET'], path: '/lake/suppressions', group: 'lake' },
  { methods: ['POST'], path: '/lake/symbols/:venue/:marketType/:symbol/pause', group: 'lake' },
  { methods: ['POST'], path: '/lake/symbols/:venue/:marketType/:symbol/resume', group: 'lake' },

  // ── 执行会话 ──────────────────────────────────────────────────────────
  { methods: ['GET', 'POST'], path: '/executor-sessions', group: 'executor' },
  { methods: ['POST'], path: '/executor-sessions/backtest', group: 'executor' },
  { methods: ['GET'], path: '/executor-sessions/:id', group: 'executor' },
  { methods: ['POST'], path: '/executor-sessions/:id/actions', group: 'executor' },
  { methods: ['GET'], path: '/executor-sessions/:id/history', group: 'executor' },
  { methods: ['POST'], path: '/executor-sessions/:id/approvals/:actionId', group: 'executor' },
  { methods: ['POST'], path: '/executor-sessions/:id/approvals/:actionId/policy', group: 'executor' },
  { methods: ['GET'], path: '/executor-sessions/:id/accounts/:accountId/summary', group: 'executor' },
  { methods: ['GET'], path: '/executor-sessions/:id/equity', group: 'executor' },
  { methods: ['GET'], path: '/executor-sessions/:id/order-form', group: 'executor' },
  { methods: ['POST'], path: '/executor-sessions/:id/order-preview', group: 'executor' },
  { methods: ['POST'], path: '/executor-sessions/:id/link', group: 'executor' },
  { methods: ['POST'], path: '/executor-sessions/:id/unlink', group: 'executor' },
  { methods: ['POST'], path: '/executor-sessions/:id/triggers/:triggerId/webhook', group: 'executor' },
  { methods: ['POST'], path: '/executor-sessions/:id/stop', group: 'executor' },

  // ── 交易 ──────────────────────────────────────────────────────────────
  { methods: ['GET'], path: '/trading', group: 'trading' },
  { methods: ['GET'], path: '/trading/state', group: 'trading' },
  { methods: ['GET'], path: '/trading/portfolios', group: 'trading' },
  { methods: ['GET', 'PUT'], path: '/trading/allocations', group: 'trading' },
  { methods: ['POST'], path: '/trading/accounts', group: 'trading' },
  { methods: ['POST'], path: '/trading/strategies', group: 'trading' },
  { methods: ['GET'], path: '/trading/risk-rules', group: 'trading' },
  { methods: ['GET'], path: '/trading/reconcile-policies', group: 'trading' },
  { methods: ['GET'], path: '/trading/backtest-engines', group: 'trading' },
  { methods: ['POST'], path: '/trading/backtest/run', group: 'trading' },
  { methods: ['POST'], path: '/trading/backtest/estimate', group: 'trading' },
  { methods: ['GET', 'POST'], path: '/trading/live-session', group: 'trading' },
  { methods: ['GET', 'POST'], path: '/trading/exchanges', group: 'trading' },
  { methods: ['POST'], path: '/trading/exchanges/:id/refresh', group: 'trading' },
  { methods: ['DELETE'], path: '/trading/exchanges/:id', group: 'trading' },
  { methods: ['GET'], path: '/trading/egress-ip', group: 'trading' },
  { methods: ['GET'], path: '/trading/executors', group: 'trading' },
];
