/** Kalshi 的公开 REST 盘口与场内成交，均折到 YES 一侧。 */
import type { StreamFacet, StreamFrame, StreamTrade } from 'dsh-invest';
import { BASE, USER_AGENT } from '../shared/descriptor.ts';
import { parseTicker } from './ticker.ts';
import { marketUrl } from './urls.ts';
import { errorOfResponse } from './errors.ts';

function levels(raw: unknown, no: boolean) {
  if (!Array.isArray(raw)) throw new Error('kalshi-orderbook-invalid');
  return raw.flatMap((pair) => {
    if (!Array.isArray(pair)) return [];
    const bid = Number(pair[0]);
    const volume = Number(pair[1]);
    if (!(bid > 0 && bid < 1 && volume > 0 && Number.isFinite(volume))) return [];
    // NO 买单相当于 1 - NO 价上的 YES 卖单。避免 1 - 0.7 与 0.3 比较不等。
    return [{ price: no ? Number((1 - bid).toFixed(8)) : bid, volume }];
  }).reverse();
}

function tradesOf(raw: unknown, ticker: string): StreamTrade[] {
  if (!Array.isArray(raw)) throw new Error('kalshi-trades-invalid');
  return raw.flatMap((row): StreamTrade[] => {
    if (!row || row.ticker !== ticker || row.is_block_trade || typeof row.trade_id !== 'string') return [];
    const outcome = row.taker_outcome_side ?? row.taker_side;
    const timestamp = Date.parse(row.created_time);
    const price = Number(row.yes_price_dollars);
    const amount = Number(row.count_fp);
    if (outcome !== 'yes' && outcome !== 'no') return [];
    if (!Number.isFinite(timestamp) || !(price > 0 && price < 1 && amount > 0 && Number.isFinite(amount))) return [];
    return [{ id: row.trade_id, timestamp, price, amount, side: outcome === 'yes' ? 'buy' : 'sell' }];
  }).sort((a, b) => a.timestamp - b.timestamp);
}

export function kalshiStream(base = BASE, now = Date.now): StreamFacet {
  return {
    caps: {
      channels: ['orderbook', 'trades'], markets: ['prediction'], unwatch: true,
      connKey: (s) => [s.series.symbol, s.series.timeframe, s.session, s.channel, s.depth, s.limit].join('#'),
    },
    async connect(init) {
      const spec = init.specs[0];
      const ticker = spec && parseTicker(spec.series.symbol);
      if (!spec || !ticker) throw new Error('kalshi-symbol-required');
      const depth = spec.channel === 'orderbook';
      const seen = new Set<string>();
      let firstPage = true;
      let closed = false;
      let cancel: (() => void) | undefined;
      const url = depth
        ? marketUrl(ticker, base) + '/orderbook?depth=' + Math.max(1, Math.min(100, spec.depth ?? 20))
        : base + 'markets/trades?' + new URLSearchParams({ ticker, limit: '1000', is_block_trade: 'false' });
      const poll = async (): Promise<unknown[]> => {
        const response = await init.port.fetchJson(url, { headers: { 'user-agent': USER_AGENT } });
        if (response.status !== 200) throw errorOfResponse(response.status, 'kalshi stream', response.body);
        const body = response.body as { orderbook_fp?: { yes_dollars?: unknown; no_dollars?: unknown }; trades?: unknown };
        if (depth) return [{
          bids: levels(body?.orderbook_fp?.yes_dollars, false),
          asks: levels(body?.orderbook_fp?.no_dollars, true), asOf: now(),
        }];
        const rows = tradesOf(body?.trades, ticker);
        const first = firstPage;
        firstPage = false;
        if (!first && Array.isArray(body.trades) && body.trades.length >= 1000 && !rows.some((row) => seen.has(row.id!))) {
          // 已耗尽窗口而且找不到上次的任何一笔，交给 Hub 重连并重置排位。
          throw new Error('kalshi-trades-gap');
        }
        const fresh = rows.filter(({ id }) => {
          if (seen.has(id!)) return false;
          seen.add(id!);
          if (seen.size > 4096) seen.delete(seen.values().next().value!);
          return true;
        });
        return first ? fresh.slice(-(spec.limit ?? 100)) : fresh;
      };
      const initial = await poll();
      return {
        ready: Promise.resolve(),
        subscribe() {}, unsubscribe() {},
        frames: {
          async *[Symbol.asyncIterator](): AsyncGenerator<StreamFrame> {
            let rows = initial;
            while (!closed && !init.signal.aborted) {
              for (const payload of rows) yield { kind: 'frame', key: spec.key, payload };
              if (closed || init.signal.aborted) break;
              await new Promise<void>((resolve) => {
                const timer = setTimeout(resolve, 3000);
                timer.unref();
                cancel = () => { clearTimeout(timer); resolve(); };
              });
              if (closed || init.signal.aborted) break;
              rows = await poll();
            }
          },
        },
        async close() { closed = true; cancel?.(); },
      };
    },
  };
}
