/**
 * e2e 用的 Alpaca / Kalshi HTTP 替身。
 *
 * 只实现执行器真正会打到的端点：下单、改单、查单、账户/持仓。它不校验签名
 * （测试凭据是专门生成的），只要求请求形状对。两个服务都监听 127.0.0.1 的
 * 随机端口，由 `scripts/e2e.mjs` 注入 provider 的 endpoint 环境变量。
 *
 * @module e2e/fixtures/mock-trading-http
 */

import { createServer } from 'node:http';

function send(res, status, body, extra = {}) {
  res.writeHead(status, { 'content-type': 'application/json', ...extra });
  res.end(body === undefined ? '' : JSON.stringify(body));
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (chunks.length === 0) return undefined;
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return undefined; }
}

async function listen(handler) {
  const server = createServer((req, res) => {
    void (async () => {
      try {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1');
        const body = await readBody(req);
        await handler(req, res, url, body);
      } catch (error) {
        send(res, 500, { message: String(error) });
      }
    })();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

const iso = () => new Date().toISOString();

/**
 * 最小 Alpaca Trading API 替身：现金账户、下单、replace（换单号与 client_order_id）、撤单。
 * @returns 服务句柄与可读状态。
 */
export async function startMockAlpaca() {
  /** @type {Map<string, Record<string, unknown>>} */
  const orders = new Map();
  const byClient = new Map();
  let seq = 0;
  let clientSeq = 0;
  const account = {
    id: 'alp-e2e-account', account_number: 'E2E0001', status: 'ACTIVE', currency: 'USD',
    cash: '100000', equity: '100000', buying_power: '100000', effective_buying_power: '100000',
    trading_blocked: false, account_blocked: false, trade_suspended_by_user: false,
    shorting_enabled: true, multiplier: '2', created_at: iso(), updated_at: iso(),
  };
  const record = (body) => {
    seq += 1;
    const id = `alp-order-${seq}`;
    const clientOrderId = body.client_order_id ?? `alp-auto-${++clientSeq}`;
    const row = {
      id, client_order_id: clientOrderId,
      symbol: body.symbol, side: body.side, type: body.type, status: 'new',
      qty: body.qty, filled_qty: '0', filled_avg_price: null,
      limit_price: body.limit_price ?? null, stop_price: body.stop_price ?? null,
      time_in_force: body.time_in_force ?? 'day', created_at: iso(), updated_at: iso(),
      submitted_at: iso(), order_class: body.order_class ?? 'simple',
      extended_hours: body.extended_hours === true,
      trail_percent: body.trail_percent ?? null,
    };
    orders.set(id, row);
    byClient.set(clientOrderId, row);
    return row;
  };
  const server = await listen(async (req, res, url, body) => {
    const pathname = url.pathname;
    const method = req.method ?? 'GET';
    if (process.env.DSH_E2E_TRADING_HTTP_DEBUG === '1') console.info('[mock-alpaca]', method, req.url);
    if (method === 'POST' && pathname === '/__reset') {
      orders.clear();
      byClient.clear();
      seq = 0;
      clientSeq = 0;
      return send(res, 200, { ok: true });
    }
    if (method === 'GET' && pathname === '/v2/account') return send(res, 200, account);
    if (method === 'GET' && pathname === '/v2/positions') return send(res, 200, []);
    if (method === 'GET' && pathname.startsWith('/v2/assets/')) {
      const symbol = decodeURIComponent(pathname.slice('/v2/assets/'.length));
      return send(res, 200, {
        symbol, tradable: true, fractionable: true, status: 'active', class: 'us_equity',
        shortable: true, easy_to_borrow: true,
        min_order_size: '0.001', min_trade_increment: '0.001', price_increment: '0.01',
      });
    }
    if (method === 'POST' && pathname === '/v2/orders') return send(res, 200, record(body ?? {}));
    if (method === 'GET' && pathname === '/v2/orders:by_client_order_id') {
      const row = byClient.get(url.searchParams.get('client_order_id') ?? '');
      if (row === undefined) return send(res, 404, { message: 'not found' });
      return send(res, 200, row);
    }
    if (method === 'GET' && pathname === '/v2/orders') {
      const all = [...orders.values()].filter((row) => row.status === 'new' || row.status === 'partially_filled' || row.status === 'accepted');
      return send(res, 200, all.reverse().slice(0, Number(url.searchParams.get('limit') ?? 500)));
    }
    if (method === 'GET' && pathname.startsWith('/v2/orders/')) {
      const row = orders.get(decodeURIComponent(pathname.slice('/v2/orders/'.length)));
      return row === undefined ? send(res, 404, { message: 'not found' }) : send(res, 200, row);
    }
    if (method === 'PATCH' && pathname.startsWith('/v2/orders/')) {
      const id = decodeURIComponent(pathname.slice('/v2/orders/'.length));
      const previous = orders.get(id);
      if (previous === undefined) return send(res, 404, { message: 'not found' });
      if (previous.status !== 'new' && previous.status !== 'partially_filled' && previous.status !== 'accepted') {
        return send(res, 422, { message: 'order is not replaceable' });
      }
      const next = record({
        symbol: previous.symbol, side: previous.side, type: previous.type,
        qty: body?.qty ?? previous.qty,
        limit_price: body?.limit_price ?? previous.limit_price,
        stop_price: body?.stop_price ?? previous.stop_price,
        time_in_force: body?.time_in_force ?? previous.time_in_force,
        // 模拟 Alpaca：replace 的是一张全新订单，client_order_id 也随之变化。
      });
      previous.status = 'replaced';
      next.replaces = id;
      return send(res, 200, next);
    }
    if (method === 'DELETE' && pathname.startsWith('/v2/orders/')) {
      const row = orders.get(decodeURIComponent(pathname.slice('/v2/orders/'.length)));
      if (row === undefined) return send(res, 404, { message: 'not found' });
      if (row.status === 'filled' || row.status === 'canceled' || row.status === 'replaced') {
        return send(res, 422, { message: 'order is not cancelable' });
      }
      row.status = 'canceled';
      return send(res, 204, undefined);
    }
    return send(res, 404, { message: `unhandled ${method} ${pathname}` });
  });
  return { ...server, orders };
}

/**
 * 最小 Kalshi Trade API 替身：账户、持仓、市场、订单、amend、撤单。
 * @returns 服务句柄。
 */
export async function startMockKalshi() {
  /** @type {Map<string, Record<string, unknown>>} */
  const orders = new Map();
  let seq = 0;
  const ORDER_TICKER = 'KXE2E-26DEC31-T50';
  const orderRow = (body) => {
    seq += 1;
    const id = `kalshi-e2e-${seq}`;
    const price = Number(body.price);
    const row = {
      order_id: id,
      user_id: 'e2e-user',
      client_order_id: body.client_order_id ?? `kalshi-auto-${seq}`,
      ticker: body.ticker,
      outcome_side: body.side === 'ask' ? 'no' : 'yes',
      book_side: body.side,
      side: body.side === 'ask' ? 'no' : 'yes',
      action: body.side === 'ask' ? 'sell' : 'buy',
      type: body.time_in_force === 'immediate_or_cancel' ? 'market' : 'limit',
      status: 'resting',
      yes_price_dollars: price.toFixed(4),
      no_price_dollars: (1 - price).toFixed(4),
      fill_count_fp: '0.00',
      remaining_count_fp: body.count,
      initial_count_fp: body.count,
      taker_fees_dollars: '0.0000',
      maker_fees_dollars: '0.0000',
      taker_fill_cost_dollars: '0.0000',
      maker_fill_cost_dollars: '0.0000',
      created_time: iso(),
      last_update_time: iso(),
    };
    orders.set(id, row);
    return row;
  };
  const server = await listen(async (req, res, url, body) => {
    const pathname = url.pathname;
    const method = req.method ?? 'GET';
    if (process.env.DSH_E2E_TRADING_HTTP_DEBUG === '1') console.info('[mock-kalshi]', method, req.url);
    if (method === 'POST' && pathname === '/__reset') {
      orders.clear();
      seq = 0;
      return send(res, 200, { ok: true });
    }
    if (method === 'GET' && pathname === '/trade-api/v2/api_keys') {
      const id = req.headers['kalshi-access-key'];
      if (!id) return send(res, 401, { error: { code: 'missing_key' } });
      return send(res, 200, { api_keys: [{ api_key_id: id, scopes: ['read', 'write::trade'] }] });
    }
    if (pathname === '/trade-api/v2/portfolio/balance') {
      return send(res, 200, { balance_dollars: '1000.0000', portfolio_value_dollars: '1000.0000', updated_ts: Date.now() });
    }
    if (pathname === '/trade-api/v2/portfolio/positions') {
      return send(res, 200, { market_positions: [], event_positions: [], cursor: '' });
    }
    if (pathname === '/trade-api/v2/portfolio/fills') return send(res, 200, { fills: [], cursor: '' });
    if (method === 'GET' && pathname === '/trade-api/v2/portfolio/orders') {
      const status = url.searchParams.get('status');
      const ticker = url.searchParams.get('ticker');
      const rows = [...orders.values()].filter((row) => (status === null || status === '' || row.status === status)
        && (ticker === null || ticker === '' || row.ticker === ticker));
      if (process.env.DSH_E2E_TRADING_HTTP_DEBUG === '1') {
        console.info('[mock-kalshi] orders', rows.map((row) => [row.order_id, row.client_order_id, row.ticker, row.status].join('|')).join(','));
      }
      return send(res, 200, { orders: rows.reverse(), cursor: '' });
    }
    if (method === 'GET' && pathname.startsWith('/trade-api/v2/portfolio/orders/')) {
      const row = orders.get(decodeURIComponent(pathname.slice('/trade-api/v2/portfolio/orders/'.length)));
      return row === undefined ? send(res, 404, { error: { message: 'not found' } }) : send(res, 200, { order: row });
    }
    if (method === 'POST' && pathname === '/trade-api/v2/portfolio/events/orders') {
      const row = orderRow(body ?? {});
      return send(res, 201, {
        order_id: row.order_id, client_order_id: row.client_order_id,
        fill_count: '0.00', remaining_count: row.remaining_count_fp, ts_ms: Date.now(),
      });
    }
    if (method === 'POST' && /^\/trade-api\/v2\/portfolio\/events\/orders\/[^/]+\/amend$/.test(pathname)) {
      const id = decodeURIComponent(pathname.split('/').slice(-2)[0]);
      const row = orders.get(id);
      if (row === undefined) return send(res, 404, { error: { message: 'not found' } });
      const price = Number(body?.price ?? row.yes_price_dollars);
      const count = String(body?.count ?? row.initial_count_fp);
      row.yes_price_dollars = price.toFixed(4);
      row.no_price_dollars = (1 - price).toFixed(4);
      row.initial_count_fp = count;
      row.remaining_count_fp = count;
      row.last_update_time = iso();
      return send(res, 200, {
        order_id: id, remaining_count: count, fill_count: '0.00', ts_ms: Date.now(),
      });
    }
    if (method === 'DELETE' && /^\/trade-api\/v2\/portfolio\/events\/orders\/[^/]+$/.test(pathname)) {
      const id = decodeURIComponent(pathname.split('/').at(-1));
      const row = orders.get(id);
      if (row === undefined) return send(res, 404, { error: { message: 'not found' } });
      row.status = 'canceled';
      return send(res, 200, { order_id: id, reduced_by: row.remaining_count_fp, ts_ms: Date.now() });
    }
    if (method === 'GET' && pathname === `/trade-api/v2/markets/${ORDER_TICKER}`) {
      return send(res, 200, {
        market: {
          ticker: ORDER_TICKER, title: 'E2E test market', status: 'active',
          price_ranges: [{ start: '0.0000', end: '1.0000', step: '0.0100' }],
          fractional_trading_enabled: false,
          last_price_dollars: '0.5000', yes_bid_dollars: '0.4900', yes_ask_dollars: '0.5100',
          event_ticker: 'KXE2E-26DEC31',
        },
      });
    }
    if (method === 'GET' && pathname === `/trade-api/v2/markets/${ORDER_TICKER}/orderbook`) {
      return send(res, 200, { orderbook: { yes: [[49, 100]], no: [[49, 100]] } });
    }
    return send(res, 404, { error: { message: `unhandled ${method} ${pathname}` } });
  });
  return { ...server, orders, ORDER_TICKER };
}
