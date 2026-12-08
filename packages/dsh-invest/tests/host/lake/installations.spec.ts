/**
 * 安装状态读模型：首屏只需要 venue/market 聚合，不应解析 series 覆盖段。
 */
import { describe, expect, it } from 'vitest';
import { listInstallations } from '../../../src/host/lake/installations.ts';
import type { Intent } from '../../../src/host/lake/intents.ts';

const NOW = Date.UTC(2026, 10, 7, 4, 0, 0);
const HOUR = 60 * 60 * 1_000;

function intent(id: string, venue = 'binance', marketType = 'linear-usdt'): Intent {
  return {
    id, venue, marketType, kinds: ['trade'], tfs: ['1h'],
    selector: { kind: 'all' }, target: { kind: 'latest', tfs: ['1h'] },
    createdAt: NOW - HOUR,
  } as unknown as Intent;
}

function state(seriesId: string, lastTs: number, bytes = 100): never {
  const [venue = '', marketType = '', symbol = '', kind = '', tf = ''] = seriesId.split(':');
  return {
    seriesId, venue, marketType, symbol, kind, tf,
    firstTs: lastTs - HOUR, lastTs,
    parts: 1, tailRows: 0, tailBytes: 0, tailMtime: 0, hotRows: 0, bytes,
    lastCompactedAt: 0, touchedAt: NOW,
  } as never;
}

describe('安装状态读模型', () => {
  it('按 venue/market 聚合，完成度来自缓存水位而不是覆盖段解析', () => {
    const rows = listInstallations({
      cache: {
        allSeries: () => [
          state('binance:linear-usdt:BTCUSDT:trade:1h', NOW - HOUR),
          state('binance:linear-usdt:ETHUSDT:trade:1h', NOW - 5 * 24 * HOUR),
          state('binance:linear-usdt:SOLUSDT:trade:1h', NOW - HOUR),
          state('binance:spot:BTCUSDT:trade:1h', NOW - HOUR),
        ],
        instrumentMarkets: () => [{ venue: 'binance', marketType: 'linear-usdt', count: 3 }],
      } as never,
      market: () => ({ kinds: ['trade'], timeframes: ['1h'] } as never),
    }, { version: 1, revision: 1, intents: [intent('i1')] }, new Set(), NOW);
    expect(rows).toHaveLength(1);
    const linear = rows.find((row) => row.id === 'binance:linear-usdt')!;
    expect(linear).toMatchObject({
      state: 'installing', symbolsTotal: 3, symbolsDone: 2, coveragePct: 66,
      seriesTotal: 3, seriesDone: 2, bytes: 300, paperExecutorId: 'paper:binance:linear-usdt',
    });
    expect(linear.latestAt).toBe(NOW - HOUR);
  });

  it('模拟执行器 id 由宿主解析，不用市场键硬拼', () => {
    const cache = {
      allSeries: () => [state('binance:linear-usdt:BTCUSDT:trade:1h', NOW - HOUR)],
      instrumentMarkets: () => [{ venue: 'binance', marketType: 'linear-usdt', count: 1 }],
    } as never;
    const deps = { cache, market: () => ({ kinds: ['trade'], timeframes: ['1h'] } as never) };
    const intents = { version: 1 as const, revision: 1, intents: [intent('i1', 'binance', 'linear-usdt')] };
    const resolved = listInstallations(deps, intents, new Set(), NOW, undefined,
      (venue, marketType) => venue === 'binance' && marketType === 'linear-usdt' ? 'paper:binance:linear-usdt' : undefined);
    expect(resolved[0]?.paperExecutorId).toBe('paper:binance:linear-usdt');
    // 宿主没解析到（执行器没注册）：退回按市场键拼，调用方只能当提示用。
    expect(listInstallations(deps, intents, new Set(), NOW)[0]?.paperExecutorId).toBe('paper:binance:linear-usdt');
  });

  it('有结算且覆盖 >=95% 才是 installed，否则 incomplete', () => {
    const cache = { allSeries: () => [1, 2, 3, 4].map((n) => state(`okx:spot:S${n}:trade:1h`, NOW - HOUR)), instrumentMarkets: () => [{ venue: 'okx', marketType: 'spot', count: 4 }] } as never;
    const intents = { version: 1 as const, revision: 1, intents: [intent('i1', 'okx', 'spot')] };
    expect(listInstallations({ cache, market: () => ({ kinds: ['trade'], timeframes: ['1h'] } as never) }, intents, new Set(['i1']), NOW)[0]?.state).toBe('installed');
    const partial = { allSeries: () => [state('okx:spot:S1:trade:1h', NOW - HOUR), state('okx:spot:S2:trade:1h', NOW - 5 * 24 * HOUR)], instrumentMarkets: () => [{ venue: 'okx', marketType: 'spot', count: 4 }] } as never;
    expect(listInstallations({ cache: partial, market: () => ({ kinds: ['trade'], timeframes: ['1h'] } as never) }, intents, new Set(['i1']), NOW)[0]?.state).toBe('incomplete');
  });
});
