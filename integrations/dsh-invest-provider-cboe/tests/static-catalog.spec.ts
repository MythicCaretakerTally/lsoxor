// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { EgressPort, SymbolRow } from 'dsh-invest';
import { INDEX_LABEL, SYMBOLS } from '../src/shared/descriptor.ts';
import { cboeManifests } from '../src/shared/manifest.ts';

/** 静态目录不该读上游：出站面被调用就说明实现偷偷发了请求。 */
const NO_EGRESS: EgressPort = {
  fetchJson: async () => { throw new Error('static catalog must not fetch'); },
};

const manifest = cboeManifests()[0]!;

async function catalogRows(): Promise<readonly SymbolRow[]> {
  const catalog = manifest.facets.catalog;
  if (catalog === undefined) throw new Error('cboe 缺少 catalog 切面');
  return catalog.list('stock', NO_EGRESS);
}

describe('cboe 静态目录', () => {
  it('注册了 catalog，caps 声明展示名', () => {
    expect(manifest.facets.catalog).toBeDefined();
    expect(manifest.facets.catalog?.caps.names).toBe(true);
  });

  it('纯静态：出站面必抛错的 port 上仍返回六行', async () => {
    const rows = await catalogRows();
    expect(rows.length).toBe(SYMBOLS.length);
  });

  it('ticker 集合恰好等于 SYMBOLS，且每行都通过 venue 的 matcher', async () => {
    const rows = await catalogRows();
    expect(rows.map((row) => row.ticker).sort()).toEqual([...SYMBOLS].sort());
    const symbols = manifest.markets[0]!.symbols as { matches: (symbol: string) => boolean };
    for (const row of rows) expect(symbols.matches(row.ticker), row.ticker).toBe(true);
  });

  it('ticker 唯一、非空，description 非空，type 是 index', async () => {
    const rows = await catalogRows();
    const tickers = rows.map((row) => row.ticker);
    expect(new Set(tickers).size).toBe(tickers.length);
    for (const row of rows) {
      expect(row.ticker.trim()).not.toBe('');
      expect(row.description?.trim()).toBeTruthy();
      expect(row.type).toBe('index');
    }
  });

  it('抽查已知指数，描述取自 INDEX_LABEL', async () => {
    const rows = await catalogRows();
    const byTicker = new Map(rows.map((row) => [row.ticker, row]));
    for (const ticker of ['VIX', 'VVIX', 'SKEW'] as const) {
      expect(byTicker.get(ticker)?.description, ticker).toBe(INDEX_LABEL[ticker].zh);
    }
  });
});
