// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 数据台账：真实 series → 类型×频率矩阵、缺口明细与覆盖率；补齐缺口时的进度、
 * 错误、目标路径与复制/打开。
 * @module tests/client/simulator-data-page
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { SimulatorDataPage } from '../../src/client/components/simulator-data-page.tsx';
import type {
  CreateIntentResult,
  DownloadsApi,
  InstallationView,
  IntentList,
  IntentProgressView,
  MarketCoverageView,
  MarketView,
  SeriesView,
} from '../../src/client/downloads-api.ts';
import type { ExecutorInfo } from '../../src/client/trading-api.ts';
import type { Translate } from '../../src/client/i18n.ts';
import { interpolate } from '../../src/client/i18n.ts';
import { DICT_ZH } from '../../src/client/i18nZh.ts';
import { DICT_EN } from '../../src/client/i18nEn.ts';
import { flush, mount } from './helpers/kit.ts';

const t: Translate = (key, params) => interpolate(DICT_ZH[key as keyof typeof DICT_ZH] ?? key, params);

const ROW: InstallationView = {
  id: 'binance:usdm', venue: 'binance', marketType: 'usdm', state: 'incomplete', coveragePct: 50,
  symbolsTotal: 2, symbolsDone: 1, seriesTotal: 4, seriesDone: 2, bytes: 1024,
  intentCount: 1, paperExecutorId: 'paper:binance:linear-usdt', updatedAt: 1,
};

const MARKET: MarketView = {
  venue: 'binance', marketType: 'usdm', label: 'Binance · USDM', symbols: 2,
  symbolsIndexed: true, kinds: ['trade'], timeframes: ['1d'], enabled: true,
  calendar: { timezone: 'UTC', sessions: [{ open: '00:00', close: '24:00' }], holidays: [] },
  health: {
    state: 'idle', backoffUntil: null, lastError: null, lastClosedBar: null, lagMs: null,
    pendingJobs: 0, rate: { barsPerMinute: null, requestsPerMinute: null, weightPerMinute: 60 },
  },
};

const EXECUTORS: readonly ExecutorInfo[] = [
  { id: 'paper:binance:linear-usdt', modes: ['paper'], venue: 'binance', marketType: 'usdm' },
];

function series(overrides: Partial<SeriesView>): SeriesView {
  return {
    seriesId: 's', venue: 'binance', marketType: 'usdm', symbol: 'BTCUSDT', kind: 'trade', tf: '1h',
    parts: 1, tailRows: 1, bytes: 100, wantedBy: [],
    segments: [{ from: 0, to: 1, status: 'covered' }],
    ...overrides,
  };
}

const SERIES: readonly SeriesView[] = [
  series({ seriesId: 'a', kind: 'trade', tf: '1h', symbol: 'BTCUSDT' }),
  series({ seriesId: 'b', kind: 'trade', tf: '1h', symbol: 'ETHUSDT', segments: [{ from: 0, to: 1, status: 'missing' }] }),
  series({ seriesId: 'c', kind: 'trade', tf: '1d', symbol: 'BTCUSDT' }),
  series({ seriesId: 'd', kind: 'trade', tf: '1d', symbol: 'ETHUSDT', segments: [{ from: 0, to: 1, status: 'missing' }] }),
  series({ seriesId: 'e', kind: 'markPrice', tf: '1h', symbol: 'BTCUSDT' }),
];

const COVERAGE: MarketCoverageView = {
  venue: 'binance', marketType: 'usdm', symbols: 2,
  kinds: ['trade', 'markPrice'], timeframes: ['1h', '1d'],
  overall: { done: 3, total: 8, pct: 38 },
  cells: [
    { kind: 'trade', tf: '1h', done: 1, total: 2, bytes: 100 },
    { kind: 'trade', tf: '1d', done: 1, total: 2, bytes: 100 },
    { kind: 'markPrice', tf: '1h', done: 1, total: 2, bytes: 100 },
    { kind: 'markPrice', tf: '1d', done: 0, total: 2, bytes: 0 },
  ],
  gaps: [
    { kind: 'trade', tf: '1d', symbols: 1, segments: 0, bytes: 100 },
    { kind: 'markPrice', tf: '1d', symbols: 2, segments: 0, bytes: 0 },
  ],
};

function intent(overrides: Partial<IntentProgressView> & Pick<IntentProgressView, 'state'>): IntentProgressView {
  return {
    id: 'in_new',
    seriesTotal: 4,
    seriesDone: 0,
    coveragePct: 0,
    attemptsPerMinute: 0,
    ...overrides,
  };
}

interface FakeOptions {
  readonly markets?: readonly MarketView[];
  readonly getIntentProgress?: () => Promise<IntentProgressView>;
  readonly getMarketCoverage?: () => Promise<MarketCoverageView>;
  readonly getLakeRoot?: () => Promise<string>;
  readonly createStatic?: () => Promise<CreateIntentResult>;
  readonly listIntents?: () => Promise<IntentList>;
}

function fakeApi(options: FakeOptions = {}): { api: DownloadsApi; indexed: ReturnType<typeof vi.fn> } {
  const indexed = vi.fn(async () => COVERAGE);
  const api = {
    listInstallations: async () => ({ readOnly: false, revision: 1, installations: [ROW] }),
    listSeries: async () => ({ readOnly: false, revision: 1, series: SERIES, nextCursor: null }),
    listMarkets: async () => ({ readOnly: false, revision: 1, markets: options.markets ?? [] }),
    listSymbols: async () => ({ readOnly: false, revision: 1, symbols: [], total: 0, nextCursor: null }),
    getLakeRoot: options.getLakeRoot ?? (async () => '/tmp/lake'),
    getIntentProgress: options.getIntentProgress ?? (async () => intent({ state: 'done', seriesDone: 4, seriesTotal: 4, coveragePct: 100 })),
    createStatic: options.createStatic ?? (async () => ({ readOnly: false, revision: 1, intentId: 'in_new' })),
    createLatest: async () => ({ readOnly: false, revision: 1, intentId: 'in_new' }),
    subscribe: async () => ({ readOnly: false, revision: 1, intentId: 'in_new' }),
    indexMarketCoverage: indexed,
    getMarketCoverage: options.getMarketCoverage ?? (async () => COVERAGE),
    listIntents: options.listIntents ?? (async () => ({ readOnly: false, revision: 1, intents: [] })),
    listSuppressions: async () => [],
    pauseIntent: async () => ({ readOnly: false, revision: 1, intent: intent({ state: 'paused' }) }),
    resumeIntent: async () => ({ readOnly: false, revision: 1, intent: intent({ state: 'queued' }) }),
    retryIntent: async () => ({ readOnly: false, revision: 1, intent: intent({ state: 'queued' }) }),
    deleteIntent: async () => ({ readOnly: false, revision: 1, removed: true }),
    extendIntent: async () => ({ readOnly: false, revision: 1, intent: intent({ state: 'queued' }) }),
    getCoverage: async () => ({ readOnly: false, revision: 1, segments: [] }),
    getStorage: async () => ({ readOnly: false, revision: 1, storage: { bytes: { parts: 0, tail: 0, cache: 0, meta: 0, total: 0 }, markets: [], compaction: { candidates: [], count: 0, tailBytes: 0 }, cache: { bytes: 0, series: 0 }, series: { total: 0, indexed: 0, unindexed: 0, unknown: 0 }, freeBytes: null } }),
    getChecks: async () => ({ readOnly: false, revision: 1, checks: [] }),
    upsertCheck: async () => ({ readOnly: false, revision: 1, check: {} }),
    getCalendar: async () => ({ readOnly: false, revision: 1, calendar: MARKET.calendar }),
    putCalendar: async () => undefined,
  } as unknown as DownloadsApi;
  return { api, indexed };
}

async function mountPage(api: DownloadsApi, extra: { revealPath?: (path: string) => Promise<boolean> } = {}) {
  const view = mount(
    <SimulatorDataPage
      t={t}
      api={api}
      row={ROW}
      executors={EXECUTORS}
      onBack={vi.fn()}
      pollMs={5}
      {...extra}
    />,
  );
  await flush(async () => { await Promise.resolve(); await Promise.resolve(); });
  return view;
}

/** 点开「补齐缺口」并提交默认表单。 */
async function submitDownload(view: ReturnType<typeof mount>): Promise<void> {
  await flush(() => { (view.query('[data-action="install"]') as HTMLButtonElement).click(); });
  const submit = document.querySelector('[data-testid="downloads-new-submit"]') as HTMLButtonElement | null;
  expect(submit).not.toBeNull();
  await flush(() => { submit!.click(); });
}

afterEach(() => {
  vi.restoreAllMocks();
  Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
});

describe('SimulatorDataPage', () => {
  it('renders the real kind×tf matrix and gap ledger', async () => {
    const { api } = fakeApi();
    const view = await mountPage(api);
    const text = view.container.textContent ?? '';
    expect(text).toContain('覆盖矩阵');
    expect(text).toContain('缺口明细');
    expect(text).toContain('成交');
    expect(text).toContain('标记价格');
    expect(text).toContain('1h');
    expect(text).toContain('缺口标的');
    expect(text).toContain('补齐缺口');
    // 5 series, 3 complete -> 60%
    expect(text).toContain('38%');
    // trade 1h: 1/2 done
    expect(view.container.querySelectorAll('[data-gap="trade:1d"]')).toHaveLength(1);
    // 英文界面不再残留中文单位（这里用中文字典，单位必须是字典里的 {count} 处）
    expect(text).toContain('2 处');
    view.unmount();
  });

  it('英文界面不残留中文（还差/处/格/段）', async () => {
    const en: Translate = (key, params) => interpolate(DICT_EN[key as keyof typeof DICT_EN] ?? key, params);
    const { api } = fakeApi();
    const view = mount(<SimulatorDataPage t={en} api={api} row={ROW} onBack={vi.fn()} pollMs={5} />);
    await flush(async () => { await Promise.resolve(); await Promise.resolve(); });
    const text = view.container.textContent ?? '';
    expect(text).toContain('pp to go');
    expect(text).toContain('2 gaps');
    expect(text).not.toMatch(/[\u4e00-\u9fff]/);
    view.unmount();
  });

  it('回到页面时从 sessionStorage 恢复进度卡片（不读整张 Intent 表）', async () => {
    sessionStorage.setItem('dsh-invest:download:binance:usdm', JSON.stringify({
      intentId: 'in_live',
      request: {
        action: 'static',
        venue: 'binance',
        marketType: 'usdm',
        selector: { kind: 'all' },
        kinds: ['trade'],
        tfs: ['1h'],
        from: 1_000,
        to: 2_000,
      },
    }));
    const { api } = fakeApi({
      getIntentProgress: async () => intent({ id: 'in_live', state: 'running', seriesDone: 1, seriesTotal: 4, coveragePct: 25, attemptsPerMinute: 3 }),
    });
    const view = mount(<SimulatorDataPage t={t} api={api} row={ROW} onBack={vi.fn()} pollMs={5} />);
    await flush(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
    const card = view.query('[data-testid="download-progress"]');
    expect(card).not.toBeNull();
    expect(card?.getAttribute('data-state')).toBe('running');
    // 「下载了什么」来自这次提交的快照，不依赖整表投影。
    expect(view.query('[data-testid="download-progress-request"]')?.textContent).toContain('全部标的');
    view.unmount();
    sessionStorage.clear();
  });

  it('覆盖率读取失败时给出可重试的失败说明', async () => {
    let attempts = 0;
    const { api } = fakeApi({
      getMarketCoverage: async () => {
        attempts += 1;
        if (attempts === 1) throw new Error('lake busy');
        return COVERAGE;
      },
    });
    const view = await mountPage(api);
    expect(view.text()).toContain('lake busy');
    const retry = view.query('[data-action="retry-coverage"]') as HTMLButtonElement | null;
    expect(retry).not.toBeNull();
    await flush(() => { retry!.click(); });
    await flush(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(attempts).toBe(2);
    expect(view.text()).toContain('38%');
    view.unmount();
  });

  it('提交后立即关弹窗并只轮询这一条 Intent，终态后补索引', async () => {
    let finished = false;
    const { api, indexed } = fakeApi({
      markets: [MARKET],
      getIntentProgress: async () => (finished
        ? intent({ state: 'done', seriesDone: 4, seriesTotal: 4, coveragePct: 100, finishedAt: 2_000 })
        : intent({ state: 'running', seriesDone: 1, seriesTotal: 4, coveragePct: 25, attemptsPerMinute: 6 })),
    });
    const view = await mountPage(api);
    await submitDownload(view);

    // 弹窗已经关掉；进度条先画出来，不阻塞页面。
    expect(document.querySelector('[data-testid="downloads-new-dialog"]')).toBeNull();
    const progress = view.query('[data-testid="download-progress"]');
    expect(progress).not.toBeNull();
    expect(progress?.getAttribute('data-state')).toBe('running');
    // 「下载了什么」来自提交入参，而不是从 Intent 反推。
    expect(view.query('[data-testid="download-progress-request"]')?.textContent).toContain('全部标的');

    // 等第一拍轮询：25% + 序列数与速率。
    await flush(async () => { await new Promise((resolve) => setTimeout(resolve, 25)); });
    expect(view.query('[data-testid="download-progress-bar"]')?.getAttribute('aria-valuenow')).toBe('25');
    expect(view.query('[data-testid="download-progress-facts"]')?.textContent).toContain('1 / 4 条序列');
    expect(view.query('[data-testid="download-progress-facts"]')?.textContent).toContain('约 6 次/分');

    // 终态：补索引并刷新安装行，然后停在「下载完成」。
    finished = true;
    await flush(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
    expect(indexed).toHaveBeenCalledWith('binance', 'usdm');
    expect(view.query('[data-testid="download-progress"]')?.getAttribute('data-state')).toBe('done');
    expect(view.text()).toContain('下载完成');
    view.unmount();
  });

  it('blocked 的 Intent 说清原因，不假装还在下载', async () => {
    const { api } = fakeApi({
      markets: [MARKET],
      getIntentProgress: async () => intent({ state: 'blocked', reason: 'unsupported' }),
    });
    const view = await mountPage(api);
    await submitDownload(view);
    await flush(async () => { await new Promise((resolve) => setTimeout(resolve, 25)); });
    expect(view.query('[data-testid="download-progress"]')?.getAttribute('data-state')).toBe('blocked');
    expect(view.query('[data-testid="download-progress-error"]')?.textContent).toContain('该市场不支持所选的数据类型或周期');
    view.unmount();
  });

  it('建任务失败时把错误留在页面上，而不是静默恢复', async () => {
    const { api } = fakeApi({
      markets: [MARKET],
      createStatic: async () => { throw new Error('HTTP 500'); },
    });
    const view = await mountPage(api);
    await submitDownload(view);
    await flush(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(view.query('[data-testid="download-progress"]')?.getAttribute('data-state')).toBe('failed');
    expect(view.query('[data-testid="download-progress-error"]')?.textContent).toContain('HTTP 500');
    view.unmount();
  });

  it('显示下载目标路径，可复制；宿主有能力时可直接打开', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const revealPath = vi.fn(async () => true);
    const { api } = fakeApi();
    const view = await mountPage(api, { revealPath });

    expect(view.query('[data-testid="data-path"]')?.textContent).toContain('/tmp/lake/binance/usdm');
    await flush(() => { (view.query('[data-action="copy-path"]') as HTMLButtonElement).click(); });
    await flush(async () => { await Promise.resolve(); });
    expect(writeText).toHaveBeenCalledWith('/tmp/lake/binance/usdm');
    expect(view.query('[data-action="copy-path"]')?.textContent).toContain('已复制');

    await flush(() => { (view.query('[data-action="open-path"]') as HTMLButtonElement).click(); });
    await flush(async () => { await Promise.resolve(); });
    expect(revealPath).toHaveBeenCalledWith('/tmp/lake/binance/usdm');
    view.unmount();
  });
});
