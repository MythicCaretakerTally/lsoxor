// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 模板判定：显式 > match 链 > assetClass > venue 投影 > catalog > default。
 */

import { describe, expect, test, vi } from 'vitest';
import { resolveTemplate } from '../../src/client/instrument/resolution.ts';
import type {
  CatalogPort,
  InstrumentDetailTarget,
  InstrumentDetailTemplate,
  TemplateResolution,
  VenueInfoPort,
} from '../../src/client/instrument/types.ts';

function template(id: string, patch: Partial<InstrumentDetailTemplate> = {}): InstrumentDetailTemplate {
  return { id, title: id, defaults: { tabs: [] }, render: () => null, ...patch };
}

const TARGET: InstrumentDetailTarget = { venue: 'tencent', ticker: '000001' };

function base(patch: Partial<Parameters<typeof resolveTemplate>[0]> = {}) {
  return {
    target: TARGET,
    templates: [template('default')],
    timeoutMs: 50,
    cache: new Map(),
    ...patch,
  };
}

describe('resolveTemplate', () => {
  test('显式模板优先，即使不满足任何 match', async () => {
    const result = await resolveTemplate(base({
      explicit: 'index',
      templates: [template('default'), template('index')],
      target: { ...TARGET, assetClass: 'equity' },
    }));
    expect(result).toEqual({ id: 'index', resolvedBy: 'explicit' });
  });

  test('未注册的显式 id 继续走判定', async () => {
    const result = await resolveTemplate(base({ explicit: 'nope' }));
    expect(result).toEqual({ id: 'default', resolvedBy: 'default' });
  });

  test('match 链按 priority 降序；test=false 否决，undefined 弃权', async () => {
    const result = await resolveTemplate(base({
      target: { ...TARGET, assetClass: 'index' },
      templates: [
        template('default'),
        template('a:low', { match: { priority: 0, assetClasses: ['index'], test: () => undefined } }),
        template('a:veto', { match: { priority: 9, test: () => false } }),
        template('a:high', { match: { priority: 10, test: () => true } }),
      ],
    }));
    expect(result).toEqual({ id: 'a:high', resolvedBy: 'match', assetClass: 'index' });
  });

  test('assetClass 映射到内置模板', async () => {
    for (const [assetClass, id] of [
      ['equity', 'stock'],
      ['etf', 'etf'],
      ['index', 'index'],
    ] as const) {
      const result = await resolveTemplate(base({
        target: { ...TARGET, assetClass },
        templates: [template('default'), template('stock'), template('etf'), template('index')],
      }));
      expect(result).toEqual({ id, resolvedBy: 'assetClass', assetClass });
    }
  });

  test('crypto 的 spot / perp 按 market 区分', async () => {
    const templates = [template('default'), template('crypto-spot'), template('crypto-perp')];
    await expect(resolveTemplate(base({ target: { ...TARGET, assetClass: 'crypto', market: 'spot' }, templates })))
      .resolves.toEqual({ id: 'crypto-spot', resolvedBy: 'assetClass', assetClass: 'crypto' });
    await expect(resolveTemplate(base({ target: { ...TARGET, assetClass: 'crypto', market: 'linear-usdt' }, templates })))
      .resolves.toEqual({ id: 'crypto-perp', resolvedBy: 'assetClass', assetClass: 'crypto' });
  });

  test('同一标的的不同 market hint 不共用缓存', async () => {
    const cache = new Map<string, TemplateResolution>();
    const templates = [template('default'), template('crypto-spot'), template('crypto-perp')];
    await expect(resolveTemplate(base({ cache, target: { ...TARGET, assetClass: 'crypto', market: 'spot' }, templates })))
      .resolves.toEqual({ id: 'crypto-spot', resolvedBy: 'assetClass', assetClass: 'crypto' });
    await expect(resolveTemplate(base({ cache, target: { ...TARGET, assetClass: 'crypto', market: 'linear-usdt' }, templates })))
      .resolves.toEqual({ id: 'crypto-perp', resolvedBy: 'assetClass', assetClass: 'crypto' });
  });

  test('没有 target.assetClass 时走 venue 投影', async () => {
    const venueInfo = vi.fn(async () => ({ assetClass: 'etf' as const }));
    const result = await resolveTemplate(base({
      templates: [template('default'), template('etf')],
      venueInfo: { info: venueInfo },
    }));
    expect(result).toEqual({ id: 'etf', resolvedBy: 'venue', assetClass: 'etf' });
    expect(venueInfo).toHaveBeenCalledWith('tencent');
  });

  test('venue 没有答案时走 catalog', async () => {
    const catalog = vi.fn(async () => ({ assetClass: 'index' as const }));
    const result = await resolveTemplate(base({
      target: { ...TARGET, market: 'stock' },
      templates: [template('default'), template('index')],
      catalog: { symbol: catalog },
    }));
    expect(result).toEqual({ id: 'index', resolvedBy: 'assetClass', assetClass: 'index' });
    expect(catalog).toHaveBeenCalledWith('tencent', '000001', 'stock');
  });

  test('全部未知 → default', async () => {
    await expect(resolveTemplate(base())).resolves.toEqual({ id: 'default', resolvedBy: 'default' });
  });

  test('同一 venue:ticker 第二次判定命中缓存，不再调 venueInfo', async () => {
    const venueInfo = vi.fn(async () => ({ assetClass: 'etf' as const }));
    const cache = new Map();
    const templates = [template('default'), template('etf')];
    await resolveTemplate(base({ templates, venueInfo: { info: venueInfo }, cache }));
    await resolveTemplate(base({ templates, venueInfo: { info: venueInfo }, cache }));
    expect(venueInfo).toHaveBeenCalledTimes(1);
  });

  test('venue 投影超时不阻塞，按 default 落地', async () => {
    const venueInfo: VenueInfoPort = { info: () => new Promise(() => { /* 永不 resolve */ }) };
    const result = await resolveTemplate(base({ templates: [template('default')], venueInfo, timeoutMs: 5 }));
    expect(result).toEqual({ id: 'default', resolvedBy: 'default' });
  });
});
