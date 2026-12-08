// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 设置变更只产出字段名、不产出值:代理地址、交易所连接这些一旦进遥测就收不回来。
 * @module tests/shared/settings-diff
 */

import { describe, expect, it } from 'vitest';
import { changedSettingFields } from '../../src/shared/settings-diff.ts';
import { DEFAULT_SETTINGS, type InvestSettings } from '../../src/shared/settings.ts';

/** 一份可改的设置。 */
function make(patch: Partial<InvestSettings> = {}): InvestSettings {
  return structuredClone({ ...DEFAULT_SETTINGS, ...patch });
}

describe('设置变更', () => {
  it('没有变化时为空', () => {
    expect(changedSettingFields(make(), make())).toEqual([]);
  });

  it('只报字段名,不报值', () => {
    const before = make();
    const after = make({ proxy: { enabled: true, url: 'http://127.0.0.1:7891' } });
    const fields = changedSettingFields(before, after);
    expect(fields).toContain('proxy.enabled');
    expect(fields).toContain('proxy.url');
    // 值不出现在字段名里。
    expect(fields.join('|')).not.toContain('127.0.0.1');
    expect(fields.join('|')).not.toContain('http');
  });

  it('内置源按 id 报字段', () => {
    const builtin = {
      id: 'binance',
      label: 'Binance',
      baseUrl: 'https://api.binance.com',
      enabled: true,
      proxy: { mode: 'global' as const, url: '' },
    };
    const before = make({ builtins: [builtin] });
    const after = make({ builtins: [{ ...builtin, enabled: false }] });
    expect(changedSettingFields(before, after)).toEqual(['builtins.binance.enabled']);
  });

  it('自定义源只给聚合项(用户起的 id 不进字段名)', () => {
    const custom = {
      id: 'my-own-source',
      label: 'Mine',
      urlTemplate: 'https://example.test/{symbol}',
      enabled: true,
      proxy: { mode: 'global' as const, url: '' },
    };
    const added = changedSettingFields(make(), make({ custom: [custom] }));
    expect(added).toEqual(['custom.added']);
    expect(added.join('|')).not.toContain('my-own-source');

    const removed = changedSettingFields(make({ custom: [custom] }), make());
    expect(removed).toEqual(['custom.removed']);
  });

  it('交易所连接只报聚合项', () => {
    const connection = {
      id: 'conn-1',
      exchangeId: 'binance',
      mode: 'live' as const,
      label: '主账户',
      createdAt: 1,
      updatedAt: 1,
      proxy: { mode: 'global' as const, url: '' },
      capabilities: [],
      accountIds: [],
      sourceIds: [],
    };
    expect(changedSettingFields(make(), make({ exchanges: [connection] }))).toEqual(['exchanges.changed']);
    expect(changedSettingFields(make({ exchanges: [connection] }), make())).toEqual(['exchanges.changed']);
  });

  it('回放与通用偏好逐项报', () => {
    const before = make();
    const after = make({ replay: { ...DEFAULT_SETTINGS.replay, autoPlay: true }, general: { compact: true } });
    expect(changedSettingFields(before, after).sort()).toEqual(['general.compact', 'replay.autoPlay']);
  });
});
