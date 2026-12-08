// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import {
  candleUrl,
  companyNewsUrl,
  dailyCandleUrl,
  earningsUrl,
  insiderUrl,
  metricUrl,
  profileUrl,
  quoteUrl,
  recommendationUrl,
  symbolsUrl,
  utcDay,
} from '../src/host/url.ts';
import { NOW } from './helpers.ts';

const BASE = 'https://example.test/api/v1';

describe('端点 URL', () => {
  it('目录只查 US 交易所，Key 不在 query 里', () => {
    const url = new URL(symbolsUrl(BASE));
    expect(url.pathname).toBe('/api/v1/stock/symbol');
    expect(url.searchParams.get('exchange')).toBe('US');
    expect(url.searchParams.get('token')).toBeNull();
  });

  it('日线用 resolution=D，from/to 是秒', () => {
    const url = new URL(candleUrl({ symbol: 'AAPL', timeframe: '1d', from: NOW - 86_400_000, to: NOW, base: BASE })!);
    expect(url.pathname).toBe('/api/v1/stock/candle');
    expect(url.searchParams.get('symbol')).toBe('AAPL');
    expect(url.searchParams.get('resolution')).toBe('D');
    expect(url.searchParams.get('from')).toBe(String(Math.floor((NOW - 86_400_000) / 1000)));
    expect(url.searchParams.get('to')).toBe(String(Math.floor(NOW / 1000)));
  });

  it('分钟档映射到上游的数字分辨率', () => {
    const url = new URL(candleUrl({ symbol: 'AAPL', timeframe: '1h', from: NOW - 3_600_000, to: NOW, base: BASE })!);
    expect(url.searchParams.get('resolution')).toBe('60');
  });

  it('周/月没有原生分辨率，返回 undefined；日线端点固定 D', () => {
    expect(candleUrl({ symbol: 'AAPL', timeframe: '1w', from: NOW, to: NOW, base: BASE })).toBeUndefined();
    expect(candleUrl({ symbol: 'AAPL', timeframe: '1M', from: NOW, to: NOW, base: BASE })).toBeUndefined();
    const daily = new URL(dailyCandleUrl({ symbol: 'AAPL', from: NOW - 604_800_000, to: NOW, base: BASE }));
    expect(daily.searchParams.get('resolution')).toBe('D');
  });

  it('报价与简况一次一个代码', () => {
    expect(new URL(quoteUrl({ symbol: 'BRK.B', base: BASE })).searchParams.get('symbol')).toBe('BRK.B');
    expect(new URL(profileUrl({ symbol: 'AAPL', base: BASE })).pathname).toBe('/api/v1/stock/profile2');
  });

  it('新闻用 UTC 日期，含首尾', () => {
    const url = new URL(companyNewsUrl({ symbol: 'AAPL', from: NOW - 3 * 86_400_000, to: NOW, base: BASE }));
    expect(url.searchParams.get('from')).toBe(utcDay(NOW - 3 * 86_400_000));
    expect(url.searchParams.get('to')).toBe(utcDay(NOW));
  });

  it('四个 dataset 的路径与参数', () => {
    expect(new URL(earningsUrl({ symbol: 'AAPL', limit: 4, base: BASE })).searchParams.get('limit')).toBe('4');
    expect(new URL(recommendationUrl({ symbol: 'AAPL', base: BASE })).pathname).toBe('/api/v1/stock/recommendation');
    expect(new URL(insiderUrl({ symbol: 'AAPL', base: BASE })).search).toBe('?symbol=AAPL');
    expect(new URL(metricUrl({ symbol: 'AAPL', base: BASE })).searchParams.get('metric')).toBe('all');
  });

  it('默认 origin 是 finnhub.io/api/v1', () => {
    expect(symbolsUrl()).toMatch(/^https:\/\/finnhub\.io\/api\/v1\/stock\/symbol\?/);
  });
});
