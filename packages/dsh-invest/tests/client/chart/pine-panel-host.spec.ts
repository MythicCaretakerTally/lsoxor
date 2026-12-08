// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 面板宿主的旧草稿迁移。
 */
import { describe, expect, it } from 'vitest';
import { createPinePanelHost } from '../../../src/client/chart/pine-panel/host.ts';
import type { ChartDocument } from '../../../src/shared/document.ts';

function hostWith(pine: unknown) {
  const document = {
    version: 1,
    slug: 'main',
    instrument: { symbol: 'BTCUSDT', venue: 'BINANCE' },
    timeframe: '60',
    studies: [],
    drawings: [],
    reports: [],
    extensions: { dshInvest: { pine } },
  } as unknown as ChartDocument;
  return createPinePanelHost({
    slug: 'main',
    readDocument: async () => document,
    updatePanel: async () => {},
    engine: () => undefined,
    chart: () => undefined,
    flushStudies: async () => {},
    backtest: () => { throw new Error('not used'); },
  });
}

describe('Pine 面板宿主', () => {
  it('旧 draft 变成一条可继续编辑的标签', async () => {
    const snapshot = await hostWith({ draft: '//@version=6\nindicator("Old")\nplot(close)' }).snapshot();
    expect(snapshot.panel.tabs).toHaveLength(1);
    expect(snapshot.panel.tabs[0]).toMatchObject({ id: 'legacy_draft', source: expect.stringContaining('Old') });
    expect(snapshot.panel.activeId).toBe('legacy_draft');
  });

  it('读取并夹住面板高度', async () => {
    const snapshot = await hostWith({ tabs: [{ id: 't1', source: 'plot(close)', inputs: {}, updatedAt: 1 }], panelHeight: 460 }).snapshot();
    expect(snapshot.panel.panelHeight).toBe(460);
    const clamped = await hostWith({ tabs: [{ id: 't1', source: 'plot(close)', inputs: {}, updatedAt: 1 }], panelHeight: 2000 }).snapshot();
    expect(clamped.panel.panelHeight).toBe(900);
  });

  it('有新 tabs 时不覆盖新状态', async () => {
    const snapshot = await hostWith({
      draft: 'old',
      tabs: [{ id: 't1', source: 'new', inputs: {}, updatedAt: 1 }],
      activeId: 't1',
    }).snapshot();
    expect(snapshot.panel.tabs).toHaveLength(1);
    expect(snapshot.panel.tabs[0]?.source).toBe('new');
    expect(snapshot.panel.activeId).toBe('t1');
  });
});
