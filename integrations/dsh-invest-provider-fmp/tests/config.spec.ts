/**
 * 入口配置:字段表、默认值、以及两种形态(Volatile 引用 / 普通值)的读取。
 *
 * `readConfig` 是运行期唯一读配置的地方;它读错的表现是「界面能改、请求还用旧值」,
 * 用例把两条路径都钉住。
 * @module tests/config
 */

import { describe, expect, it } from 'vitest';
import { Config, currentValue, readConfig, roleField, volatileField } from '../src/config.ts';
import { DEFAULT_API_KEY_ENV } from '../src/shared/descriptor.ts';

describe('Config', () => {
  it('三个字段都在,且都是 volatile(在线改不重挂)', () => {
    expect(Object.keys(Config.dict ?? {}).sort()).toEqual(['apiKey', 'apiKeyEnv', 'intraday']);
    for (const name of Object.keys(Config.dict ?? {})) {
      const field = (Config.dict as unknown as Record<string, { meta?: { volatile?: unknown } }>)[name];
      expect(field?.meta?.volatile, `${name} 应标 volatile`).toBe(true);
    }
  });

  it('role 标在了该标的字段上(secret / credential-ref)', () => {
    const dict = Config.dict as unknown as Record<string, { meta?: Record<string, unknown> }>;
    expect(dict['apiKey']?.meta?.['role']).toBe('secret');
    expect(dict['apiKeyEnv']?.meta?.['role']).toBe('credential-ref');
  });

  it('默认值:没有明文 Key、引用名是 FMP_API_KEY、盘中关', () => {
    const parsed = Config({}) as Record<string, unknown>;
    expect(currentValue(parsed['apiKey'])).toBe('');
    expect(currentValue(parsed['apiKeyEnv'])).toBe(DEFAULT_API_KEY_ENV);
    expect(currentValue(parsed['intraday'])).toBe(false);
  });

  it('没提供 .volatile()/.role() 的老 schemastery 上也原样返回', () => {
    const bare = { type: 'string' } as never;
    expect(volatileField(bare)).toBe(bare);
    expect(roleField(bare, 'secret')).toBe(bare);
  });
});

describe('readConfig', () => {
  it('Volatile 引用:读当前值而不是引用对象', () => {
    const parsed = Config({ apiKey: ' abc ', apiKeyEnv: 'MY_FMP_KEY', intraday: true }) as never;
    expect(readConfig(parsed)).toEqual({
      literalApiKey: 'abc',
      credentialRef: 'MY_FMP_KEY',
      intraday: true,
    });
  });

  it('普通值(未经过 schema)也认', () => {
    expect(readConfig({ apiKey: 'k', apiKeyEnv: '', intraday: 'yes' })).toEqual({
      literalApiKey: 'k',
      credentialRef: '',
      intraday: false,
    });
  });

  it('空配置:引用名退回默认值,明文 Key 缺席', () => {
    expect(readConfig(undefined)).toEqual({
      credentialRef: DEFAULT_API_KEY_ENV,
      intraday: false,
    });
  });

  it('只有显式 true 才打开盘中(字符串 yes 不算)', () => {
    expect(readConfig({ intraday: 'true' }).intraday).toBe(false);
    expect(readConfig({ intraday: true }).intraday).toBe(true);
  });

  it('读数抛错的引用降级成 undefined,不把整个插件带下去', () => {
    const broken = { get: () => { throw new Error('boom'); } };
    expect(currentValue(broken)).toBeUndefined();
    expect(readConfig({ apiKey: broken }).literalApiKey).toBeUndefined();
  });
});
