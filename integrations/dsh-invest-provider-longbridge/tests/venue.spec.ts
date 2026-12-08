import { describe, expect, it } from 'vitest';
import { MISSING_CREDENTIALS_MESSAGE, LongbridgeRateLimitError } from '../src/host/rest.ts';
import { LongbridgeSymbolError } from '../src/host/symbol.ts';
import { createLongbridgeVenue } from '../src/host/venue.ts';
import { fakeFetchJson, jsonBody } from './helpers.ts';

const ENV = {
  LONGBRIDGE_APP_KEY: 'ap_key',
  LONGBRIDGE_APP_SECRET: 'secret',
  LONGBRIDGE_ACCESS_TOKEN: 'ap_token',
};

const NOW = Date.parse('2024-01-02T14:35:00Z');
const TO = Date.parse('2024-01-02T15:00:00Z');
const FROM = TO - 2 * 86_400_000;

function seconds(at: number): number {
  return Math.floor(at / 1000);
}

/** 一根 candlestick;volume/turnover 故意给字符串(proto-JSON 的 int64 写法)。 */
export function candle(time: number, close: string, volume = '100'): Record<string, unknown> {
  return {
    timestamp: seconds(time),
    open: '1',
    high: '2',
    low: '0.5',
    close,
    volume,
    turnover: '150.5',
  };
}

function venueOf(handler: Parameters<typeof fakeFetchJson>[0] = () => ({
  status: 200,
  body: { code: 0, message: 'success', data: { symbol: 'AAPL.US', candlesticks: [] } },
})) {
  const fake = fakeFetchJson(handler);
  const venue = createLongbridgeVenue({ env: ENV, now: () => NOW, baseUrl: 'https://openapi.test' });
  return { venue, ...fake };
}

describe('长桥 K 线凭据', () => {
  it('优先用宿主按工作区解出的连接凭据，而不是环境变量', async () => {
    const fake = fakeFetchJson(() => ({
      status: 200,
      body: { code: 0, message: 'success', data: { symbol: 'AAPL.US', candlesticks: [] } },
    }));
    // env 里放的是**另一组**凭据：请求头里只能出现工作区那一组。
    const venue = createLongbridgeVenue({ env: ENV, now: () => NOW, baseUrl: 'https://openapi.test' });
    await venue.bars!(
      {
        ticker: 'AAPL.US', timeframe: 'D', from: FROM, to: TO, limit: 300,
        credentials: { appKey: 'ws_key', appSecret: 'ws_secret', accessToken: 'ws_token' },
      },
      { fetchJson: fake.fetchJson },
    );
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0]!.headers['x-api-key']).toBe('ws_key');
    expect(fake.calls[0]!.headers['authorization']).toBe('ws_token');
  });

  it('没有工作区凭据时仍回退环境变量', async () => {
    const { venue, fetchJson, calls } = venueOf();
    await venue.bars!({ ticker: 'AAPL.US', timeframe: 'D', from: FROM, to: TO, limit: 300 }, { fetchJson });
    expect(calls[0]!.headers['x-api-key']).toBe('ap_key');
  });
});

describe('长桥 venue 元数据', () => {
  it('id/provider 与图表前缀一致,周期是 Vela 规范字符串', () => {
    const { venue } = venueOf();
    expect(venue.id).toBe('longbridge');
    expect(venue.provider).toBe('longbridge');
    expect(venue.timeframes).toEqual(['1', '5', '15', '30', '60', '240', 'D', 'W', 'M']);
    expect(venue.maxLimit).toBe(1000);
    expect(venue.notCoveredStatus).toEqual([400, 404]);
  });

  it('accepts 只认 代码.市场 形状,不猜市场', () => {
    const { venue } = venueOf();
    expect(venue.accepts?.('700.HK')).toBe(true);
    expect(venue.accepts?.('LONGBRIDGE:AAPL.US')).toBe(true);
    expect(venue.accepts?.('700')).toBe(false);
    expect(venue.accepts?.('')).toBe(false);
  });
});

describe('长桥 K 线请求', () => {
  it('日线走 history-candlesticks 的日期区间,不用周末的日期锚点', async () => {
    const { venue, fetchJson, calls } = venueOf();
    await venue.bars!({ ticker: 'AAPL.US', timeframe: 'D', from: FROM, to: TO, limit: 300 }, { fetchJson });

    expect(calls).toHaveLength(1);
    const call = calls[0]!;
    const url = new URL(call.url);
    expect(url.origin).toBe('https://openapi.test');
    expect(url.pathname).toBe('/quote/history-candlesticks');
    expect(url.search).toBe('');
    expect(call.method).toBe('POST');
    expect(call.headers['x-api-key']).toBe('ap_key');
    expect(call.headers['authorization']).toBe('ap_token');
    expect(call.headers['x-timestamp']).toBe(String(Math.floor(NOW / 1000)));
    expect(call.headers['x-dc-region']).toBe('ap');
    expect(call.headers['x-api-signature']).toMatch(/^HMAC-SHA256 SignedHeaders=authorization;x-api-key;x-timestamp, Signature=[0-9a-f]{64}$/);

    const body = jsonBody(call);
    expect(body['symbol']).toBe('AAPL.US');
    expect(body['period']).toBe(1000);
    expect(body['adjust_type']).toBe(0);
    expect(body['query_type']).toBe(2);
    expect(body['trade_session']).toBe(0);
    // from = 2023-12-31T15:00Z → 美东 20231231;to = 2024-01-02T15:00Z → 20240102。
    expect(body['date_request']).toEqual({ start_date: '20231231', end_date: '20240102' });
    expect(body).not.toHaveProperty('offset_request');
  });

  it('分钟线带 minute,锚点同样向后一个周期', async () => {
    const { venue, fetchJson, calls } = venueOf();
    await venue.bars!({ ticker: '700.HK', timeframe: '5', from: TO - 3_600_000, to: TO, limit: 12 }, { fetchJson });
    const body = jsonBody(calls[0]!);
    expect(body['period']).toBe(5);
    // to = 2024-01-02T15:00Z → 香港 23:00;+5 分钟 → 23:05 → date 20240102, minute 2305。
    expect(body['offset_request']).toEqual({ direction: 0, date: '20240102', minute: '2305', count: 12 });
  });
});

describe('长桥 K 线解析', () => {
  it('秒级时间戳折成毫秒,按窗口过滤并按时间升序', async () => {
    const inside = TO - 60_000;
    const { venue, fetchJson } = venueOf(() => ({
      status: 200,
      body: {
        code: 0,
        message: 'success',
        data: {
          symbol: 'AAPL.US',
          candlesticks: [
            candle(TO + 60_000, '9'), // 窗口之后:必须被裁掉
            candle(inside, '1.5'),
            candle(TO - 120_000, '1.2'),
            candle(TO - 60 * 60_000, '0.9'),
          ],
        },
      },
    }));
    const bars = await venue.bars!({ ticker: 'AAPL.US', timeframe: '1', from: inside, to: TO, limit: 3 }, { fetchJson });
    expect(bars.map((bar) => bar.time)).toEqual([inside]);
    expect(bars[0]).toMatchObject({ open: 1, high: 2, low: 0.5, close: 1.5, volume: 100, quoteVolume: 150.5 });
  });

  it('没有 volume 时保持缺席,不补 0', async () => {
    const { venue, fetchJson } = venueOf(() => ({
      status: 200,
      body: {
        code: 0,
        data: {
          candlesticks: [{
            timestamp: seconds(TO - 60_000),
            open: '1', high: '2', low: '0.5', close: '1.5',
          }],
        },
      },
    }));
    const bars = await venue.bars!({ ticker: 'AAPL.US', timeframe: '1', from: TO - 3_600_000, to: TO, limit: 1 }, { fetchJson });
    expect(bars[0]).not.toHaveProperty('volume');
    expect(bars[0]).not.toHaveProperty('quoteVolume');
  });
});

describe('长桥 K 线失败', () => {
  it('缺环境变量时拒绝,并说清要哪三个变量', async () => {
    const venue = createLongbridgeVenue({ env: {}, now: () => NOW, baseUrl: 'https://openapi.test' });
    const fetch = fakeFetchJson(() => ({ status: 200, body: {} }));
    await expect(venue.bars!({ ticker: 'AAPL.US', timeframe: 'D', from: FROM, to: TO, limit: 1 }, fetch))
      .rejects.toThrow(MISSING_CREDENTIALS_MESSAGE);
  });

  it('信封 code != 0 折算失败,不返回空数组', async () => {
    const { venue, fetchJson } = venueOf(() => ({
      status: 200,
      body: { code: 301600, message: 'invalid symbol', data: null },
    }));
    await expect(venue.bars!({ ticker: 'AAPL.US', timeframe: 'D', from: FROM, to: TO, limit: 1 }, { fetchJson }))
      .rejects.toThrow(/invalid symbol/);
  });

  it('429 折成 rate-limited,标的写法错误折成 not-covered', () => {
    const { venue } = venueOf();
    expect(venue.classifyError?.(new LongbridgeRateLimitError('429'))).toBe('rate-limited');
    expect(venue.classifyError?.(new LongbridgeSymbolError('bad'))).toBe('not-covered');
    expect(venue.classifyError?.(new Error('boom'))).toBeUndefined();
  });

  it('HTTP 400 折成 not-covered', async () => {
    const { venue, fetchJson } = venueOf(() => ({ status: 400, body: { code: 400, message: 'bad' } }));
    const error = await venue.bars!({ ticker: 'AAPL.US', timeframe: 'D', from: FROM, to: TO, limit: 1 }, { fetchJson })
      .then(() => undefined, (caught: unknown) => caught);
    expect(error).toBeInstanceOf(LongbridgeSymbolError);
  });
});

describe('交易时钟', () => {
  it('按市场后缀给时钟；非法标的返回 undefined', () => {
    const venue = createLongbridgeVenue({ env: ENV, now: () => NOW, baseUrl: 'https://openapi.test' });
    expect(venue.clockOf?.('700.HK')).toMatchObject({
      timezone: 'Asia/Hong_Kong',
      sessions: [{ open: '09:30', close: '12:00' }, { open: '13:00', close: '16:00' }],
    });
    expect(venue.clockOf?.('AAPL.US')).toMatchObject({
      timezone: 'America/New_York',
      sessions: [{ open: '09:30', close: '16:00' }],
    });
    expect(venue.clockOf?.('D05.SG')).toMatchObject({
      timezone: 'Asia/Singapore',
      sessions: [{ open: '09:00', close: '12:00' }, { open: '13:00', close: '17:00' }],
    });
    expect(venue.clockOf?.('700.HK')?.holidays).toContain('2026-10-01');
    expect(venue.clockOf?.('AAPL.US')?.holidays).toContain('2026-12-25');
    expect(venue.clockOf?.('D05.SG')?.holidays).toContain('2026-08-10');
    expect(venue.requiresApiKey).toBe(true);
    expect(venue.clockOf?.('700')).toBeUndefined();
    expect(venue.clockOf?.('BAD.XX')).toBeUndefined();
  });
});
