// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 线上模拟盘复用 Hub 的公共盘口与成交。一个工作区的同一标的只保留一段有界流水。
 *
 * 盘口与逐笔是两个独立通道：只有盘口的 venue 拿到 `depth` 档（保守盘口撮合），
 * 只有逐笔的 venue 拿到 `trades` 档（成交驱动撮合），两个都没有才返回 undefined
 * 让 paper 回退 K 线模拟。
 */
import { randomUUID } from 'node:crypto';
import type { DepthLevel, DepthSnapshot } from '../../shared/detail.ts';
import { marketOfKey } from '../../shared/invest/identity.ts';
import type { StreamTrade } from '../../shared/invest/stream.ts';
import type { InvestHub, HubSubscription } from '../invest/hub/index.ts';
import type { PaperMarketRef, PaperOrderFlow, PaperOrderFlowTier } from './executors.ts';
import { onlinePaperTickerOf } from './paper-online.ts';

const MAX_TRADES = 8192;
const IDLE_MS = 300_000;
const STALE_MS = 30_000;

/** 一个 venue 的通道 → 数据等级；两个通道都没有时 undefined。 */
export function paperFlowTierOf(channels: readonly string[] | undefined): PaperOrderFlowTier | undefined {
  const depth = channels?.includes('orderbook') === true;
  const trades = channels?.includes('trades') === true;
  if (!depth && !trades) return undefined;
  if (depth && trades) return 'depth-trades';
  return depth ? 'depth' : 'trades';
}

function levels(rows: readonly DepthLevel[], sign: number): DepthLevel[] {
  return rows.filter((row) => row && Number.isFinite(row.price) && row.price > 0
    && Number.isFinite(row.volume) && row.volume > 0).sort((a, b) => sign * (a.price - b.price));
}

function subscribe(
  hub: Pick<InvestHub, 'subscribe'>,
  workspace: string,
  query: PaperMarketRef,
  remove: () => void,
  tier: PaperOrderFlowTier,
) {
  const { venue, marketType, ticker } = query;
  const streamKey = JSON.stringify([venue, marketType, query.exchange, ticker]);
  const series = { venue, ...marketOfKey(marketType)!, symbol: onlinePaperTickerOf(ticker), timeframe: '1m' as const };
  const wantDepth = tier !== 'trades';
  const wantTrades = tier !== 'depth';
  const expected = (wantDepth ? 1 : 0) + (wantTrades ? 1 : 0);
  let epoch = randomUUID();
  let depth: DepthSnapshot | undefined;
  let latestDepthAt = 0;
  let seq = 0;
  const trades: PaperOrderFlow['trades'][number][] = [];
  const seen = new Set<string>();
  const subscriptions: HubSubscription[] = [];
  let stopped = false;
  let unsupported = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let ready!: () => void;
  const initial = new Promise<void>((resolve) => { ready = resolve; });
  let readySent = false;
  let connected = 0;
  const offline = new Set<string>();

  const markReady = (): void => {
    if (readySent || connected < expected) return;
    if (wantDepth && depth === undefined) return;
    readySent = true;
    ready();
  };

  function stop() {
    if (stopped) return;
    stopped = true;
    remove();
    clearTimeout(timer);
    for (const subscription of subscriptions) subscription.stop();
    if (!readySent) {
      readySent = true;
      ready();
    }
  }
  function reset() {
    epoch = randomUUID();
    depth = undefined;
    trades.length = 0;
    seq = 0;
  }
  function onDepth(value: DepthSnapshot) {
    if (value?.marketClosed || value?.stale) { reset(); return; }
    const asOf = value?.asOf ?? Date.now();
    if (asOf < latestDepthAt) return;
    if (!Number.isFinite(asOf) || Math.abs(Date.now() - asOf) > STALE_MS
      || !Array.isArray(value?.bids) || !Array.isArray(value.asks)) { reset(); return; }
    latestDepthAt = asOf;
    if (depth && asOf - depth.asOf! > STALE_MS) reset();
    const bids = levels(value.bids, -1);
    const asks = levels(value.asks, 1);
    if (bids.length !== value.bids.length || asks.length !== value.asks.length
      || (!bids.length && !asks.length) || (bids[0] && asks[0] && bids[0].price >= asks[0].price)) {
      reset();
      return;
    }
    depth = { ...value, bids, asks, asOf };
    // 只有盘口时 seq 是快照序号；两档齐全时 seq 属于逐笔序列（见 onTrade）。
    if (!wantTrades) seq += 1;
    markReady();
  }
  function onTrade(row: StreamTrade) {
    // 无方向逐笔仍能证明严格穿价，但不能按主动方向推进 L2 排队。
    if (!row || ((wantDepth || row.side !== undefined) && row.side !== 'buy' && row.side !== 'sell')
      || !Number.isFinite(row.timestamp)
      || !Number.isFinite(row.price) || row.price <= 0 || !Number.isFinite(row.amount) || row.amount <= 0
      || row.timestamp > Date.now() || row.timestamp < Date.now() - IDLE_MS) return;
    const key = row.id || [row.timestamp, row.side, row.price, row.amount].join('/');
    if (seen.has(key)) return;
    seen.add(key);
    trades.push({ ...row, seq: ++seq });
    if (seen.size > MAX_TRADES) seen.delete(seen.values().next().value!);
    if (trades.length > MAX_TRADES) trades.splice(0, MAX_TRADES / 4);
  }
  const channels: ('orderbook' | 'trades')[] = [];
  if (wantDepth) channels.push('orderbook');
  if (wantTrades) channels.push('trades');
  for (const channel of channels) {
    void hub.subscribe(venue, {
      workspace, series, channel, ...(channel === 'orderbook' ? { depth: 20 } : {}),
    }, {
      push(frame) {
        if (stopped) return;
        // 轮询源在 retrying 后可能直接发有效数据，不另发 live。
        offline.delete(channel);
        if (offline.size) return;
        const data = (frame as { payload?: unknown })?.payload;
        if (channel === 'orderbook') onDepth(data as DepthSnapshot);
        else onTrade(data as StreamTrade);
      },
      status(state) {
        if (state === 'down') stop();
        else if (state === 'retrying') { offline.add(channel); reset(); }
        else offline.delete(channel);
      },
    }, { delivery: channel === 'trades' ? 'journal' : 'latest' }).then((subscription) => {
      if (stopped) { subscription.stop(); return; }
      subscriptions.push(subscription);
      connected += 1;
      markReady();
    }).catch((error) => {
      if (!stopped && error?.code === 'not-covered') unsupported = true;
      stop();
    });
  }
  return {
    stop,
    async read(): Promise<PaperOrderFlow | undefined | null> {
      clearTimeout(timer);
      timer = setTimeout(stop, IDLE_MS);
      timer.unref();
      let timeout: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([initial, new Promise<void>((resolve) => { timeout = setTimeout(resolve, 3000); })]);
      clearTimeout(timeout);
      if (unsupported) return undefined;
      if (stopped || connected < expected || offline.size > 0) return null;
      if (wantDepth && (depth === undefined || Date.now() - depth.asOf! > STALE_MS)) return null;
      return {
        streamKey,
        epoch,
        tier,
        ...(wantDepth && depth !== undefined ? { depth } : {}),
        seq,
        trades: wantTrades ? trades.slice() : [],
      };
    },
  };
}

export function createPaperOrderFlow(
  hub: Pick<InvestHub, 'subscribe'>,
  channelsOf: (venue: string) => readonly string[] | undefined,
) {
  const tapes = new Map<string, ReturnType<typeof subscribe>>();
  return {
    async read(root: string, query: PaperMarketRef): Promise<PaperOrderFlow | undefined | null> {
      const channels = channelsOf(query.venue);
      const tier = paperFlowTierOf(channels);
      if (tier === undefined || !marketOfKey(query.marketType)) return undefined;
      const key = JSON.stringify([root, query.venue, query.marketType, query.exchange, query.ticker]);
      let tape = tapes.get(key);
      if (!tape) {
        tape = subscribe(hub, root, query, () => tapes.delete(key), tier);
        tapes.set(key, tape);
      }
      return tape.read();
    },
    dispose() {
      for (const tape of tapes.values()) tape.stop();
    },
  };
}
