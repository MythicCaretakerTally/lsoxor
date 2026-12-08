// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import { deflateRawSync } from 'node:zlib';
import {
  archiveKlinesUrl,
  fetchArchiveKlines,
  monthsBetween,
  parseKlinesCsv,
  unzipSingle,
  utcMonthOf,
} from '../src/host/binance-archive.ts';
import { createBinanceUsdmDriver } from '../src/host/binance-usdm.ts';
import { createBinanceSpotLakeDriver } from '../src/host/binance-spot-lake.ts';

function zipOf(name: string, data: Uint8Array, deflate: boolean): Uint8Array {
  const nameBytes = new TextEncoder().encode(name);
  const payload = new Uint8Array(deflate ? deflateRawSync(data) : data);
  const method = deflate ? 8 : 0;
  const local = new Uint8Array(30 + nameBytes.length + payload.length);
  const lv = new DataView(local.buffer);
  lv.setUint32(0, 0x04034b50, true);
  lv.setUint16(4, 20, true);
  lv.setUint16(8, method, true);
  lv.setUint32(18, payload.length, true);
  lv.setUint32(22, payload.length, true);
  lv.setUint16(26, nameBytes.length, true);
  local.set(nameBytes, 30);
  local.set(payload, 30 + nameBytes.length);
  const central = new Uint8Array(46 + nameBytes.length);
  const cv = new DataView(central.buffer);
  cv.setUint32(0, 0x02014b50, true);
  cv.setUint16(4, 20, true);
  cv.setUint16(6, 20, true);
  cv.setUint16(10, method, true);
  cv.setUint32(20, payload.length, true);
  cv.setUint32(24, payload.length, true);
  cv.setUint16(28, nameBytes.length, true);
  cv.setUint32(42, 0, true);
  central.set(nameBytes, 46);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, 1, true);
  ev.setUint16(10, 1, true);
  ev.setUint32(12, central.length, true);
  ev.setUint32(16, local.length, true);
  const out = new Uint8Array(local.length + central.length + 22);
  out.set(local);
  out.set(central, local.length);
  out.set(eocd, local.length + central.length);
  return out;
}

const CSV = [
  'open_time,open,high,low,close,volume,close_time,quote_volume,count,taker_base,taker_quote,ignore',
  '1704067200000,42000,43000,41000,42500,10,1704153599999,425000,100,5,212500,0',
  '1704153600000,42500,43500,42000,43000,12,1704239999999,516000,110,6,258000,0',
  '',
].join('\n');

describe('binance archive', () => {
  it('URL 按市场/周期/月', () => {
    expect(archiveKlinesUrl('spot', 'BTCUSDT', '1d', '2024-01'))
      .toBe('https://data.binance.vision/data/spot/monthly/klines/BTCUSDT/1d/BTCUSDT-1d-2024-01.zip');
    expect(archiveKlinesUrl('um', 'BTCUSDT', '1h', '2024-02'))
      .toBe('https://data.binance.vision/data/futures/um/monthly/klines/BTCUSDT/1h/BTCUSDT-1h-2024-02.zip');
    expect(archiveKlinesUrl('cm', 'BTCUSD_PERP', '4h', '2024-03'))
      .toBe('https://data.binance.vision/data/futures/cm/monthly/klines/BTCUSD_PERP/4h/BTCUSD_PERP-4h-2024-03.zip');
  });

  it('UTC 月份与跨月列表', () => {
    expect(utcMonthOf(Date.UTC(2024, 0, 31, 23, 59))).toBe('2024-01');
    expect(monthsBetween(Date.UTC(2023, 11, 5), Date.UTC(2024, 1, 1))).toEqual(['2023-12', '2024-01', '2024-02']);
  });

  it('CSV 跳过表头与空行', () => {
    const bars = parseKlinesCsv(CSV);
    expect(bars.map((bar) => bar.eventTime)).toEqual([1704067200000, 1704153600000]);
    expect(parseKlinesCsv('')).toEqual([]);
  });

  it('ZIP store 与 deflate 都能解出原 CSV', () => {
    const raw = new TextEncoder().encode(CSV);
    for (const deflate of [false, true]) {
      const bytes = zipOf('BTCUSDT-1d-2024-01.csv', raw, deflate);
      expect(new TextDecoder().decode(unzipSingle(bytes))).toBe(CSV);
    }
  });

  it('按 UTC 月并发取归档，404 的月份跳过，过滤窗口', async () => {
    const http = vi.fn(async (url: string) => {
      if (url.includes('2023-12')) return { status: 404, body: undefined };
      return { status: 200, body: undefined, bytes: zipOf('x.csv', new TextEncoder().encode(CSV), true) };
    });
    const bars = await fetchArchiveKlines(http, {
      market: 'spot', symbol: 'BTCUSDT', tf: '1d',
      from: Date.UTC(2023, 11, 20), to: Date.UTC(2024, 0, 10), clock: Date.UTC(2024, 5, 1),
    });
    expect(http).toHaveBeenCalledTimes(2);
    expect(bars.map((bar) => bar.eventTime)).toEqual([1704067200000, 1704153600000]);
  });
});

describe('binance 批量下载', () => {
  const FEB = [
    [Date.UTC(2024, 1, 1), '43000', '44000', '42000', '43500', '20', Date.UTC(2024, 1, 1, 23, 59, 59, 999), '870000', '10', '5', '400000', '0'],
    [Date.UTC(2024, 1, 2), '43500', '44500', '43000', '44000', '22', Date.UTC(2024, 1, 2, 23, 59, 59, 999), '960000', '11', '6', '450000', '0'],
  ];

  it('2025 后的归档时间戳是微秒，解析时归一成毫秒', () => {
    const micro = '1780272000000000,1,1,1,1,1,1780358399999999,1,1,1,1,0';
    expect(parseKlinesCsv(micro).map((bar) => bar.eventTime)).toEqual([1780272000000]);
  });

  it('COIN-M 的归档量取币量（第 8 列），不是张数', () => {
    const bars = parseKlinesCsv(CSV, 'inverse-btc');
    expect(bars.map((bar) => bar.volume)).toEqual([425000, 516000]);
  });

  it('整月走归档、当月回退 REST，合并后按时间排序', async () => {
    const http = vi.fn(async (url: string) => {
      if (url.startsWith('https://data.binance.vision/')) {
        return { status: 200, body: undefined, bytes: zipOf('x.csv', new TextEncoder().encode(CSV), true) };
      }
      return { status: 200, body: FEB };
    });
    const driver = createBinanceUsdmDriver(http, () => Date.UTC(2024, 1, 15));
    const page = await driver.fetchBulk!({
      kind: 'trade', venue: 'binance', marketType: 'linear-usdt', symbol: 'BTCUSDT', tf: '1d',
      from: Date.UTC(2024, 0, 1), to: Date.UTC(2024, 1, 15), limit: 10,
    });
    expect(page?.records.map((bar) => bar.eventTime)).toEqual([
      Date.UTC(2024, 0, 1), Date.UTC(2024, 0, 2), Date.UTC(2024, 1, 1), Date.UTC(2024, 1, 2),
    ]);
    // 归档只盖到 1 月 2 日（夹具里的最后一行），1 月剩下的尾巴和 2 月都回退 REST。
    expect(http.mock.calls.map(([url]) => String(url).split('?')[0])).toEqual([
      'https://data.binance.vision/data/futures/um/monthly/klines/BTCUSDT/1d/BTCUSDT-1d-2024-01.zip',
      'https://fapi.binance.com/fapi/v1/klines',
      'https://fapi.binance.com/fapi/v1/klines',
    ]);
    expect(http.mock.calls[1]![0]).toContain(`startTime=${String(Date.UTC(2024, 1, 1))}`);
    expect(http.mock.calls[2]![0]).toContain(`startTime=${String(Date.UTC(2024, 0, 3))}`);
  });

  it('现货批量也走归档，并把没盖到的尾巴补回 REST', async () => {
    const http = vi.fn(async (url: string) => {
      if (url.startsWith('https://data.binance.vision/')) {
        return { status: 200, body: undefined, bytes: zipOf('x.csv', new TextEncoder().encode(CSV), true) };
      }
      return { status: 200, body: FEB };
    });
    const driver = createBinanceSpotLakeDriver(http, () => Date.UTC(2024, 1, 15));
    const page = await driver.bars.fetchBulk!({
      kind: 'trade', venue: 'binance', marketType: 'spot', symbol: 'BTCUSDT', tf: '1d',
      from: Date.UTC(2024, 0, 1), to: Date.UTC(2024, 1, 15), limit: 10,
    });
    expect(page?.records.map((bar) => bar.eventTime)).toEqual([
      Date.UTC(2024, 0, 1), Date.UTC(2024, 0, 2), Date.UTC(2024, 1, 1), Date.UTC(2024, 1, 2),
    ]);
    expect(String(http.mock.calls[0]![0])).toContain('/data/spot/monthly/klines/BTCUSDT/1d/BTCUSDT-1d-2024-01.zip');
    expect(http.mock.calls.slice(1).every(([url]) => String(url).includes('/api/v3/klines'))).toBe(true);
  });
});
