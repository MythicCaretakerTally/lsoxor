import { describe, expect, it } from 'vitest';
import { catalogSources, CURATED_IDS, NATIVE_VENUE_IDS } from '../src/shared/catalog.ts';
import { exchangeIdOfVenue, SOURCES, venueIdOfExchange } from '../src/shared/descriptor.ts';

/** 上游交易所 id → 本插件的 venue id。 */
const venue = venueIdOfExchange;

/**
 * 声明面只收数组;这里刻意绕过它,把发现器可能给的任意形状喂进运行时守卫。
 */
function input(value: unknown): readonly unknown[] {
  return value as readonly unknown[];
}

describe('catalogSources', () => {
  it('curated 与原生 Binance 的**交易所 id**被过滤,其余保留', () => {
    // 发现阶段给的是上游 id(curated 的 venue 是 `ccxt.<id>`,这里模拟发现输入)。
    const sources = catalogSources([
      ...SOURCES.map((source) => exchangeIdOfVenue(source.id)!),
      ...NATIVE_VENUE_IDS, 'binanceus', 'coinbaseexchange', 'gate',
    ]);
    expect(sources.map((source) => source.id)).toEqual([
      venue('binanceus'), venue('coinbaseexchange'), venue('gate'),
    ]);
  });

  it('原生 id 表覆盖 binance/binanceusdm/binancecoinm，但不误伤 binanceus', () => {
    expect(NATIVE_VENUE_IDS).toEqual(['binance', 'binanceusdm', 'binancecoinm']);
    expect(catalogSources(['binanceus']).map((source) => source.id)).toEqual([venue('binanceus')]);
  });

  it('大小写与空白归一,并按首次出现去重', () => {
    expect(catalogSources(['Gate', ' gate ', 'mexc'])).toEqual([
      { id: venue('gate'), label: 'gate', description: 'gate public data (ccxt)', order: 100, market: 'any' },
      { id: venue('mexc'), label: 'mexc', description: 'mexc public data (ccxt)', order: 101, market: 'any' },
    ]);
  });

  it('非字符串元素被忽略,不抛也不占名次', () => {
    const sources = catalogSources([null, 42, {}, [], true, undefined, 'gate', 42]);
    expect(sources).toEqual([
      { id: venue('gate'), label: 'gate', description: 'gate public data (ccxt)', order: 100, market: 'any' },
    ]);
  });

  it('order 从 100 起按结果下标递增,被过滤的 id 不占位', () => {
    // okx 被丢掉,但它不消耗下标:mexc 仍是 101。
    const sources = catalogSources(['gate', 'okx', 'mexc', 'kraken', 'kucoin']);
    expect(sources.map((source) => [source.id, source.order])).toEqual([
      [venue('gate'), 100],
      [venue('mexc'), 101],
      [venue('kucoin'), 102],
    ]);
    // label / description 说的是上游交易所(给人看),id 才是命名空间里的公共身份。
    expect(sources.every((source) => source.label === exchangeIdOfVenue(source.id))).toBe(true);
    expect(sources.every((source) => source.description === `${source.label} public data (ccxt)`)).toBe(true);
  });

  it('输入不是数组时返回空数组,不抛', () => {
    expect(catalogSources(input(undefined))).toEqual([]);
    expect(catalogSources(input({}))).toEqual([]);
    expect(catalogSources(input(null))).toEqual([]);
    expect(catalogSources(input('gate'))).toEqual([]);
  });

  it('不修改入参,重复调用得到同一结果', () => {
    const ids = [' Gate ', 'gate', 'mexc'];
    const copy = [...ids];
    const first = catalogSources(ids);
    expect(ids).toEqual(copy);
    expect(catalogSources(ids)).toEqual(first);
  });
});

describe('CURATED_IDS', () => {
  it('与 descriptor 的 SOURCES id 一致', () => {
    expect(CURATED_IDS).toEqual(SOURCES.map((source) => source.id));
    expect(CURATED_IDS).toEqual([
      venue('coinbase'), venue('hyperliquid'), venue('polymarket'), venue('okx'), venue('bybit'), venue('kraken'),
    ]);
  });

  it('curated 占用的是上游交易所 id:发现里的同一条不再进长尾', () => {
    // 比较必须落在同一个轴(交易所 id)上,否则 `ccxt.polymarket` 与发现里的
    // `polymarket` 对不上,长尾会再注册一份 —— 与预测市场 provider 的 venue
    // `polymarket` 撞 id,谁赢取决于注册顺序。
    expect(catalogSources(['polymarket', 'coinbase', 'gate']).map((one) => one.id)).toEqual([venue('gate')]);
  });
});

describe('能力元数据', () => {
  it('ccxt timeframes 折成 Vela 写法,未知档位丢弃', () => {
    const [source] = catalogSources([{
      id: 'gate',
      timeframes: ['1m', '5m', '1h', '4h', '1d', '1w', '1M', '7m'],
      hasFetchOHLCV: true,
    }]);
    expect(source?.timeframes).toEqual(['1', '5', '60', '240', 'D', 'W', 'M']);
  });

  it('has.fetchOHLCV=false 仍注册,但周期表为空(取数会被明确拒绝)', () => {
    const [source] = catalogSources([{ id: 'no-ohlcv', timeframes: ['1h'], hasFetchOHLCV: false }]);
    expect(source?.id).toBe(venue('no-ohlcv'));
    expect(source?.timeframes).toEqual([]);
  });

  it('只给 id 时不带 timeframes 字段(交给 venue 的全集)', () => {
    const [source] = catalogSources(['gate']);
    expect(source).not.toHaveProperty('timeframes');
  });

  it('能力对象缺字段/类型不对时不抛', () => {
    expect(catalogSources([{ id: 'gate', timeframes: 'nope', hasFetchOHLCV: 'yes' }]))
      .toEqual([{ id: venue('gate'), label: 'gate', description: 'gate public data (ccxt)', order: 100, market: 'any' }]);
    expect(catalogSources([{ timeframes: ['1h'] }])).toEqual([]);
    expect(catalogSources([{ id: 42 }])).toEqual([]);
  });
});
