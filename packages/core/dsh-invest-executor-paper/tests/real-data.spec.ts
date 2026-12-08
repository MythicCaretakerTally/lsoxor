// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { ExecutorScope, OrderIntent, PaperBar, TradingAccount } from 'dsh-invest';
import { createCashPaperExecutor } from '../src/index.ts';

const DAY = 86_400_000;
/** 真实网络数据，默认跳过；`DSH_REAL_DATA=1` 时跑。 */
const REAL = process.env['DSH_REAL_DATA'] === '1';

/** 真实腾讯日线；不 mock 任何价格。 */
async function realBars(): Promise<Array<{ at: number; open: number; high: number; low: number; close: number; prevClose?: number }>> {
  const response = await fetch('https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=sh600519,day,,,30,qfq');
  const body = await response.json() as { data?: { sh600519?: { qfqday?: string[][] } } };
  const rows = body.data?.sh600519?.qfqday ?? [];
  const bars = rows.map((row) => ({
    at: Date.parse(`${row[0]!}T00:00:00+08:00`),
    open: Number(row[1]),
    close: Number(row[2]),
    high: Number(row[3]),
    low: Number(row[4]),
  }));
  return bars.map((bar, index) => ({
    ...bar,
    ...(index === 0 ? {} : { prevClose: bars[index - 1]!.close }),
  }));
}

function account(balance = 1_000_000): TradingAccount {
  return { id: 'a1', label: 'real', executorId: 'paper:real:stock', mode: 'paper', balance, defaultRiskRuleId: 'full-access', createdAt: 1, updatedAt: 1 };
}

function intent(overrides: Partial<OrderIntent> = {}): OrderIntent {
  return {
    clientOrderId: 'c1', executorSessionId: 's1', accountId: 'a1', instrument: { venue: 'tencent', ticker: 'sh600519' },
    side: 'buy', type: 'market', qty: 100, referencePrice: 0, basis: 'real-data', ...overrides,
  } as OrderIntent;
}

describe.skipIf(!REAL)('真实腾讯日线', () => {
  it('真实 600519 日线驱动一手成交、T+1 与挂单', async () => {
    const bars = await realBars();
    expect(bars.length).toBeGreaterThan(5);
    const latest = bars.at(-1)!;
    const previous = bars.at(-2)!;
    let now = latest.at + 15 * 3_600_000;
    const barsByAt = new Map(bars.map((bar) => [bar.at, bar]));

    const scope: ExecutorScope = {
      root: '/tmp/real',
      now: () => now,
      egress: async () => { throw new Error('must not egress'); },
      credentialStore: () => { throw new Error('must not read credentials'); },
    } as ExecutorScope;

    const paper = createCashPaperExecutor({
      scope,
      id: 'paper:real:stock',
      venue: 'real',
      marketType: 'stock',
      settleCurrency: 'CNY',
      rules: {
        lotSize: 100,
        t1: true,
        priceLimitBps: 1_000,
        fee: { commissionBps: 3, commissionMin: 5, transferBps: 0.1, stampDutyBps: 5, stampDutyOnSellOnly: true },
      },
      instrumentOf: (value) => {
        const code = value.instrument.ticker.replace(/^sh/i, '');
        return /^\d{6}$/.test(code) ? { key: `sh${code}`, code, exchange: 'sh' } : undefined;
      },
      barOf: async (ref) => {
        if (ref.code !== '600519') return undefined;
        // 湖里“最新”的是今天；用 now 选出当前可见的最后一根。
        const visible = bars.filter((bar) => bar.at <= now).at(-1);
        return visible as PaperBar | undefined;
      },
      refOfKey: (key) => {
        const code = key.replace(/^sh/i, '');
        return /^\d{6}$/.test(code) ? { key, code, exchange: 'sh' } : undefined;
      },
    });

    const fill = await paper.place(intent({ referencePrice: latest.close }), account());
    expect('fillId' in fill).toBe(true);
    if (!('fillId' in fill)) throw new Error('expected fill');
    expect(fill.price).toBe(latest.close);
    expect(fill.qty).toBe(100);
    const snapshot = await paper.snapshotExecutorSession(account(), 's1');
    expect(snapshot.positions[0]).toMatchObject({ instrument: { venue: 'tencent', ticker: 'sh600519' }, qty: 100, sellableQty: 0, todayQty: 100 });
    expect(snapshot.equity).toBeCloseTo(snapshot.cash + 100 * latest.close, 6);
    // 真实收盘价高于昨收时，涨跌停校验应放行；这里顺便钉住昨收传下来了。
    expect(latest.prevClose).toBe(previous.close);
    void barsByAt;

    // 第二天：T+1 解锁后可卖，成交价取当天（仍是最新一根）真实收盘。
    now = latest.at + DAY + 15 * 3_600_000;
    const sell = await paper.place(intent({
      clientOrderId: 'c2', side: 'sell', qty: 100, referencePrice: latest.close,
    }), account());
    expect('fillId' in sell).toBe(true);
  });
});
