// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { jpxHistoryFacet } from '../src/host/history.ts';
import { fakePort, jquantsBody, queryOf } from './helpers.ts';

const window = { from: Date.UTC(2026, 11, 1), to: Date.UTC(2026, 11, 11), limit: 10 };

describe('日线', () => {
  it('按 from/to 取 J-Quants 日线，带 x-api-key，代码补校验位', async () => {
    const port = fakePort(() => ({
      status: 200,
      body: jquantsBody([
        { date: '20261209', o: 3000, h: 3050, l: 2980, c: 3010, v: 1000 },
        { date: '20261210', o: 3010, h: 3080, l: 3000, c: 3070, v: 1200 },
      ]),
    }));
    const bars = await jpxHistoryFacet({
      environment: () => ({ JQUANTS_API_KEY: 'secret' }),
      intervalMs: 0,
    }).fetch(queryOf('7203', window), port);
    expect(bars.bars).toHaveLength(2);
    const url = new URL(port.calls[0]!.url);
    expect(url.origin).toBe('https://api.jquants.com');
    expect(url.pathname).toBe('/v2/equities/bars/daily');
    expect(url.searchParams.get('code')).toBe('72030');
    expect(url.searchParams.get('from')).toBe('20261201');
    expect(url.searchParams.get('to')).toBe('20261211');
    expect(port.calls[0]?.headers?.['x-api-key']).toBe('secret');
  });

  it('订阅范围外的 400 收窄到覆盖区间再读一次', async () => {
    let call = 0;
    const port = fakePort(() => {
      call += 1;
      if (call === 1) {
        return {
          status: 400,
          body: {
            message: 'Your subscription covers the following dates: 2024-09-21 ~ 2026-09-21. '
              + 'If you want more data, please check other plans:https://jpx-jquants.com/#dataset',
          },
        };
      }
      return {
        status: 200,
        body: jquantsBody([
          { date: '2026-09-17', o: 3000, h: 3050, l: 2980, c: 3010 },
          { date: '2026-09-18', o: 3010, h: 3040, l: 3000, c: 3025 },
        ]),
      };
    });
    const bars = await jpxHistoryFacet({
      environment: () => ({ JQUANTS_API_KEY: 'secret' }),
      intervalMs: 0,
    }).fetch(queryOf('7203', { from: Date.UTC(2026, 8, 1), to: Date.UTC(2026, 11, 11), limit: 10 }), port);
    expect(bars.bars.map((bar) => bar.eventTime)).toEqual([Date.UTC(2026, 8, 17), Date.UTC(2026, 8, 18)]);
    expect(port.calls).toHaveLength(2);
    // 第二次请求的 to 已经被收窄到订阅上限 2026-09-21。
    expect(new URL(port.calls[1]!.url).searchParams.get('to')).toBe('20260921');
  });

  it('请求窗口整个落在订阅终点之后时，给订阅里最后那段', async () => {
    let call = 0;
    const port = fakePort(() => {
      call += 1;
      if (call === 1) {
        return {
          status: 400,
          body: { message: 'Your subscription covers the following dates: 2024-09-21 ~ 2026-09-21.' },
        };
      }
      return {
        status: 200,
        body: jquantsBody([
          { date: '2026-09-17', o: 3000, h: 3050, l: 2980, c: 3010 },
          { date: '2026-09-18', o: 3010, h: 3040, l: 3000, c: 3025 },
        ]),
      };
    });
    const bars = await jpxHistoryFacet({
      environment: () => ({ JQUANTS_API_KEY: 'secret' }),
      intervalMs: 0,
    }).fetch(queryOf('7203', { from: Date.UTC(2026, 10, 14), to: Date.UTC(2026, 11, 14), limit: 30 }), port);
    expect(bars.bars.map((bar) => bar.eventTime)).toEqual([Date.UTC(2026, 8, 17), Date.UTC(2026, 8, 18)]);
    const retry = new URL(port.calls[1]!.url);
    expect(retry.searchParams.get('from')).toBe('20250921');
    expect(retry.searchParams.get('to')).toBe('20260921');
  });

  it('没有 Key 时说明怎么配', async () => {
    const port = fakePort(() => ({ status: 200, body: jquantsBody([]) }));
    await expect(jpxHistoryFacet({ environment: () => ({}), intervalMs: 0 })
      .fetch(queryOf('7203', window), port)).rejects.toMatchObject({ kind: 'not-covered' });
    expect(port.calls).toHaveLength(0);
  });

  it('pagination_key 翻页；429 与 403 各自分类', async () => {
    let call = 0;
    const port = fakePort(() => {
      call += 1;
      if (call === 1) {
        return { status: 200, body: jquantsBody([{ date: '20261210', o: 1, h: 2, l: 1, c: 2 }], 'page2') };
      }
      return { status: 200, body: jquantsBody([{ date: '20261209', o: 1, h: 2, l: 1, c: 2 }]) };
    });
    const bars = await jpxHistoryFacet({
      environment: () => ({ JQUANTS_API_KEY: 'k' }),
      intervalMs: 0,
    }).fetch(queryOf('7203', window), port);
    expect(bars.bars).toHaveLength(2);
    expect(new URL(port.calls[1]!.url).searchParams.get('pagination_key')).toBe('page2');

    const limited = fakePort(() => ({ status: 429, body: null }));
    await expect(jpxHistoryFacet({ environment: () => ({ JQUANTS_API_KEY: 'k' }), intervalMs: 0 })
      .fetch(queryOf('7203', window), limited)).rejects.toMatchObject({ kind: 'rate-limited' });

    const denied = fakePort(() => ({ status: 403, body: null }));
    await expect(jpxHistoryFacet({ environment: () => ({ JQUANTS_API_KEY: 'k' }), intervalMs: 0 })
      .fetch(queryOf('7203', window), denied)).rejects.toMatchObject({ kind: 'not-covered' });
  });
});
