// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 真实数据：腾讯公开日线 → `tencent-paper` 的规则/费用/持仓归一。
 *
 * 默认跳过（网络/休市不稳定）；`DSH_REAL_DATA=1` 时跑。
 */
import { describe, expect, it } from 'vitest';
import type { ExecutorScope, OrderIntent, PaperBar } from 'dsh-invest';
import { tencentManifests } from '../src/shared/manifest.ts';

const REAL = process.env['DSH_REAL_DATA'] === '1';
const DAY = 86_400_000;

async function realBars(): Promise<PaperBar[]> {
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

function account() {
  return { id: 'a1', label: 'real', executorId: 'paper:tencent:stock', mode: 'paper' as const, balance: 1_000_000, defaultRiskRuleId: 'full-access', createdAt: 1, updatedAt: 1 };
}

function intent(overrides: Partial<OrderIntent> = {}): OrderIntent {
  return {
    clientOrderId: 'r1', executorSessionId: 's1', accountId: 'a1', instrument: { venue: 'tencent', ticker: '600519' },
    side: 'buy', type: 'market', qty: 100, referencePrice: 0, basis: 'real', ...overrides,
  } as OrderIntent;
}

describe.skipIf(!REAL)('tencent-paper 真实日线', () => {
  it('600519 一手成交，持仓保留结构化标的，T+1 跨日可卖', async () => {
    const bars = await realBars();
    expect(bars.length).toBeGreaterThan(5);
    const latest = bars.at(-1)!;
    let now = latest.at + 15 * 3_600_000;
    const scope: ExecutorScope = {
      root: '/tmp/tencent-real',
      now: () => now,
      egress: async () => { throw new Error('paper must not egress'); },
      credentialStore: () => { throw new Error('paper must not read credentials'); },
      paper: {
        async bar(query) {
          if (query.ticker !== '600519') return undefined;
          return bars.filter((bar) => bar.at <= now).at(-1);
        },
        async instrument() { return undefined; },
        async funding() { return []; },
      },
    } as ExecutorScope;

    const manifest = tencentManifests().find((one) => one.id === 'tencent')!;
    const paper = manifest.facets.execution!.createIn!('paper', 'stock', scope);
    const fill = await paper.place(intent({ referencePrice: latest.close }), account());
    expect(fill).toMatchObject({ qty: 100, price: latest.close, instrument: { venue: 'tencent', ticker: '600519' } });

    const snapshot = await (paper as unknown as {
      snapshotExecutorSession: (a: ReturnType<typeof account>, s: string) => Promise<{ cash: number; equity: number; positions: readonly Record<string, unknown>[] }>;
    }).snapshotExecutorSession(account(), 's1');
    expect(snapshot.positions[0]).toMatchObject({ instrument: { venue: 'tencent', ticker: '600519' }, qty: 100, sellableQty: 0 });
    expect(snapshot.equity).toBeCloseTo(snapshot.cash + 100 * latest.close, 6);

    now = latest.at + DAY + 15 * 3_600_000;
    const sell = await paper.place(intent({ clientOrderId: 'r2', side: 'sell', qty: 100, referencePrice: latest.close }), account());
    expect(sell).toMatchObject({ qty: 100, price: latest.close });
  });
});
