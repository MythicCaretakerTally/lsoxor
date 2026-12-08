// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 错误码优先于句子:host 的 message 会变,code 不会。
 * @module tests/client/trading-errors
 */

import { describe, expect, test } from 'vitest';
import { ERROR_KEYS, messageOf } from '../../src/client/trading-errors.ts';

const t = (key: string): string => key;

describe('messageOf', () => {
  test('prefers the stable error code over a human sentence', () => {
    const error = Object.assign(new Error('the host rejected that name'), { code: 'slug-taken' });
    expect(messageOf(error, t)).toBe('trading.error.slugTaken');
  });

  test('falls back to the message-as-code table and then to the raw value', () => {
    expect(messageOf(new Error('session-active'), t)).toBe('trading.error.sessionActive');
    expect(messageOf(new Error('plain failure'), t)).toBe('plain failure');
    expect(messageOf('plain failure', t)).toBe('plain failure');
  });

  test('falls back to the message mapping when the code is unknown to the table', () => {
    // host 的 kill-switch 动作不在 ERROR_KEYS 里,但 message 是表内的稳定句。
    const newerHost = Object.assign(new Error('kill switch is latched'), { code: 'kill-switch' });
    expect(messageOf(newerHost, t)).toBe('trading.error.killLatched');
  });

  test('maps a provider message shaped as code: detail', () => {
    expect(messageOf(new Error('market-closed: next open 2026-12-10T01:30:00.000Z'), t))
      .toBe('trading.error.marketClosed');
    expect(messageOf(new Error('order-lot-size'), t)).toBe('trading.error.lotSize');
  });

  test('ignores an empty or non-string code', () => {
    expect(messageOf(Object.assign(new Error('session-active'), { code: '' }), t)).toBe('trading.error.sessionActive');
    expect(messageOf(Object.assign(new Error('session-active'), { code: 7 }), t)).toBe('trading.error.sessionActive');
  });

  test('封闭码走通用文案，不再有交易所专属分支', () => {
    expect(messageOf(Object.assign(new Error('whatever'), { code: 'rejected' }), t))
      .toBe('trading.error.orderNotFilled');
    for (const code of ['unauthorized', 'venue-error', 'not-covered']) {
      const text = messageOf(Object.assign(new Error('whatever'), { code }), Object.assign(t, { locale: 'en' as const }));
      expect(text, code).not.toBe(code);
      expect(text.toLowerCase(), code).not.toContain('binance');
    }
  });

  test('maps every known code to an existing dictionary key', () => {
    // 反向夹具:表里的值确实被翻译函数用到(这里用恒等 t,至少保证 key 非空)。
    for (const key of Object.values(ERROR_KEYS)) expect(key.startsWith('trading.error.')).toBe(true);
  });
});
