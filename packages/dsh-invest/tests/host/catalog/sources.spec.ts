// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { classifyCatalogError, createCatalogSourceRegistry, catalogStatusOf } from '../../../src/host/catalog/sources.ts';
import { prepareCatalog } from '../../../src/host/catalog/merge.ts';
import { isCatalogBlockingError } from '../../../src/shared/invest/catalog.ts';
import type { CatalogRow } from '../../../src/shared/invest/catalog.ts';
import type { VenueManifest } from '../../../src/shared/invest/manifest.ts';
import { ALWAYS_OPEN_CALENDAR } from '../../../src/shared/lake/driver.ts';

function manifest(): VenueManifest {
  return {
    id: 'ccxt.okx',
    display: { zh: 'OKX', en: 'OKX' },
    assetClass: 'crypto',
    markets: [{
      family: 'spot',
      display: { zh: '现货', en: 'Spot' },
      symbols: ['BTC/USDT'],
    }],
    facets: {
      catalog: {
        caps: { names: true },
        list: async () => [{
          ticker: 'BTC/USDT',
          description: 'BTC / USDT',
          type: 'crypto',
          mintick: 0.1,
        }],
      },
      lake: {
        caps: { markets: ['spot'], kinds: ['trade'], weightPerMinute: 1, calendars: { spot: ALWAYS_OPEN_CALENDAR } },
        // 与币安同形：湖名录给上游写法，目录要的是规范标的。
        map: {
          venue: 'okx',
          marketType: 'spot',
          canonical: (symbol: string) => (symbol.toUpperCase() === 'BTCUSDT' ? 'BTC/USDT' : symbol),
        },
        create: () => [],
      },
    },
  } as VenueManifest;
}

describe('catalog source registry', () => {
  it('注册 provider 与 lake 两个源，并解码湖 ticker', async () => {
    const registry = createCatalogSourceRegistry({
      lakeIndex: async () => [{
        symbol: 'BTC%2FUSDT', marketType: 'spot', status: 'TRADING', tickSize: 0.01,
      }],
    });
    registry.register({ manifest: manifest(), marketKeys: ['spot'] });
    const slot = registry.slotFor('ccxt.okx', 'spot');
    expect(slot?.id).toBe('ccxt.okx:spot');
    const sources = registry.sources('ccxt.okx:spot');
    expect(sources.map((source) => source.id)).toEqual([
      'provider:ccxt.okx:spot', 'lake:ccxt.okx:spot',
    ]);

    const port = { fetchJson: async () => ({ status: 200, body: {} }) };
    const provider = sources[0]!;
    const providerRows: CatalogRow[] = [];
    for await (const page of (await provider.read({
      slot: slot!, port, signal: new AbortController().signal, now: 1,
    })).rows) providerRows.push(...page);
    expect(providerRows[0]).toMatchObject({
      ticker: 'BTC/USDT', market: 'spot', assetClass: 'crypto', base: 'BTC', quote: 'USDT',
    });

    const lake = sources[1]!;
    const lakeRows: CatalogRow[] = [];
    for await (const page of (await lake.read({
      slot: slot!, port, signal: new AbortController().signal, now: 1,
    })).rows) lakeRows.push(...page);
    expect(lakeRows[0]).toMatchObject({
      ticker: 'BTC/USDT', status: 'trading', mintick: 0.01,
    });
  });

  it('湖名录的上游写法折回规范 ticker，并与 provider 的行叠出显示名', async () => {
    const registry = createCatalogSourceRegistry({
      lakeIndex: async () => [{
        symbol: 'BTCUSDT', marketType: 'spot', status: 'TRADING', tickSize: 0.01,
      }],
    });
    registry.register({ manifest: manifest(), marketKeys: ['spot'] });
    const slot = registry.slotFor('ccxt.okx', 'spot')!;
    const sources = registry.sources(slot.id);
    const port = { fetchJson: async () => ({ status: 200, body: {} }) };

    const lakeRows: CatalogRow[] = [];
    for await (const page of (await sources[1]!.read({
      slot, port, signal: new AbortController().signal, now: 1,
    })).rows) lakeRows.push(...page);
    expect(lakeRows[0]).toMatchObject({
      ticker: 'BTC/USDT', market: 'spot', status: 'trading', mintick: 0.01,
    });

    const providerRows: CatalogRow[] = [];
    for await (const page of (await sources[0]!.read({
      slot, port, signal: new AbortController().signal, now: 1,
    })).rows) providerRows.push(...page);
    // 湖名录是主源；规整 ticker 之后，provider 的 description 才叠得上去。
    const merged = prepareCatalog(slot, [
      { source: 'lake:ccxt.okx:spot', asOf: 1, rows: lakeRows },
      { source: 'provider:ccxt.okx:spot', asOf: 1, rows: providerRows },
    ]);
    expect(merged.rows).toHaveLength(1);
    expect(merged.rows[0]).toMatchObject({
      ticker: 'BTC/USDT', description: 'BTC / USDT', status: 'trading',
    });
  });

  it('dispose 后清空', () => {
    const registry = createCatalogSourceRegistry();
    registry.register({ manifest: manifest(), marketKeys: ['spot'] });
    registry.dispose();
    expect(registry.slots()).toEqual([]);
    expect(registry.all()).toEqual([]);
  });

  it('状态词归一', () => {
    expect(catalogStatusOf('TRADING')).toBe('trading');
    expect(catalogStatusOf('BREAK')).toBe('halted');
    expect(catalogStatusOf('CLOSED')).toBe('delisted');
    expect(catalogStatusOf(undefined)).toBe('unknown');
  });
});

describe('classifyCatalogError', () => {
  it('provider 自带的 code 优先', () => {
    expect(classifyCatalogError(Object.assign(new Error('x'), { code: 'unconfigured' }))).toBe('unconfigured');
    expect(classifyCatalogError(Object.assign(new Error('x'), { code: 'not-covered' }))).toBe('not-covered');
  });

  it('HTTP 状态折成凭据/权限类', () => {
    expect(classifyCatalogError(Object.assign(new Error('x'), { status: 401 }))).toBe('unauthorized');
    expect(classifyCatalogError(Object.assign(new Error('x'), { status: 403 }))).toBe('forbidden');
    expect(classifyCatalogError(Object.assign(new Error('x'), { status: 402 }))).toBe('not-covered');
    expect(classifyCatalogError(Object.assign(new Error('x'), { status: 404 }))).toBe('not-covered');
    expect(classifyCatalogError(Object.assign(new Error('x'), { status: 429 }))).toBe('rate-limited');
  });

  it('provider 把 401 标成 upstream-error 时仍按状态码纠正', () => {
    expect(classifyCatalogError(Object.assign(new Error('认证失败(HTTP 401)'), {
      code: 'upstream-error', status: 401,
    }))).toBe('unauthorized');
  });

  it('没有状态码时按文案兜底', () => {
    expect(classifyCatalogError(new Error('缺少 API Key'))).toBe('unconfigured');
    expect(classifyCatalogError(new Error('未配置 Token'))).toBe('unconfigured');
    expect(classifyCatalogError(new Error('alpaca requires "apiKey" credential'))).toBe('unconfigured');
    expect(classifyCatalogError(new Error('AuthenticationError: invalid api key'))).toBe('unauthorized');
    expect(classifyCatalogError(new Error('认证失败：token 无效'))).toBe('unauthorized');
    expect(classifyCatalogError(new Error('当前订阅没有这个接口权限'))).toBe('forbidden');
    expect(classifyCatalogError(new Error('socket hang up'))).toBeUndefined();
  });

  it('Cloudflare 挑战页的 403 不算无权限', () => {
    const challenge = new Error('GET https://coinmate.io/api 403 <html><title>Just a moment...</title>');
    expect(classifyCatalogError(challenge)).toBeUndefined();
    expect(classifyCatalogError(Object.assign(challenge, { status: 403 }))).toBeUndefined();
  });

  it('bad-args 按具体码保留：上游契约变了，重试也不会好', () => {
    expect(classifyCatalogError(Object.assign(new Error('bad market'), { code: 'bad-args' }))).toBe('bad-args');
    expect(isCatalogBlockingError('bad-args')).toBe(true);
  });
});
