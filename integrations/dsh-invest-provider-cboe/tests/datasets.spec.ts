// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { DatasetReadContext } from 'dsh-invest';
import { cboeDatasets, vixPayload } from '../src/host/datasets.ts';
import { CboeError } from '../src/host/errors.ts';
import type { CboeRow } from '../src/host/csv.ts';
import { DATASET_ID, DATASET_SYMBOLS } from '../src/shared/descriptor.ts';
import { fakePort, type FakePort } from './helpers.ts';

/** 只有收盘价的两个文件（VVIX / SKEW）。 */
const CLOSE_ONLY = new Set(['VVIX', 'SKEW']);

/** 造一份从 2026-11-07 起、连续交易日的 CSV。 */
function csvOf(symbol: string, closes: readonly number[], startDay = 7): string {
  const lines = [CLOSE_ONLY.has(symbol) ? `DATE,${symbol}` : 'DATE,OPEN,HIGH,LOW,CLOSE'];
  closes.forEach((close, index) => {
    const date = new Date(Date.UTC(2026, 10, startDay + index));
    const month = String(date.getUTCMonth() + 1).padStart(2, '0');
    const day = String(date.getUTCDate()).padStart(2, '0');
    const cell = `${month}/${day}/${date.getUTCFullYear()}`;
    lines.push(CLOSE_ONLY.has(symbol)
      ? `${cell},${close.toFixed(6)}`
      : `${cell},${close.toFixed(6)},${(close + 1).toFixed(6)},${(close - 1).toFixed(6)},${close.toFixed(6)}`);
  });
  return lines.join('\n');
}

/** 21 个交易日 → 1/5/20 三档都有。 */
const VIX = csvOf('VIX', Array.from({ length: 21 }, (_, index) => 10 + index));
/** 3 个交易日 → 只有 1 日变化。 */
const VVIX = csvOf('VVIX', [100, 101, 102]);
/** 6 个交易日 → 1 日与 5 日变化。 */
const SKEW = csvOf('SKEW', [120, 121, 122, 123, 124, 125]);

type Respond = (url: string) => { readonly status: number; readonly body: unknown };

/** 按文件名回一份 CSV；`overrides` 按指数覆盖状态或响应体。 */
function bodies(overrides: Readonly<Record<string, { status?: number; body?: unknown }>> = {}): Respond {
  return (url) => {
    const symbol = DATASET_SYMBOLS.find((one) => url.endsWith(`/${one}_History.csv`))!;
    const override = overrides[symbol];
    if (override !== undefined) return { status: override.status ?? 200, body: override.body ?? '' };
    if (symbol === 'VIX') return { status: 200, body: VIX };
    if (symbol === 'VVIX') return { status: 200, body: VVIX };
    return { status: 200, body: SKEW };
  };
}

/** 走生产路径（`ctx.port`）读一次 `cboe:vix`。 */
async function read(respond: Respond = bodies()): Promise<unknown> {
  const provider = cboeDatasets()[0]!;
  const ctx = {
    params: {},
    port: fakePort(respond),
    signal: new AbortController().signal,
  } as unknown as DatasetReadContext;
  return provider.read(ctx);
}

/** 跑一次读并取回它抛出的 `CboeError`。 */
async function errorOf(run: () => Promise<unknown>): Promise<CboeError> {
  const error = await run().catch((one: unknown) => one);
  expect(error).toBeInstanceOf(CboeError);
  return error as CboeError;
}

describe('cboe:vix 声明', () => {
  it('id、一小时下限与读缓存', () => {
    const providers = cboeDatasets();
    expect(providers.map((one) => one.id)).toEqual([DATASET_ID]);
    expect(providers[0]!.minIntervalMs).toBe(3_600_000);
    expect(providers[0]!.cacheTtlMs).toBe(3_600_000);
  });
});

describe('cboe:vix 载荷', () => {
  it('最新截面：收盘、1/5/20 日变化、asOfDate', async () => {
    const payload = await read() as {
      asOfDate: string;
      indices: Array<Record<string, unknown>>;
    };
    // 21 个交易日从 11-07 起 → 最后一天是 11-27。
    expect(payload.asOfDate).toBe('2026-11-27');
    expect(payload.indices.map((one) => one['symbol'])).toEqual(['VIX', 'VVIX', 'SKEW']);
    expect(payload.indices[0]).toEqual({
      symbol: 'VIX',
      label: 'Cboe Volatility Index',
      close: 30,
      change1d: 1,
      change5d: 5,
      change20d: 20,
    });
    expect(payload.indices[1]).toEqual({
      symbol: 'VVIX',
      label: 'Cboe VVIX Index',
      close: 102,
      change1d: 1,
    });
    expect(payload.indices[2]).toEqual({
      symbol: 'SKEW',
      label: 'Cboe SKEW Index',
      close: 125,
      change1d: 1,
      change5d: 5,
    });
  });

  it('序列长度不够时省略该档变化字段', async () => {
    const payload = await read() as { indices: Array<Record<string, unknown>> };
    const vvix = payload.indices[1]!;
    expect('change5d' in vvix).toBe(false);
    expect('change20d' in vvix).toBe(false);
    expect('change20d' in payload.indices[2]!).toBe(false);
  });

  it('浮点尾巴收掉（16.7 → 17.2 是 0.5，不是 0.4999…）', () => {
    const row = (time: number, close: number): CboeRow => ({ time, open: close, high: close, low: close, close });
    const payload = vixPayload(new Map([['VIX', [row(Date.UTC(2026, 10, 26), 16.7), row(Date.UTC(2026, 10, 27), 17.2)]]]));
    expect(payload.indices[0]!.change1d).toBe(0.5);
    expect(payload.asOfDate).toBe('2026-11-27');
  });

  it('只有表头的文件不出现，asOfDate 取剩下的最新交易日', async () => {
    const payload = await read(bodies({ VVIX: { body: 'DATE,VVIX\n' } })) as {
      asOfDate: string;
      indices: Array<Record<string, unknown>>;
    };
    expect(payload.asOfDate).toBe('2026-11-27');
    expect(payload.indices.map((one) => one['symbol'])).toEqual(['VIX', 'SKEW']);
  });

  it('三份都没有数据行 = 上游坏了', async () => {
    const empty = bodies({
      VIX: { body: 'DATE,OPEN,HIGH,LOW,CLOSE\n' },
      VVIX: { body: 'DATE,VVIX\n' },
      SKEW: { body: 'DATE,SKEW\n' },
    });
    expect((await errorOf(() => read(empty))).code).toBe('upstream-error');
  });
});

describe('cboe:vix 上游与错误', () => {
  it('读三份文件、走 cdn-api 主机、带 UA', async () => {
    const port: FakePort = fakePort(bodies());
    const provider = cboeDatasets()[0]!;
    await provider.read({
      params: {},
      port,
      signal: new AbortController().signal,
    } as unknown as DatasetReadContext);
    expect(port.calls.map((call) => call.url.split('/').pop()).sort()).toEqual([
      'SKEW_History.csv',
      'VIX_History.csv',
      'VVIX_History.csv',
    ]);
    for (const call of port.calls) {
      expect(call.url.startsWith('https://cdn-api.cboe.com/api/global/us_indices/daily_prices/')).toBe(true);
      expect(call.headers?.['user-agent']).toContain('dsh-invest-provider-cboe');
    }
  });

  it('429 → rate-limited；5xx → upstream-error；坏 CSV → upstream-error', async () => {
    const cases = [
      [bodies({ VIX: { status: 429 } }), 'rate-limited'],
      [bodies({ SKEW: { status: 500 } }), 'upstream-error'],
      [bodies({ VVIX: { body: '<html>blocked</html>' } }), 'upstream-error'],
    ] as const;
    for (const [respond, code] of cases) {
      const error = await errorOf(() => read(respond));
      expect(error.code).toBe(code);
      expect(cboeDatasets()[0]!.classifyError!(error)).toBe(code);
    }
  });
});
