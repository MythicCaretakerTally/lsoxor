// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 设置模型的规整规则。
 *
 * 这一层是**唯一**的输入闸门(磁盘文件、HTTP 请求体、表单都经过它),所以每条断言
 * 都在钉「坏输入不会让界面或宿主炸」:未知/非法值逐字段退回默认,而合法覆盖值必须
 * 原样保留 —— 后者更重要,一个「全都退回默认」的 normalize 也能让测试全绿。
 * @module tests/shared/settings
 */

import { describe, expect, it } from 'vitest';
import {
  BUILTIN_PROVIDERS,
  DEFAULT_SETTINGS,
  MAX_CUSTOM_PROVIDERS,
  SETTINGS_SCHEMA_VERSION,
  hostProviderLabel,
  isCustomProviderId,
  isExchangeSource,
  isHttpUrl,
  normalizeSettings,
  hostProviderOf,
  providerProxyOf,
  exchangeSourcesOf,
} from '../../src/shared/settings.ts';

describe('出厂设置', () => {
  it('两个内置源默认启用', () => {
    expect(DEFAULT_SETTINGS.schemaVersion).toBe(SETTINGS_SCHEMA_VERSION);
    expect(DEFAULT_SETTINGS.builtins.map((one) => one.id))
      .toEqual(BUILTIN_PROVIDERS.map((one) => one.id));
    expect(DEFAULT_SETTINGS.builtins.every((one) => one.enabled)).toBe(true);
    expect(DEFAULT_SETTINGS.custom).toEqual([]);
    expect(DEFAULT_SETTINGS.proxy.enabled).toBe(false);
  });

  it('每次规整都给新数组(表单原地改不能污染下一份)', () => {
    const first = normalizeSettings(undefined);
    first.proxy.url = 'http://changed.test:1';
    first.custom.push({ id: 'x', label: 'X', urlTemplate: 'https://x.test', enabled: true, proxy: { mode: 'global', url: '' } });
    const second = normalizeSettings(undefined);
    expect(second.proxy.url).not.toBe('http://changed.test:1');
    expect(second.custom).toEqual([]);
  });
});

describe('非对象输入', () => {
  it('undefined / null / 原始值 / 数组 / 函数 → 出厂设置', () => {
    for (const raw of [undefined, null, 0, '', 'x', true, [], [1, 2], () => {}]) {
      expect(normalizeSettings(raw)).toEqual(DEFAULT_SETTINGS);
    }
  });
});

describe('内置源', () => {
  it('微内核之后预设为空:手改的 builtins 项一律丢弃', () => {
    for (const builtins of [
      [{ id: 'coinbase', label: '我的', baseUrl: 'https://proxy.test', enabled: false }],
      [{ id: 'kraken', baseUrl: 'ftp://nope', enabled: 'yes' }, 'not-an-object'],
      'nope',
    ]) {
      expect(normalizeSettings({ builtins }).builtins).toEqual([]);
    }
    expect(BUILTIN_PROVIDERS).toEqual([]);
    expect(DEFAULT_SETTINGS.builtins).toEqual([]);
  });
});

describe('自定义源', () => {
  it('合法条目保留,id 转小写,空 label 用 id', () => {
    const settings = normalizeSettings({
      custom: [
        { id: 'MYAPI', label: '  ', urlTemplate: 'https://example.test/bars?symbol={ticker}', enabled: true },
        { id: 'second-api', label: 'Second', urlTemplate: 'http://localhost:9/bars' },
      ],
    });
    expect(settings.custom).toEqual([
      { id: 'myapi', label: 'myapi', urlTemplate: 'https://example.test/bars?symbol={ticker}', enabled: true, proxy: { mode: 'global', url: '' } },
      { id: 'second-api', label: 'Second', urlTemplate: 'http://localhost:9/bars', enabled: true, proxy: { mode: 'global', url: '' } },
    ]);
  });

  it('非法 id / 与内置重名 / 重复 id / 非法 URL / 非对象全部丢弃', () => {
    const settings = normalizeSettings({
      custom: [
        { id: 'bad id', urlTemplate: 'https://a.test' },        // 含空格
        { id: '1abc', urlTemplate: 'https://a.test' },          // 不以字母开头
        { id: 'x'.repeat(25), urlTemplate: 'https://a.test' },  // 超长
        { id: 'ok', urlTemplate: 'ftp://a.test' },              // 非 http(s)
        { id: 'ok2' },                                          // 没有模板
        { id: 'ok3', urlTemplate: 'https://a.test' },
        { id: 'ok3', urlTemplate: 'https://b.test' },           // 重复:保留第一条
        'nope',
      ],
    });
    expect(settings.custom).toEqual([
      { id: 'ok3', label: 'ok3', urlTemplate: 'https://a.test', enabled: true, proxy: { mode: 'global', url: '' } },
    ]);
  });

  it(`最多保留 ${MAX_CUSTOM_PROVIDERS} 个`, () => {
    const custom = Array.from({ length: MAX_CUSTOM_PROVIDERS + 3 }, (_unused, index) => ({
      id: `p${index}`,
      urlTemplate: 'https://a.test',
    }));
    expect(normalizeSettings({ custom }).custom).toHaveLength(MAX_CUSTOM_PROVIDERS);
  });

  it('custom 不是数组 → 空列表', () => {
    expect(normalizeSettings({ custom: {} }).custom).toEqual([]);
  });

  it('尾部斜杠被去掉(拼路径时不会出现双斜杠)', () => {
    const settings = normalizeSettings({
      custom: [{ id: 'a', urlTemplate: 'https://example.test/bars//' }],
    });
    expect(settings.custom[0]!.urlTemplate).toBe('https://example.test/bars');
  });
});

describe('代理', () => {
  it('enabled 只认布尔;url 去空白', () => {
    expect(normalizeSettings({ proxy: { enabled: true, url: '  http://127.0.0.1:7890 ' } }).proxy)
      .toEqual({ enabled: true, url: 'http://127.0.0.1:7890' });
    expect(normalizeSettings({ proxy: { enabled: 'yes', url: 42 } }).proxy)
      .toEqual({ enabled: false, url: '' });
  });

  it('proxy 不是对象 → 出厂值', () => {
    expect(normalizeSettings({ proxy: 'nope' }).proxy).toEqual(DEFAULT_SETTINGS.proxy);
  });
});

describe('schemaVersion', () => {
  it('由代码决定:输入里的版本号被忽略', () => {
    expect(normalizeSettings({ schemaVersion: 99 }).schemaVersion).toBe(SETTINGS_SCHEMA_VERSION);
  });
});

describe('isHttpUrl / isCustomProviderId / hostProviderLabel', () => {
  it('只认 http 与 https 绝对地址', () => {
    expect(isHttpUrl('http://x.test')).toBe(true);
    expect(isHttpUrl('https://x.test/a?b=c')).toBe(true);
    expect(isHttpUrl('ftp://x.test')).toBe(false);
    expect(isHttpUrl('not-a-url')).toBe(false);
    expect(isHttpUrl('')).toBe(false);
  });

  it('自定义 id 的形状', () => {
    expect(isCustomProviderId('myapi')).toBe(true);
    expect(isCustomProviderId('a')).toBe(true);
    expect(isCustomProviderId('a_b-c9')).toBe(true);
    expect(isCustomProviderId('A')).toBe(false);
    expect(isCustomProviderId('')).toBe(false);
    expect(isCustomProviderId('a'.repeat(25))).toBe(false);
  });

  it('provider 标签就是 id 本身(不转大小写)', () => {
    expect(hostProviderLabel('binance')).toBe('binance');
    expect(hostProviderLabel('myapi')).toBe('myapi');
  });
});


describe('general / replay', () => {
  it('非法回放间隔回到出厂值,compact 只认布尔', () => {
    expect(normalizeSettings({ general: { compact: 'yes' } }).general).toEqual({ compact: false });
    expect(normalizeSettings({ replay: { intervalMs: 'x' } }).replay.intervalMs).toBe(1000);
    expect(normalizeSettings({ replay: { intervalMs: 99999 } }).replay.intervalMs).toBe(5000);
  });
});

describe('交易所 Key 派生的数据源', () => {
  const connection = {
    id: 'binance-live-abc123',
    exchange: 'binance',
    mode: 'live',
    label: '主账户',
    createdAt: 1,
    updatedAt: 2,
    apiKeyHint: '5678',
    proxy: { mode: 'custom', url: 'http://127.0.0.1:7891' },
    capabilities: [
      { id: 'spot-data', available: true, state: 'connected' },
      { id: 'futures-account', available: false, state: 'unauthorized', message: 'no permission' },
      { id: 'Bad Id', available: true },
    ],
    accountIds: ['binance-live-abc123-spot'],
    sourceIds: ['binance_spot_liveliveabc123'],
  };

  it('合法连接与派生源原样保留(能力 id 收敛)', () => {
    const settings = normalizeSettings({
      exchanges: [connection],
      exchangeSources: [{
        id: 'binance_spot_liveliveabc123',
        label: '主账户 · Spot',
        baseUrl: 'https://data-api.binance.vision',
        enabled: true,
        proxy: { mode: 'global', url: '' },
        connectionId: connection.id,
        market: 'spot',
      }],
    });
    expect(settings.exchanges).toHaveLength(1);
    expect(settings.exchanges[0]!.capabilities.map((capability) => capability.id))
      .toEqual(['spot-data', 'futures-account']);
    expect(settings.exchangeSources).toHaveLength(1);
    expect(isExchangeSource(settings, 'binance_spot_liveliveabc123')).toBe(true);
    expect(exchangeSourcesOf(settings, connection.id)).toHaveLength(1);
    expect(hostProviderOf(settings, 'binance_spot_liveliveabc123')?.id)
      .toBe('binance_spot_liveliveabc123');
  });

  it('缺 exchangeId（且没有旧 exchange 字段）的连接被丢弃，不猜 binance', () => {
    const settings = normalizeSettings({
      exchanges: [{
        id: 'mystery-live-abc123',
        mode: 'live',
        label: '不知道属于哪个交易所',
        createdAt: 1,
        updatedAt: 2,
        capabilities: [],
        accountIds: [],
        sourceIds: [],
      }],
    });
    expect(settings.exchanges).toEqual([]);
    // 旧文件只写 `exchange` 的那条路仍在：别名不是「缺失」。
    expect(normalizeSettings({ exchanges: [connection] }).exchanges[0]?.exchangeId).toBe('binance');
  });

  it('孤儿源 / 带连字符的源 id / 未知连接一律丢弃', () => {
    const settings = normalizeSettings({
      exchanges: [connection],
      exchangeSources: [
        { id: 'binance-spot-x', connectionId: connection.id, market: 'spot', baseUrl: 'https://x.test' },
        { id: 'binance_spot_orphan', connectionId: 'missing', market: 'spot', baseUrl: 'https://x.test' },
        { id: 'binance_spot_liveliveabc123', connectionId: connection.id, market: 'perp', baseUrl: 'https://x.test' },
      ],
    });
    expect(settings.exchangeSources).toHaveLength(1);
    expect(settings.exchangeSources[0]!.market).toBe('perp');
  });

  it('派生源的代理按源解析', () => {
    const settings = normalizeSettings({
      exchanges: [connection],
      exchangeSources: [{
        id: 'binance_spot_liveliveabc123',
        connectionId: connection.id,
        market: 'spot',
        baseUrl: 'https://data-api.binance.vision',
        enabled: true,
      }],
    });
    expect(providerProxyOf(settings, hostProviderOf(settings, 'binance_spot_liveliveabc123')!))
      .toEqual(settings.proxy);
  });
});
