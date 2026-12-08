import { describe, expect, it } from 'vitest';

import {
  EXIT,
  EXIT_BY_WIRE,
  exitCodeOfNested,
  exitCodeOfOutcome,
  outcomeOf,
  type OUTCOME,
} from '../src/exit.ts';

describe('EXIT', () => {
  it('十个退出码是固定值', () => {
    expect(EXIT).toEqual({
      ok: 0,
      internal: 1,
      usage: 2,
      denied: 3,
      unknown: 4,
      unreachable: 5,
      auth: 6,
      incompatible: 7,
      notFound: 8,
      conflict: 9,
    });
  });
});

describe('EXIT_BY_WIRE', () => {
  it('封闭集合里每个码都有映射（漏一个就是编译期错误）', () => {
    expect(EXIT_BY_WIRE).toEqual({
      'bad-args': 2,
      'action-unknown': 8,
      'client-unavailable': 5,
      'ui-not-ready': 5,
      'unknown-path': 8,
      timeout: 4,
      'engine-missing': 8,
      'data-unavailable': 5,
      'script-error': 3,
      'strategy-in-use': 3,
      'stale-revision': 9,
      superseded: 9,
      'blocked-session': 3,
      'not-implemented': 8,
      'read-only': 3,
    });
  });

  it('抽查几个代表码', () => {
    expect(EXIT_BY_WIRE['bad-args']).toBe(2);
    expect(EXIT_BY_WIRE['timeout']).toBe(4);
    expect(EXIT_BY_WIRE['script-error']).toBe(3);
    expect(EXIT_BY_WIRE['stale-revision']).toBe(9);
    expect(EXIT_BY_WIRE['read-only']).toBe(3);
  });
});

describe('exitCodeOfNested', () => {
  it('order-unknown 是"状态未知"，不是"被拒"', () => {
    expect(exitCodeOfNested('order-unknown')).toBe(4);
    expect(exitCodeOfNested('bad-args')).toBe(2);
    expect(exitCodeOfNested('anything-else')).toBe(3);
  });
});

describe('outcomeOf', () => {
  it('结果里的 ok:false 不算成功', () => {
    const out = outcomeOf({
      ok: true,
      result: { ok: false, code: 'not-operator', message: '别人的 Executor Session' },
    });
    expect(out).toEqual({ kind: 'nested', code: 'not-operator', message: '别人的 Executor Session' });
    expect(exitCodeOfOutcome(out)).toBe(3);
  });

  it('正常的 {ok:true} 业务结果仍是成功', () => {
    const out = outcomeOf({ ok: true, result: { ok: true, value: 1 } });
    expect(out.kind).toBe('ok');
    expect(exitCodeOfOutcome(out)).toBe(0);
  });

  it('非对象结果与 null 不会被当成业务拒绝', () => {
    expect(outcomeOf({ ok: true, result: 42 })).toEqual({ kind: 'ok', result: 42 });
    expect(outcomeOf({ ok: true, result: null })).toEqual({ kind: 'ok', result: null });
    expect(outcomeOf({ ok: true, result: undefined })).toEqual({ kind: 'ok', result: undefined });
  });

  it('code 不是字符串的业务拒绝仍是成功包装', () => {
    expect(outcomeOf({ ok: true, result: { ok: false, code: 42 } }).kind).toBe('ok');
  });

  it('wire 失败保留码、消息与可重试性', () => {
    const out = outcomeOf({
      ok: false,
      code: 'ui-not-ready',
      message: '页面还没就绪',
      retryable: true,
    });
    expect(out).toEqual({
      kind: 'wire',
      code: 'ui-not-ready',
      message: '页面还没就绪',
      retryable: true,
    });
    expect(exitCodeOfOutcome(out)).toBe(5);
  });

  it('wire 失败按映射表落到退出码', () => {
    expect(
      exitCodeOfOutcome(
        outcomeOf({ ok: false, code: 'bad-args', message: '参数不对', retryable: false }),
      ),
    ).toBe(2);
    expect(
      exitCodeOfOutcome(
        outcomeOf({ ok: false, code: 'stale-revision', message: '版本过期', retryable: false }),
      ),
    ).toBe(9);
    expect(
      exitCodeOfOutcome(
        outcomeOf({ ok: false, code: 'engine-missing', message: '没有引擎', retryable: false }),
      ),
    ).toBe(8);
  });

  it('映射表里没有的码回 internal（1），不是 undefined（那会 process.exit(undefined) → 0）', () => {
    // 运行期收到一个更新的宿主发来的新码：不能 fail-open 成成功。
    const unknown = {
      kind: 'wire',
      code: 'from-a-newer-host' as never,
      message: '新码',
      retryable: false,
    } satisfies OUTCOME;
    expect(exitCodeOfOutcome(unknown)).toBe(EXIT.internal);
  });

  it('原型链上的名字不算映射码（?? 挡不住它们，必须 hasOwn）', () => {
    // `EXIT_BY_WIRE['constructor']` 命中的是 Object.prototype，返回的是函数；
    // 函数退出码会让 `process.exitCode = fn` 抛 ERR_INVALID_ARG_TYPE。
    for (const code of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      const outcome = {
        kind: 'wire',
        code: code as never,
        message: '原型链',
        retryable: false,
      } satisfies OUTCOME;
      expect(exitCodeOfOutcome(outcome)).toBe(EXIT.internal);
    }
  });
});

describe('嵌套拒绝的 message 兜底', () => {
  it('没有 message 时按码补一句，而不是空行', () => {
    const out = outcomeOf({ ok: true, result: { ok: false, code: 'not-operator' } });
    expect(out).toEqual({
      kind: 'nested',
      code: 'not-operator',
      message: '动作被拒绝（not-operator）',
    });
    expect(exitCodeOfOutcome(out)).toBe(3);
  });

  it('message 是空串时同样兜底', () => {
    const out = outcomeOf({ ok: true, result: { ok: false, code: 'read-only', message: '' } });
    expect(out).toMatchObject({ kind: 'nested', message: '动作被拒绝（read-only）' });
  });
});
