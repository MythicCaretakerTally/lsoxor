// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, test, vi, type Mock } from 'vitest';
import { detailReports } from '../../../src/host/detail/reports.ts';
import type { InvestDetailsCatalog } from '../../../src/shared/detail.ts';
import type { SceneReport } from '../../../src/shared/invest/scene.ts';
import type { ScenePlane, SceneSourceInput } from '../../../src/host/invest/scenes/arbiter.ts';

const catalog: Pick<InvestDetailsCatalog, 'list'> = {
  list: () => [
    { id: 'a:news', label: { zh: 'a', en: 'a' }, sections: ['news'], priority: 20, planes: ['stock:cn'] },
    {
      id: 'b:news',
      label: { zh: 'b', en: 'b' },
      sections: ['news', 'announcements'],
      priority: 10,
      planes: ['stock:cn', 'stock:us'],
    },
    { id: 'c:profile', label: { zh: 'c', en: 'c' }, sections: ['profile'], priority: 1 },
    // 没声明平面的旧 provider 仍要出现，落在未分平面的 `detail:<section>`。
    { id: 'd:news', label: { zh: 'd', en: 'd' }, sections: ['news'], priority: 30 },
  ],
};

/** 把 reporter 的入参折成 report，便于断言 id 与候选。 */
type Reporter = (plane: ScenePlane, sources: readonly SceneSourceInput[], workspace?: string) => SceneReport;

function reportOf(): { report: Mock<Reporter>; reports: readonly SceneReport[] } {
  const report = vi.fn<Reporter>((plane, sources, _workspace) => ({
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
  return { report, reports: detailReports(catalog, { report }, '/ws/a') };
}

describe('detailReports', () => {
  test('按 section × 平面拆分；候选 id 是 <venue>:<section>', () => {
    const { report } = reportOf();
    const reports = detailReports(catalog, { report }, '/ws/a');
    expect(reports.map((one) => one.id)).toEqual([
      'detail:news:stock:cn',
      'detail:news:stock:us',
      'detail:news',
      'detail:announcements:stock:cn',
      'detail:announcements:stock:us',
    ]);
    expect(report.mock.calls[0]?.[1].map((one: SceneSourceInput) => one.source)).toEqual(['b:news', 'a:news']);
    expect(report.mock.calls[1]?.[1].map((one: SceneSourceInput) => one.source)).toEqual(['b:news']);
    // 未声明平面的旧 provider 只进 legacy 场景。
    expect(report.mock.calls[2]?.[1].map((one: SceneSourceInput) => one.source)).toEqual(['d:news']);
    expect(report.mock.calls[0]?.[2]).toBe('/ws/a');
  });

  test('legacy 场景的标题不再冒充「个股资讯」', () => {
    const { reports } = reportOf();
    expect(reports[2]?.title).toEqual({ zh: '资讯', en: 'News' });
  });

  test('profile 不进场景', () => {
    const { report } = reportOf();
    detailReports(catalog, { report });
    expect(report.mock.calls.some((call) => String(call[0].id).startsWith('detail:profile'))).toBe(false);
  });
});
