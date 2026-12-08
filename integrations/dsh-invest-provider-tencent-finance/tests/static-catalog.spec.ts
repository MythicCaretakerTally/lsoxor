// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { EgressPort, SymbolRow } from 'dsh-invest';
import { tencentManifests } from '../src/shared/manifest.ts';

/** 静态目录不该读上游：出站面被调用就说明实现偷偷发了请求。 */
const NO_EGRESS: EgressPort = {
  fetchJson: async () => { throw new Error('static catalog must not fetch'); },
};

function manifestOf(id: string) {
  const manifest = tencentManifests().find((one) => one.id === id);
  if (manifest === undefined) throw new Error(`缺少 ${id} manifest`);
  return manifest;
}

async function catalogRows(id: string): Promise<readonly SymbolRow[]> {
  const catalog = manifestOf(id).facets.catalog;
  if (catalog === undefined) throw new Error(`${id} 缺少 catalog 切面`);
  return catalog.list('stock', NO_EGRESS);
}

describe.each([
  { id: 'tencent.index', minRows: 11, known: ['sh000001', 'sz399001', 'sz399006'] },
  { id: 'tencent.index.world', minRows: 6, known: ['hkHSI', 'hkHSTECH', 'usINX'] },
])('$id 静态目录', ({ id, minRows, known }) => {
  it('注册了 catalog，caps 声明展示名', () => {
    expect(manifestOf(id).facets.catalog).toBeDefined();
    expect(manifestOf(id).facets.catalog?.caps.names).toBe(true);
  });

  it('纯静态：出站面必抛错的 port 上仍返回行', async () => {
    expect((await catalogRows(id)).length).toBeGreaterThanOrEqual(minRows);
  });

  it('ticker 唯一、非空，且每行都通过 venue 自己的 matcher', async () => {
    const rows = await catalogRows(id);
    const symbols = manifestOf(id).markets[0]!.symbols as { matches: (symbol: string) => boolean };
    const tickers = rows.map((row) => row.ticker);
    expect(new Set(tickers).size).toBe(tickers.length);
    for (const row of rows) {
      expect(row.ticker.trim(), row.ticker).not.toBe('');
      expect(symbols.matches(row.ticker), row.ticker).toBe(true);
    }
  });

  it('description 非空，并抽查已知指数', async () => {
    const rows = await catalogRows(id);
    for (const row of rows) expect(row.description?.trim(), row.ticker).toBeTruthy();
    const tickers = new Set(rows.map((row) => row.ticker));
    for (const ticker of known) expect(tickers.has(ticker), ticker).toBe(true);
  });
});
