// free signals: https://194-242-56-10.sslip.io/m/gh
/** OpenD 每条连接只订阅一种行情，串行读取，关闭连接时释放订阅。 */
import { setTimeout as delay } from 'node:timers/promises';
import type { StreamFacet, StreamFrame, StreamTrade } from 'dsh-invest';
import { createFutuClient, FutuError } from './client.ts';
import { allBytesOf, bytesField, doubleField, fieldsOf, numberField, textOf, type Field } from './proto.ts';
import { futuSymbolOf, type FutuMarket } from './symbol.ts';
import { zonedMsOf } from './time.ts';

function millis(seconds: number) {
  return Math.round(seconds < 1e12 ? seconds * 1000 : seconds);
}

function levels(fields: readonly Field[], field: number, depth: number) {
  return allBytesOf(fields, field).flatMap((raw) => {
    const row = fieldsOf(raw);
    const price = doubleField(row, 1);
    const volume = doubleField(row, 5) ?? numberField(row, 2);
    return price && price > 0 && volume && volume > 0 ? [{ price, volume }] : [];
  }).slice(0, depth);
}

function ticks(fields: readonly Field[], timezone: string, seen: Set<string>, initial: boolean) {
  const rows: StreamTrade[] = [];
  const batch = allBytesOf(fields, 2);
  let overlap = false;
  for (const raw of batch) {
    const row = fieldsOf(raw);
    const sequence = row.find((entry) => entry.field === 2 && entry.wire === 0);
    if (!sequence) continue;
    const id = sequence.raw?.join('.') ?? String(sequence.value);
    if (seen.has(id)) { overlap = true; continue; }
    seen.add(id);
    if (seen.size > 4096) seen.delete(seen.values().next().value!);
    const dir = numberField(row, 3);
    const type = numberField(row, 8);
    if (dir !== 1 && dir !== 2) continue;
    if (type !== undefined && type !== 1 && type !== 4) continue;
    const price = doubleField(row, 4);
    const amount = doubleField(row, 12) ?? numberField(row, 5);
    if (!price || price <= 0 || !amount || amount <= 0) continue;
    const ts = doubleField(row, 11);
    const timestamp = ts ? millis(ts) : zonedMsOf(textOf(bytesField(row, 1)) ?? '', timezone);
    rows.push({ id, timestamp, side: dir === 1 ? 'buy' : 'sell', price, amount });
  }
  if (!initial && batch.length >= 1000 && !overlap) throw new Error('futu-trades-gap');
  return rows.sort((a, b) => a.timestamp - b.timestamp);
}

function unsupported() {
  return Object.assign(new Error('OpenD 行情不可用'), { code: 'not-covered' });
}

export function futuStream(market: FutuMarket, timezone: string): StreamFacet {
  return {
    caps: {
      channels: ['orderbook', 'trades'], markets: ['stock'], unwatch: true,
      connKey: (s) => [s.series.symbol, s.series.timeframe, s.session, s.channel, s.depth, s.limit].join('#'),
    },
    async connect(init) {
      const spec = init.specs[0];
      const symbol = spec && futuSymbolOf(spec.series.symbol);
      const { openWebSocket } = init.port;
      if (!openWebSocket || !spec || symbol?.market !== market
        || (spec.channel !== 'orderbook' && spec.channel !== 'trades')) throw unsupported();
      const client = createFutuClient({ openWebSocket });
      const controller = new AbortController();
      const signal = AbortSignal.any([controller.signal, init.signal]);
      const seen = new Set<string>();
      try {
        const read = await client.subscribe(symbol, spec.channel);
        const initial = await read();
        return {
          ready: Promise.resolve(),
          subscribe() {}, unsubscribe() {},
          frames: {
            async *[Symbol.asyncIterator](): AsyncGenerator<StreamFrame> {
              let response = initial;
              while (!signal.aborted) {
                if (spec.channel === 'orderbook') {
                  const depth = spec.depth ?? 10;
                  const at = Math.max(doubleField(response, 5) ?? 0, doubleField(response, 7) ?? 0);
                  yield { kind: 'frame', key: spec.key, payload: {
                    asks: levels(response, 2, depth), bids: levels(response, 3, depth),
                    asOf: at ? millis(at) : Date.now(),
                  } };
                } else {
                  const rows = ticks(response, timezone, seen, response === initial);
                  for (const payload of response === initial ? rows.slice(-(spec.limit ?? 100)) : rows) {
                    yield { kind: 'frame', key: spec.key, payload };
                  }
                }
                await delay(3000, undefined, { signal, ref: false }).catch((error) => {
                  if (!signal.aborted) throw error;
                });
                if (!signal.aborted) response = await read();
              }
            },
          },
          async close() { controller.abort(); client.close(); },
        };
      } catch (error) {
        client.close();
        if (error instanceof FutuError && error.notCovered) throw unsupported();
        throw error;
      }
    },
  };
}
