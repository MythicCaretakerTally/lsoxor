// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { EgressPort } from 'dsh-invest';
import type { YahooMarket } from '../src/shared/descriptor.ts';
import { yahooManifests } from '../src/shared/manifest.ts';
import { yahooAccepts, yahooWorldIndexAccepts } from '../src/host/symbol.ts';

/** 任何 fetchJson 调用都视为 bug：目录必须是纯静态的。 */
const PORT: EgressPort = {
  async fetchJson() {
    throw new Error('catalog 不应读取 EgressPort');
  },
};

interface Case {
  readonly venue: string;
  readonly market: YahooMarket;
  readonly minRows: number;
  readonly known: readonly string[];
}

const CASES: readonly Case[] = [
  { venue: 'yahoo.us', market: 'us', minRows: 60, known: ['AAPL', 'BRK-B', 'MSTR'] },
  { venue: 'yahoo.hk', market: 'hk', minRows: 45, known: ['0700.HK', '9988.HK', '0939.HK'] },
  { venue: 'yahoo.cn', market: 'cn', minRows: 70, known: ['600519.SS', '000001.SZ', '300750.SZ'] },
  { venue: 'yahoo.jp', market: 'jp', minRows: 5, known: ['7203.T', '6758.T'] },
  { venue: 'yahoo.kr', market: 'kr', minRows: 5, known: ['005930.KS', '000660.KS'] },
  { venue: 'yahoo.tw', market: 'tw', minRows: 5, known: ['2330.TW', '2317.TW'] },
  { venue: 'yahoo.in', market: 'in', minRows: 5, known: ['RELIANCE.NS', 'INFY.NS'] },
];

describe('静态 catalog', () => {
  const manifests = new Map(yahooManifests().map((manifest) => [manifest.id, manifest]));

  for (const { venue, market, minRows, known } of CASES) {
    describe(venue, () => {
      const manifest = manifests.get(venue)!;
      const catalogOf = () => manifest.facets.catalog!;

      it('挂了 catalog 且声明带展示名', () => {
        expect(manifest.facets.catalog).toBeDefined();
        expect(manifest.facets.catalog!.caps.names).toBe(true);
      });

      it('纯静态：fetchJson 必抛的 port 上仍返回行', async () => {
        const rows = await catalogOf().list('stock', PORT);
        expect(rows.length).toBeGreaterThanOrEqual(minRows);
      });

      it('每行通过本 venue 的 matcher；ticker 唯一、description 非空', async () => {
        const rows = await catalogOf().list('stock', PORT);
        const accepts = yahooAccepts(market);
        const tickers = rows.map((row) => row.ticker);

        expect(new Set(tickers).size).toBe(tickers.length);
        for (const row of rows) {
          expect(row.ticker.trim()).not.toBe('');
          expect(accepts(row.ticker)).toBe(true);
          expect(row.description?.trim()).not.toBe('');
        }
      });

      it('抽查已知 ticker', async () => {
        const tickers = new Set((await catalogOf().list('stock', PORT)).map((row) => row.ticker));
        for (const ticker of known) expect(tickers.has(ticker)).toBe(true);
      });
    });
  }

  it('港股行是 4 位代码 + .HK', async () => {
    const rows = await manifests.get('yahoo.hk')!.facets.catalog!.list('stock', PORT);
    for (const row of rows) expect(row.ticker).toMatch(/^\d{4,5}\.HK$/);
  });

  it('美股用 Yahoo 的 BRK-B 写法', async () => {
    const rows = await manifests.get('yahoo.us')!.facets.catalog!.list('stock', PORT);
    const tickers = new Set(rows.map((row) => row.ticker));
    expect(tickers.has('BRK-B')).toBe(true);
    expect(tickers.has('BRK.B')).toBe(false);
  });

  it('指数目录包含美股与全球指数种子', async () => {
    const usRows = await manifests.get('yahoo.index')!.facets.catalog!.list('stock', PORT);
    expect(usRows.map((row) => row.ticker)).toContain('^GSPC');
    const worldRows = await manifests.get('yahoo.index.world')!.facets.catalog!.list('stock', PORT);
    expect(worldRows.map((row) => row.ticker)).toEqual(expect.arrayContaining(['N225.JP', 'HSI.HK', 'GSPC.US']));
    expect(worldRows.every((row) => yahooWorldIndexAccepts(row.ticker))).toBe(true);
  });
});
