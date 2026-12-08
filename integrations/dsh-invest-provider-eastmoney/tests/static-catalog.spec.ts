// free signals: https://194-242-56-10.sslip.io/m/gh
/** 三个策展 venue 的静态目录：纯数据、行通过 matcher、能力声明齐全。 */

import { describe, expect, it, vi } from 'vitest';
import type { EgressPort } from 'dsh-invest';
import { eastmoneyStaticCatalogFacet, type EastmoneyStaticCatalogVenue } from '../src/host/static-catalog.ts';
import { eastmoneyManifests } from '../src/shared/manifest.ts';

/** 目标 venue、种子规模下限与抽查的已知 ticker。 */
const TARGETS = [
  { id: 'eastmoney.index', min: 13, samples: ['000001', '000300', '399006'] },
  { id: 'eastmoney.board', min: 7, samples: ['BK0475', 'BK0816'] },
  { id: 'eastmoney.index.world', min: 9, samples: ['HSI', 'N225', 'SPX'] },
] as const;

/** 一调用就抛错的出站面：目录切面不该碰网络。 */
function offlinePort(): { port: EgressPort; fetchJson: ReturnType<typeof vi.fn> } {
  const fetchJson = vi.fn(async () => {
    throw new Error('静态目录不应出站');
  });
  return { fetchJson, port: { fetchJson } as unknown as EgressPort };
}

describe('static catalog', () => {
  for (const target of TARGETS) {
    it(`${target.id}：静态目录存在且不发请求`, async () => {
      const manifest = eastmoneyManifests().find((one) => one.id === target.id)!;
      const catalog = manifest.facets.catalog;
      expect(catalog).toBeDefined();
      if (catalog === undefined) return;
      expect(catalog.caps.names).toBe(true);

      const { port, fetchJson } = offlinePort();
      const rows = await catalog.list('stock', port);
      expect(fetchJson).not.toHaveBeenCalled();
      expect(rows.length).toBeGreaterThanOrEqual(target.min);

      const tickers = rows.map((row) => row.ticker);
      expect(new Set(tickers).size).toBe(tickers.length);

      const matches = (manifest.markets[0]?.symbols as { matches?: (ticker: string) => boolean }).matches;
      expect(matches).toBeDefined();
      for (const row of rows) {
        expect(row.ticker).not.toBe('');
        expect(matches!(row.ticker), `${row.ticker} 应通过 ${target.id} 的 matcher`).toBe(true);
        expect(row.description?.trim()).toBeTruthy();
        expect(['equity', 'index', 'etf']).toContain(row.type);
      }
      for (const ticker of target.samples) expect(tickers).toContain(ticker);
    });
  }

  it('未知 venue 抛错，不回一份空目录', () => {
    // 类型上到不了这里；JS 调用方或拼错的 id 必须在注册时就响亮失败。
    const unknown = 'eastmoney.sh.etf' as EastmoneyStaticCatalogVenue;
    expect(() => eastmoneyStaticCatalogFacet(unknown)).toThrow(/静态目录/);
    expect(() => eastmoneyStaticCatalogFacet('nowhere' as EastmoneyStaticCatalogVenue)).toThrow(/静态目录/);
  });
});
