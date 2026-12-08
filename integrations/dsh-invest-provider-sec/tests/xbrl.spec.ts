// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { beforeEach, describe, expect, it } from 'vitest';
import type { DatasetProvider, DatasetReadContext, EgressPort } from 'dsh-invest';
import {
  DatasetError,
  conceptUrl,
  paramsOf,
  parseConcept,
  secDatasets,
} from '../src/host/xbrl.ts';
import { clearTickerCache } from '../src/host/tickers.ts';
import { XBRL_CACHE_TTL_MS, XBRL_DATASET, XBRL_MIN_INTERVAL_MS, type XbrlPayload } from '../src/shared/xbrl.ts';

/*
 * fixture 是真实响应片段（2026-11-28 取 AAPL / NetIncomeLoss）：taxonomy / tag /
 * label / units / accn / fy / fp / form 都是上游原文。
 */

const TICKERS = {
  '0': { cik_str: 320193, ticker: 'AAPL', title: 'Apple Inc.' },
  '8': { cik_str: 1067983, ticker: 'BRK-B', title: 'BERKSHIRE HATHAWAY INC' },
};

/** 十二个点，其中 2025-12-27 出现两次（后续申报覆盖早期口径）。 */
const USD = [
  { start: '2023-10-01', end: '2023-12-30', val: 33916000000, accn: '0000320193-24-000006', fy: 2024, fp: 'Q1', form: '10-Q', filed: '2024-02-02' },
  { start: '2023-12-31', end: '2024-03-30', val: 23636000000, accn: '0000320193-24-000010', fy: 2024, fp: 'Q2', form: '10-Q', filed: '2024-05-03' },
  { start: '2024-03-31', end: '2024-06-29', val: 21448000000, accn: '0000320193-24-000014', fy: 2024, fp: 'Q3', form: '10-Q', filed: '2024-08-02' },
  { start: '2023-10-01', end: '2024-09-28', val: 93736000000, accn: '0000320193-24-000123', fy: 2024, fp: 'FY', form: '10-K', filed: '2024-11-01' },
  { start: '2024-09-29', end: '2024-12-28', val: 36330000000, accn: '0000320193-25-000004', fy: 2025, fp: 'Q1', form: '10-Q', filed: '2025-01-31' },
  { start: '2024-12-29', end: '2025-03-29', val: 24780000000, accn: '0000320193-25-000008', fy: 2025, fp: 'Q2', form: '10-Q', filed: '2025-05-02' },
  { start: '2025-03-30', end: '2025-06-28', val: 23434000000, accn: '0000320193-25-000012', fy: 2025, fp: 'Q3', form: '10-Q', filed: '2025-08-01' },
  { start: '2024-09-29', end: '2025-09-27', val: 112010000000, accn: '0000320193-25-000123', fy: 2025, fp: 'FY', form: '10-K', filed: '2025-10-31' },
  // 同 end 的早期口径 —— 必须被后面那条覆盖。
  { start: '2025-09-28', end: '2025-12-27', val: 42000000000, accn: '0000320193-26-000002', fy: 2026, fp: 'Q1', form: '10-Q', filed: '2026-01-30' },
  { start: '2025-09-28', end: '2025-12-27', val: 42123000000, accn: '0000320193-26-000004', fy: 2026, fp: 'Q1', form: '10-Q/A', filed: '2026-02-06' },
  { start: '2025-12-28', end: '2026-03-28', val: 24780000000, accn: '0000320193-26-000008', fy: 2026, fp: 'Q2', form: '10-Q', filed: '2026-05-01' },
  { start: '2026-03-29', end: '2026-06-27', val: 29600000000, accn: '0000320193-26-000020', fy: 2026, fp: 'Q3', form: '10-Q', filed: '2026-07-31' },
  { start: '2025-09-28', end: '2026-09-26', val: 132175000000, accn: '0000320193-26-000026', fy: 2026, fp: 'FY', form: '10-K', filed: '2026-11-03', frame: 'CY2026' },
];

const SHARES = [
  { start: '2026-06-28', end: '2026-09-26', val: 14763000000, accn: '0000320193-26-000026', fy: 2026, fp: 'FY', form: '10-K', filed: '2026-11-03' },
];

/** companyconcept 响应。 */
function conceptBody(units: Record<string, unknown> = { USD, shares: SHARES }) {
  return {
    cik: 320193,
    taxonomy: 'us-gaap',
    tag: 'NetIncomeLoss',
    label: 'Net Income (Loss) Attributable to Parent',
    description: 'The portion of profit or loss for the period…',
    entityName: 'Apple Inc.',
    units,
  };
}

interface StubOptions {
  readonly tickersBody?: unknown;
  readonly tickersStatus?: number;
  readonly conceptBody?: unknown;
  readonly conceptStatus?: number;
}

/** 出站替身：映射表与 concept 分开应答，并记下每次调用。 */
function stub(options: StubOptions = {}) {
  const calls: Array<{ url: string; headers?: Readonly<Record<string, string>> }> = [];
  const fetchJson: EgressPort['fetchJson'] = async (url, init) => {
    calls.push({ url, ...(init?.headers === undefined ? {} : { headers: init.headers }) });
    if (url.includes('company_tickers.json')) {
      return { status: options.tickersStatus ?? 200, body: options.tickersBody ?? TICKERS };
    }
    return {
      status: options.conceptStatus ?? 200,
      body: options.conceptBody === undefined ? conceptBody() : options.conceptBody,
    };
  };
  return { calls, fetchJson };
}

function readContext(
  params: Readonly<Record<string, unknown>>,
  fetchJson: EgressPort['fetchJson'],
): DatasetReadContext {
  return {
    params,
    port: { fetchJson },
    signal: new AbortController().signal,
  };
}

function xbrl(options: StubOptions = {}): { provider: DatasetProvider; calls: Array<{ url: string }>; fetchJson: EgressPort['fetchJson'] } {
  const { calls, fetchJson } = stub(options);
  const provider = secDatasets({ fetch: fetchJson })[0]!;
  return { provider, calls, fetchJson };
}

beforeEach(() => {
  clearTickerCache();
});

describe('dataset 声明', () => {
  it('id / 双语标题 / 1 小时轮询与缓存', () => {
    const [provider] = secDatasets();
    expect(provider!.id).toBe('sec:xbrl');
    expect(provider!.id).toBe(XBRL_DATASET);
    expect(provider!.title).toEqual({ zh: 'SEC XBRL 财务指标', en: 'SEC XBRL concept' });
    expect(provider!.minIntervalMs).toBe(XBRL_MIN_INTERVAL_MS);
    expect(provider!.cacheTtlMs).toBe(XBRL_CACHE_TTL_MS);
    expect(provider!.minIntervalMs).toBe(3_600_000);
    expect(provider!.params?.['symbol']).toBeTruthy();
    expect(provider!.params?.['concept']).toBeTruthy();
  });
});

describe('参数校验', () => {
  it('symbol / concept 必填；taxonomy 缺省 us-gaap；limit 缺省 40', () => {
    expect(paramsOf({ symbol: 'aapl', concept: 'NetIncomeLoss' })).toEqual({
      symbol: 'AAPL',
      concept: 'NetIncomeLoss',
      taxonomy: 'us-gaap',
      limit: 40,
    });
  });

  it.each([
    [{}, 'symbol'],
    [{ symbol: 'AAPL' }, 'concept'],
    [{ symbol: 'AAPL', concept: 'NetIncomeLoss', limit: 0 }, 'limit'],
    [{ symbol: 'AAPL', concept: 'NetIncomeLoss', limit: 2001 }, 'limit'],
    [{ symbol: 'AAPL', concept: 'NetIncomeLoss', limit: '40' }, 'limit'],
    [{ symbol: 'AA PL', concept: 'NetIncomeLoss' }, 'symbol'],
    [{ symbol: 'AAPL', concept: 'Net Income Loss' }, 'concept'],
    [{ symbol: 'AAPL', concept: 'NetIncomeLoss', taxonomy: 'US-GAAP' }, 'taxonomy'],
  ])('bad-args：%o（%s）', (params, _label) => {
    expect(() => paramsOf(params)).toThrowError(DatasetError);
    try {
      paramsOf(params);
    } catch (error) {
      expect((error as DatasetError).code).toBe('bad-args');
    }
  });

  it('limit 1–2000 的边界都接受', () => {
    expect(paramsOf({ symbol: 'AAPL', concept: 'Revenues', limit: 1 }).limit).toBe(1);
    expect(paramsOf({ symbol: 'AAPL', concept: 'Revenues', limit: 2000 }).limit).toBe(2000);
  });
});

describe('read', () => {
  it('ticker → CIK → companyconcept；解析出 tag/label/unit 与尾部点', async () => {
    const { provider, calls, fetchJson } = xbrl();
    const payload = await provider.read(readContext({ symbol: 'AAPL', concept: 'NetIncomeLoss' }, fetchJson)) as unknown as XbrlPayload;
    expect(payload).toMatchObject({
      symbol: 'AAPL',
      cik: '0000320193',
      tag: 'NetIncomeLoss',
      label: 'Net Income (Loss) Attributable to Parent',
      unit: 'USD',
    });
    // 13 个上游条目、1 个重复 end → 12 个点；升序。
    expect(payload.points).toHaveLength(12);
    const dates = payload.points.map((point) => point.date);
    expect([...dates].sort()).toEqual(dates);
    expect(payload.points.at(-1)).toEqual({ date: '2026-09-26', value: 132175000000 });
    expect(calls.map((call) => call.url)).toEqual([
      'https://www.sec.gov/files/company_tickers.json',
      'https://data.sec.gov/api/xbrl/companyconcept/CIK0000320193/us-gaap/NetIncomeLoss.json',
    ]);
  });

  it('ticker 表只请求一次：两个 symbol 两次 read 共用进程内缓存', async () => {
    const { provider, calls, fetchJson } = xbrl();
    await provider.read(readContext({ symbol: 'AAPL', concept: 'NetIncomeLoss' }, fetchJson));
    await provider.read(readContext({ symbol: 'BRK.B', concept: 'Revenues' }, fetchJson));
    expect(calls.filter((call) => call.url.includes('company_tickers.json'))).toHaveLength(1);
    expect(calls.filter((call) => call.url.includes('companyconcept'))).toHaveLength(2);
    // BRK.B 用连字符别名命中 BRK-B。
    expect(calls.at(-1)!.url).toBe(
      'https://data.sec.gov/api/xbrl/companyconcept/CIK0001067983/us-gaap/Revenues.json',
    );
  });

  it('limit 取尾部最新 N 个点', async () => {
    const { provider, fetchJson } = xbrl();
    const payload = await provider.read(readContext({ symbol: 'AAPL', concept: 'NetIncomeLoss', limit: 3 }, fetchJson)) as unknown as XbrlPayload;
    expect(payload.points.map((point) => point.date)).toEqual([
      '2026-03-28',
      '2026-06-27',
      '2026-09-26',
    ]);
  });

  it('单位选择：USD > shares > USD-per-shares > 其它第一个', () => {
    const symbol = 'AAPL';
    const cik = '0000320193';
    const withShares = parseConcept(conceptBody({ shares: SHARES, USD }), symbol, cik, 'NetIncomeLoss', 40);
    expect(withShares?.unit).toBe('USD');

    const perShare = [{ start: '2026-06-28', end: '2026-09-26', val: 7.39, form: '10-K' }];
    const withPerShare = parseConcept(
      conceptBody({ 'USD-per-shares': perShare, shares: SHARES }),
      symbol,
      cik,
      'EarningsPerShareDiluted',
      40,
    );
    expect(withPerShare?.unit).toBe('shares');

    const pure = [{ start: '2026-06-28', end: '2026-09-26', val: 0.42, form: '10-K' }];
    const withPure = parseConcept(conceptBody({ pure }), symbol, cik, 'DebtToEquity', 40);
    expect(withPure?.unit).toBe('pure');
    expect(withPure?.points).toEqual([{ date: '2026-09-26', value: 0.42 }]);
  });

  it('同 end 去重留最后（后续申报覆盖早期口径）', () => {
    const payload = parseConcept(conceptBody(), 'AAPL', '0000320193', 'NetIncomeLoss', 40);
    const point = payload?.points.find((one) => one.date === '2025-12-27');
    expect(point).toEqual({ date: '2025-12-27', value: 42123000000 });
  });

  it('404 → not-covered；429 → rate-limited；5xx → upstream-error', async () => {
    const notCovered = xbrl({ conceptStatus: 404 });
    await expect(notCovered.provider.read(readContext({ symbol: 'AAPL', concept: 'Nope' }, notCovered.fetchJson)))
      .rejects.toMatchObject({ code: 'not-covered' });

    const limited = xbrl({ conceptStatus: 429 });
    await expect(limited.provider.read(readContext({ symbol: 'AAPL', concept: 'NetIncomeLoss' }, limited.fetchJson)))
      .rejects.toMatchObject({ code: 'rate-limited' });

    const broken = xbrl({ conceptStatus: 503 });
    await expect(broken.provider.read(readContext({ symbol: 'AAPL', concept: 'NetIncomeLoss' }, broken.fetchJson)))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });

  it('坏形状 → upstream-error（缺 units / units 不是对象 / 响应不是对象）', async () => {
    for (const body of [{ units: 'nope' }, {}, null, [{ units: {} }]]) {
      const { provider, fetchJson } = xbrl({ conceptBody: body });
      await expect(provider.read(readContext({ symbol: 'AAPL', concept: 'NetIncomeLoss' }, fetchJson)))
        .rejects.toMatchObject({ code: 'upstream-error' });
    }
  });

  it('未知 ticker → not-covered，且不发 companyconcept', async () => {
    const { provider, calls, fetchJson } = xbrl();
    await expect(provider.read(readContext({ symbol: 'ZZZZ', concept: 'NetIncomeLoss' }, fetchJson)))
      .rejects.toMatchObject({ code: 'not-covered' });
    expect(calls.some((call) => call.url.includes('companyconcept'))).toBe(false);
  });

  it('ticker 表读失败 → upstream-error', async () => {
    const { provider, fetchJson } = xbrl({ tickersStatus: 500 });
    await expect(provider.read(readContext({ symbol: 'AAPL', concept: 'NetIncomeLoss' }, fetchJson)))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });

  it('从不请求 companyfacts（全量 3.86 MB，超载荷上限）', async () => {
    const ok = xbrl();
    await ok.provider.read(readContext({ symbol: 'AAPL', concept: 'NetIncomeLoss' }, ok.fetchJson));
    expect(ok.calls.filter((call) => call.url.includes('companyfacts'))).toEqual([]);
    expect(ok.calls.every((call) => !call.url.includes('companyfacts'))).toBe(true);

    const missing = xbrl({ conceptStatus: 404 });
    await expect(missing.provider.read(readContext({ symbol: 'AAPL', concept: 'Nope' }, missing.fetchJson)))
      .rejects.toMatchObject({ code: 'not-covered' });
    expect(missing.calls.some((call) => call.url.includes('companyfacts'))).toBe(false);
  });
});

describe('classifyError', () => {
  it('数据面码透传；bad-args 交回核心的 datasetErrorOf', () => {
    const [provider] = secDatasets();
    expect(provider!.classifyError!(new DatasetError('not-covered', 'x'))).toBe('not-covered');
    expect(provider!.classifyError!(new DatasetError('rate-limited', 'x'))).toBe('rate-limited');
    expect(provider!.classifyError!(new DatasetError('upstream-error', 'x'))).toBe('upstream-error');
    expect(provider!.classifyError!(new DatasetError('bad-args', 'x'))).toBeUndefined();
    expect(provider!.classifyError!(new Error('x'))).toBeUndefined();
  });
});

describe('conceptUrl', () => {
  it('拼出 CIK{cik10}/{taxonomy}/{concept}.json', () => {
    expect(conceptUrl('0000320193', 'us-gaap', 'NetIncomeLoss')).toBe(
      'https://data.sec.gov/api/xbrl/companyconcept/CIK0000320193/us-gaap/NetIncomeLoss.json',
    );
  });
});
