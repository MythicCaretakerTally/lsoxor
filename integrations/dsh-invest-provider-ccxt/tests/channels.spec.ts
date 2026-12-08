// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { coinOf, hyperliquidStream, parseHyperliquidFrame } from '../src/host/channels.ts';

describe('Hyperliquid 推送', () => {
  it('URL 固定,订阅帧用 base 资产与 interval', () => {
    const stream = hyperliquidStream();
    expect(stream.url({ ticker: 'BTC', timeframe: '5' })).toBe('wss://api.hyperliquid.xyz/ws');
    expect(stream.subscribe?.({ ticker: 'BTC/USDC:USDC', timeframe: '60' })).toEqual({
      method: 'subscribe',
      subscription: { type: 'candle', coin: 'BTC', interval: '1h' },
    });
    expect(stream.subscribe?.({ ticker: 'BTC', timeframe: '2' })).toBeUndefined();
  });

  it('读 candle 帧;没有收盘标志', () => {
    const [event] = parseHyperliquidFrame({
      channel: 'candle',
      data: { t: 1000, o: '1', h: '2', l: '0.5', c: '1.5', v: '10' },
    });
    expect(event).toEqual({ bar: { time: 1000, open: 1, high: 2, low: 0.5, close: 1.5, volume: 10 } });
    expect(event?.closed).toBeUndefined();
  });

  it('读不懂的帧返回空数组,不抛', () => {
    expect(parseHyperliquidFrame(null)).toEqual([]);
    expect(parseHyperliquidFrame({ channel: 'candle' })).toEqual([]);
  });

  it('coinOf 取 base', () => {
    expect(coinOf('BTC/USDC:USDC')).toBe('BTC');
    expect(coinOf('eth')).toBe('ETH');
  });
});
