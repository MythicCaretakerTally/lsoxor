// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * logger 面与安全序列化。
 *
 * 这些断言钉住的是**跨边界的三件事**:宿主 logger 的形状探测、文件/上报前的
 * 脱敏与截断、以及 `Logger.format` 的占位符语义。任何一条失效都不会让构建失败,
 * 只会在真实日志里留下秘密或一串 `undefined`。
 * @module tests/shared/log
 */

import { describe, expect, test, vi } from 'vitest';
import {
  createLogger,
  formatArgs,
  loggerSourceOf,
  MAX_RECORD_CHARS,
  redactString,
  redactValue,
  serializeValue,
} from '../../src/shared/log.ts';

/** 记录一次调用的假 logger。 */
function recordingSource(): {
  source: {
    (name?: string): Record<'error' | 'warn' | 'info' | 'debug', (...args: unknown[]) => void>;
    calls: Array<{ name: string; level: string; args: unknown[] }>;
  };
} {
  const calls: Array<{ name: string; level: string; args: unknown[] }> = [];
  const source = Object.assign(
    (name?: string) => {
      const make = (level: string) => (...args: unknown[]) => {
        calls.push({ name: name ?? '', level, args });
      };
      return { error: make('error'), warn: make('warn'), info: make('info'), debug: make('debug') };
    },
    { calls },
  );
  return { source };
}

describe('createLogger', () => {
  test('把名字与参数原样交给宿主 logger', () => {
    const { source } = recordingSource();
    const log = createLogger(source, 'dsh-invest/lake');
    log.warn('sweep %s failed', 'binance');

    expect(source.calls).toEqual([
      { name: 'dsh-invest/lake', level: 'warn', args: ['sweep %s failed', 'binance'] },
    ]);
    expect(log.name).toBe('dsh-invest/lake');
  });

  test('没有 logger 服务时退回 console,不把异常抛给调用点', () => {
    // 只静音预期噪声:日志文案不是行为契约(见 AGENTS.md 的测试约定)。
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => { /* 静音 */ });
    try {
      expect(() => createLogger(undefined, 'dsh-invest').warn('存储不可用 %s', '只读')).not.toThrow();
    } finally {
      warn.mockRestore();
    }
  });

  test('服务可调用但抛错时退回 console,不把异常抛给调用点', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => { /* 静音 */ });
    try {
      const source = () => {
        throw new Error('service unavailable');
      };
      expect(() => createLogger(source, 'dsh-invest').warn('兜底')).not.toThrow();
    } finally {
      warn.mockRestore();
    }
  });

  test('不可调用、但四个方法齐全的 holder 也能用', () => {
    const calls: unknown[][] = [];
    const holder = {
      error() { /* 不用 */ },
      warn(...args: unknown[]) { calls.push(args); },
      info() { /* 不用 */ },
      debug() { /* 不用 */ },
    };
    createLogger(holder, 'dsh-invest').warn('hello', 1);
    expect(calls).toEqual([['hello', 1]]);
  });
});

describe('loggerSourceOf', () => {
  test('可调用值当服务;普通对象没有四个方法时返回 undefined', () => {
    expect(loggerSourceOf(() => undefined)).toBeTypeOf('function');
    expect(loggerSourceOf({})).toBeUndefined();
    expect(loggerSourceOf(null)).toBeUndefined();
  });
});

describe('formatArgs', () => {
  test('支持 %s/%d/%i/%f/%o 与 %%', () => {
    expect(formatArgs(['a %s b', 'x'])).toBe('a x b');
    expect(formatArgs(['%d', 1.9])).toBe('1');
    expect(formatArgs(['%i', -1.9])).toBe('-1');
    expect(formatArgs(['%f', 2.5])).toBe('2.5');
    expect(formatArgs(['%%'])).toBe('%');
    expect(formatArgs(['%o', { a: 1 }])).toBe('{"a":1}');
  });

  test('首参是 Error 时取 stack/message', () => {
    const error = new Error('boom');
    error.stack = 'at boom';
    expect(formatArgs([error])).toBe('at boom');
    expect(formatArgs([error, 'retry'])).toBe('at boom retry');
  });

  test('非字符串首参与多余参数被渲染出来', () => {
    expect(formatArgs([{ a: 1 }, 2])).toBe('{"a":1} 2');
  });

  test('记录长度有上限', () => {
    const text = formatArgs(['x'.repeat(MAX_RECORD_CHARS + 100)]);
    expect(text.length).toBe(MAX_RECORD_CHARS + 3);
    expect(text.endsWith('...')).toBe(true);
  });
});

describe('脱敏与序列化', () => {
  test('敏感键名被替换为 [redacted]', () => {
    expect(redactValue({
      token: 'abc',
      apiKey: 'k',
      authorization: 'Bearer x',
      nested: { password: 'p', keep: 1 },
      cookie: 'c',
    })).toEqual({
      token: '[redacted]',
      apiKey: '[redacted]',
      authorization: '[redacted]',
      nested: { password: '[redacted]', keep: 1 },
      cookie: '[redacted]',
    });
  });

  test('Bearer 与 URL query 里的秘密被抹掉', () => {
    expect(redactString('Authorization: Bearer abc.def-123')).toBe('Authorization: Bearer [redacted]');
    expect(redactString('http://x/y?token=abc&symbol=BTC')).toBe('http://x/y?token=[redacted]&symbol=BTC');
    expect(redactString('https://x?api_key=k&a=1')).toBe('https://x?api_key=[redacted]&a=1');
  });

  test('循环引用是 [circular],重复引用不是', () => {
    const shared = { a: 1 };
    expect(redactValue({ left: shared, right: shared })).toEqual({
      left: { a: 1 },
      right: { a: 1 },
    });
    const loop: Record<string, unknown> = {};
    loop['self'] = loop;
    expect(redactValue(loop)).toEqual({ self: '[circular]' });
  });

  test('Error/Date/Map/Set/bigint 都可 JSON 化', () => {
    expect(redactValue(new Error('boom'))).toEqual({ name: 'Error', message: 'boom' });
    expect(redactValue(new Date('2026-01-02T03:04:05Z'))).toBe('2026-01-02T03:04:05.000Z');
    expect(redactValue(new Map([['a', 1]]))).toEqual([['a', 1]]);
    expect(redactValue(new Set(['a']))).toEqual(['a']);
    expect(redactValue(10n)).toBe('10n');
  });

  test('单串与记录都有上限', () => {
    const redacted = redactString('x'.repeat(5000)) as string;
    expect(redacted.length).toBeLessThanOrEqual(2048 + 3);
    const serialized = serializeValue({ a: 'x'.repeat(5000) }) as { a: string };
    expect(serialized.a.length).toBeLessThanOrEqual(2048 + 3);
  });
});
