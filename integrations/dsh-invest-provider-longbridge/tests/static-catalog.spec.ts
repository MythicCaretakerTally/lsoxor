/**
 * 长桥静态目录：港股 / 美股 / 新加坡蓝筹种子，纯静态不读上游。
 * @module tests/static-catalog
 */

import { describe, expect, it } from 'vitest';
import type { EgressPort } from 'dsh-invest';
import { longbridgeManifests } from '../src/shared/manifest.ts';
import { normalizeLongbridgeSymbol } from '../src/host/symbol.ts';

/** 目录不该读上游：出站面被调用就说明实现偷偷发了请求。 */
const NO_EGRESS: EgressPort = {
  fetchJson: async () => { throw new Error('longbridge catalog must not fetch'); },
};

async function catalogRows() {
  const manifest = longbridgeManifests()[0]!;
  const facet = manifest.facets.catalog;
  if (facet === undefined) throw new Error('longbridge manifest 没有 catalog 切面');
  return { manifest, facet, rows: await facet.list('stock', NO_EGRESS) };
}

describe('longbridge 静态目录', () => {
  it('manifest 带 catalog，且在必抛的 port 上仍返回行', async () => {
    const { facet, rows } = await catalogRows();
    expect(facet.caps.names).toBe(true);
    expect(rows.length).toBeGreaterThanOrEqual(120);
  });

  it('每行都通过 manifest 的 matcher（normalizeLongbridgeSymbol 不抛）', async () => {
    const { manifest, rows } = await catalogRows();
    const symbols = manifest.markets[0]!.symbols;
    if (!('matches' in symbols)) throw new Error('longbridge 的标的语法应为 matches 谓词');
    const matches = symbols.matches;
    for (const row of rows) {
      expect(() => normalizeLongbridgeSymbol(row.ticker)).not.toThrow();
      expect(matches(row.ticker)).toBe(true);
    }
  });

  it('ticker 唯一、description 非空，三个后缀都覆盖', async () => {
    const { rows } = await catalogRows();
    const tickers = rows.map((row) => row.ticker);
    expect(new Set(tickers).size).toBe(tickers.length);
    expect(rows.every((row) => (row.description ?? '').trim() !== '')).toBe(true);
    for (const suffix of ['.HK', '.US', '.SG']) {
      expect(rows.some((row) => row.ticker.endsWith(suffix))).toBe(true);
    }
  });

  it('抽查已知标的：长桥写法去前导零、美股带 .US', async () => {
    const { rows } = await catalogRows();
    const tickers = new Set(rows.map((row) => row.ticker));
    for (const ticker of ['700.HK', '9988.HK', '5.HK', '939.HK', 'AAPL.US', 'BRK.B.US', 'D05.SG']) {
      expect(tickers.has(ticker)).toBe(true);
    }
    expect(tickers.has('00700.HK')).toBe(false);
  });
});
