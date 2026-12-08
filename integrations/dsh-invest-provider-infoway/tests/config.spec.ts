// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 插件设置:默认值、夹取,以及 `.volatile()` 引用与普通值两条读取路径。
 */

import { describe, expect, it } from 'vitest';
import { Config, readConfig } from '../src/config.ts';
import { DEFAULT_CATALOG_TTL_MINUTES, DEFAULT_REQUEST_INTERVAL_MS, KEY_REF } from '../src/shared/descriptor.ts';

/** 一个 cosmokit 风格的 volatile 引用。 */
function volatile<T>(get: () => T): { get(): T } {
  return { get };
}

describe('plugin settings', () => {
  it('缺省值:默认引用名、120ms、6 小时', () => {
    const settings = readConfig(undefined);
    expect(settings).toEqual({
      credentialRef: KEY_REF,
      requestIntervalMs: DEFAULT_REQUEST_INTERVAL_MS,
      catalogTtlMinutes: DEFAULT_CATALOG_TTL_MINUTES,
    });
    expect(KEY_REF).toBe('INFOWAY_API_KEY');
  });

  it('volatile 引用每次读当前值(在线改设置不需要重启)', () => {
    let interval = 120;
    const config = {
      apiKeyEnv: volatile(() => 'MY_INFOWAY_KEY'),
      requestIntervalMs: volatile(() => interval),
      catalogTtlMinutes: volatile(() => 30),
    };
    expect(readConfig(config)).toMatchObject({ credentialRef: 'MY_INFOWAY_KEY', requestIntervalMs: 120, catalogTtlMinutes: 30 });
    interval = 1100;
    expect(readConfig(config).requestIntervalMs).toBe(1100);
  });

  it('夹到合理区间:间隔 0–5000ms、缓存 0–10080 分钟', () => {
    expect(readConfig({ requestIntervalMs: -5 }).requestIntervalMs).toBe(0);
    expect(readConfig({ requestIntervalMs: 999_999 }).requestIntervalMs).toBe(5_000);
    expect(readConfig({ requestIntervalMs: 1100.4 }).requestIntervalMs).toBe(1_100);
    expect(readConfig({ catalogTtlMinutes: -1 }).catalogTtlMinutes).toBe(0);
    expect(readConfig({ catalogTtlMinutes: 99_999 }).catalogTtlMinutes).toBe(10_080);
  });

  it('坏值降级成默认,而不是让插件加载失败', () => {
    expect(readConfig({ requestIntervalMs: 'nope' }).requestIntervalMs).toBe(120);
    expect(readConfig({ catalogTtlMinutes: null }).catalogTtlMinutes).toBe(360);
    expect(readConfig({ apiKeyEnv: '   ' }).credentialRef).toBe(KEY_REF);
  });

  it('schema 只暴露这三个字段(API Key 走凭据域,不进 profile 明文)', () => {
    const parse = Config as unknown as (value: unknown) => Record<string, unknown>;
    const parsed = parse({});
    expect(Object.keys(parsed).sort()).toEqual([
      'apiKeyEnv',
      'catalogTtlMinutes',
      'requestIntervalMs',
    ]);
  });
});
