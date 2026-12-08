// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import type { FetchJson } from 'dsh-invest';
import type { FmpAuth } from '../src/host/auth.ts';
import { fmpManifests } from '../src/shared/manifest.ts';

/** 只会 resolve 的凭据替身；不触网。 */
const auth = { resolve: vi.fn(async () => 'test-key'), refName: () => 'TEST_KEY' } as unknown as FmpAuth;

describe('fmpManifests', () => {
  it('一份 manifest：catalog + history，没有 stream', () => {
    const [manifest] = fmpManifests({ auth, intraday: true });
    expect(manifest!.id).toBe('fmp');
    expect(manifest!.assetClass).toBe('equity');
    expect(manifest!.marketType).toBe('stock');
    expect(manifest!.markets[0]!.family).toBe('stock');
    expect(manifest!.facets.catalog).toBeDefined();
    expect(manifest!.facets.history).toBeDefined();
    expect(manifest!.facets.stream).toBeUndefined();
  });

  it('intraday 开：caps 含分钟周期与 4h', () => {
    const [manifest] = fmpManifests({ auth, intraday: true });
    expect(manifest!.facets.history!.caps.timeframes)
      .toEqual(['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w', '1M']);
  });

  it('intraday 关：caps 只有日/周/月，不含任何分钟周期', () => {
    const [manifest] = fmpManifests({ auth, intraday: false });
    const timeframes = manifest!.facets.history!.caps.timeframes;
    expect(timeframes).toEqual(['1d', '1w', '1M']);
    for (const minute of ['1m', '5m', '15m', '30m', '1h', '4h'] as const) {
      expect(timeframes).not.toContain(minute);
    }
  });

  it('lake 周期跟随 intraday 开关，并把周末显式列为休市', () => {
    const lakeOf = (intraday: boolean) => {
      const [manifest] = fmpManifests({ auth, intraday });
      const driver = manifest!.facets.lake!.create({ fetchJson: async () => ({ status: 200, body: [] }) });
      const one = Array.isArray(driver) ? driver[0]! : driver;
      return one as { readonly timeframes?: readonly string[]; readonly calendar?: { holidays?: readonly string[] } };
    };
    const daily = lakeOf(false);
    expect(daily.timeframes).toEqual(['1d']);
    expect(daily.calendar?.holidays).toContain('2026-11-14');
    expect(daily.calendar?.holidays).toContain('2026-11-15');

    const intraday = lakeOf(true);
    expect(intraday.timeframes).toEqual(['1m', '5m', '15m', '30m', '1h', '4h', '1d']);
  });

  it('adjust 只有 none，pageSize 是上游上限', () => {
    const [manifest] = fmpManifests({ auth, intraday: true });
    const caps = manifest!.facets.history!.caps;
    expect(caps.adjust).toEqual(['none']);
    expect(caps.pageSize).toBe(5000);
  });

  it('声明 requiresApiKey（宿主据此查工作区凭据）', () => {
    const [manifest] = fmpManifests({ auth, intraday: true });
    expect(manifest!.requiresApiKey).toBe(true);
  });

  it('intraday=false 时分钟周期在发请求前抛 not-covered', async () => {
    const [manifest] = fmpManifests({ auth, intraday: false });
    const http = vi.fn();
    const error = await manifest!.facets.history!.fetch({
      series: { venue: 'fmp', family: 'stock', symbol: 'AAPL', timeframe: '1m' },
      from: Date.UTC(2026, 0, 1),
      to: Date.UTC(2026, 0, 10),
      limit: 10,
    }, { fetchJson: http as unknown as FetchJson }).then(() => undefined, (reason: unknown) => reason);

    expect((error as { code?: string }).code).toBe('not-covered');
    expect(manifest!.facets.history!.classifyError!(error)).toBe('not-covered');
    expect(http).not.toHaveBeenCalled();
  });

  it('history 优先用 q.credentials 的 FMP_API_KEY，而不是 auth/环境', async () => {
    const resolve = vi.fn(async () => 'env-key');
    const withSpy = { resolve, refName: () => 'FMP_API_KEY' } as unknown as FmpAuth;
    const [manifest] = fmpManifests({ auth: withSpy, intraday: false });
    const calls: Array<{ headers: Readonly<Record<string, string>> }> = [];
    const http: FetchJson = async (_url, init) => {
      calls.push({ headers: init?.headers ?? {} });
      return { status: 200, body: [] };
    };

    await manifest!.facets.history!.fetch({
      series: { venue: 'fmp', family: 'stock', symbol: 'AAPL', timeframe: '1d' },
      from: Date.UTC(2026, 0, 1),
      to: Date.UTC(2026, 0, 10),
      limit: 10,
      credentials: { FMP_API_KEY: 'workspace-key' },
    }, { fetchJson: http });

    expect(calls[0]!.headers['apikey']).toBe('workspace-key');
    expect(resolve).not.toHaveBeenCalled();
  });

  it('缺 Key 的失败消息不包含 Key 值', async () => {
    const missing = {
      resolve: vi.fn(async () => { throw new Error('FMP 缺少 API Key（凭据/环境 FMP_API_KEY 都为空）。'); }),
      refName: () => 'FMP_API_KEY',
    } as unknown as FmpAuth;
    const [manifest] = fmpManifests({ auth: missing, intraday: true });
    await expect(manifest!.facets.catalog!.list('stock', { fetchJson: vi.fn() }))
      .rejects.toThrow(/API Key/);
  });
});
