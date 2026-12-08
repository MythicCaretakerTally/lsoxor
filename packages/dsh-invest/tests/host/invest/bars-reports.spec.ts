// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, test, vi } from 'vitest';
import { barsReports } from '../../../src/host/invest/bars-reports.ts';
import type { InvestDirectory } from '../../../src/host/invest/directory.ts';
import type { Venue } from '../../../src/host/feed/index.ts';
import type { SceneReport } from '../../../src/shared/invest/scene.ts';
import type { ScenePlane, SceneSourceInput } from '../../../src/host/invest/scenes/arbiter.ts';

function venue(
  id: string,
  history: boolean,
  markets: readonly string[] = ['stock'],
  extra: { readonly planes?: Readonly<Record<string, string>>; readonly synthetic?: true } = {},
): Venue {
  return {
    id,
    provider: id,
    timeframes: history ? ['D'] : [],
    maxLimit: 100,
    notCoveredStatus: [],
    ...(history ? { caps: { history: { markets, timeframes: ['1d'], pageSize: 100, adjust: ['none'], ...extra } } } : {}),
  } as unknown as Venue;
}

describe('barsReports', () => {
  test('候选是提供 history 的 venue；没有上下文的 next 由仲裁器给', () => {
    const directory = {
      venues: () => [venue('a', true), venue('b', false), venue('c', true)],
    } as unknown as Pick<InvestDirectory, 'venues'>;
    const report = vi.fn((plane: ScenePlane, sources: readonly SceneSourceInput[], workspace?: string): SceneReport => ({
      id: plane.id,
      version: plane.version,
      title: plane.title!,
      next: sources[0]?.source ?? null,
      reason: null,
      candidates: sources.map((source) => ({
        source: source.source, weight: 0, n: 0, okRate: null, p50Ms: null,
        excluded: false, blocked: false, lastError: null, lastSampleAt: null,
      })),
    }));
    const reports = barsReports(directory, { report }, '/ws/a');
    expect(reports).toHaveLength(1);
    expect(reports[0]?.id).toBe('bars:history:stock');
    expect(report.mock.calls[0]?.[1].map((one) => one.source)).toEqual(['a', 'c']);
    expect(report.mock.calls[0]?.[2]).toBe('/ws/a');
  });

  test('按市场拆报告；没有声明市场的 venue 归到缺省场景', () => {
    const directory = {
      venues: () => [
        venue('a', true, ['stock']),
        venue('b', true, ['crypto']),
        venue('c', true, []),
      ],
    } as unknown as Pick<InvestDirectory, 'venues'>;
    const report = vi.fn((plane: ScenePlane, sources: readonly SceneSourceInput[]): SceneReport => ({
      id: plane.id, version: plane.version, title: plane.title!, next: null, reason: null,
      candidates: sources.map((source) => ({
        source: source.source, weight: 0, n: 0, okRate: null, p50Ms: null,
        excluded: false, blocked: false, lastError: null, lastSampleAt: null,
      })),
    }));
    const reports = barsReports(directory, { report });
    expect(reports.map((one) => one.id)).toEqual([
      'bars:history:crypto', 'bars:history:stock', 'bars:history',
    ]);
    expect(report.mock.calls.map((call) => call[1].map((one) => one.source))).toEqual([
      ['b'], ['a'], ['c'],
    ]);
  });

  test('按 provider 声明的 planes 分组，synthetic 的源不进平面', () => {
    const directory = {
      venues: () => [
        venue('eastmoney.sh.stock', true, ['stock'], { planes: { stock: 'stock:cn' } }),
        venue('tencent.sh', true, ['stock'], { planes: { stock: 'stock:cn' } }),
        venue('fmp', true, ['stock'], { planes: { stock: 'stock:us' } }),
        venue('tushare.sh.stock', true, ['stock']),
        venue('binance-testnet', true, ['spot'], { synthetic: true }),
      ],
    } as unknown as Pick<InvestDirectory, 'venues'>;
    const report = vi.fn((plane: ScenePlane, sources: readonly SceneSourceInput[]): SceneReport => ({
      id: plane.id, version: plane.version, title: plane.title!, next: null, reason: null,
      candidates: sources.map((source) => ({
        source: source.source, weight: 0, n: 0, okRate: null, p50Ms: null,
        excluded: false, blocked: false, lastError: null, lastSampleAt: null,
      })),
    }));
    const reports = barsReports(directory, { report });
    expect(reports.map((one) => one.id)).toEqual([
      'bars:history:stock', 'bars:history:stock:cn', 'bars:history:stock:us',
    ]);
    expect(report.mock.calls.map((call) => call[1].map((one) => one.source))).toEqual([
      ['tushare.sh.stock'],
      ['eastmoney.sh.stock', 'tencent.sh'],
      ['fmp'],
    ]);
  });
});
