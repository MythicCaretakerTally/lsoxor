// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import type { ActionErrorCode, ActionResult } from 'dsh-invest';

type ExitName =
  | 'ok'
  | 'internal'
  | 'usage'
  | 'denied'
  | 'unknown'
  | 'unreachable'
  | 'auth'
  | 'incompatible'
  | 'notFound'
  | 'conflict';

/**
 * 进程退出码。取值是**对外契约**:脚本与 agent 靠它分支,所以改一个数字就是
 * 破坏性变更,不能随发布漂移。
 */
export const EXIT: Readonly<Record<ExitName, number>> = {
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
};

/**
 * wire 失败码到退出码。用 `Record<ActionErrorCode, number>` 而不是 `Partial`,
 * 是为了让核心新增一个码时**这里编译不过** —— 否则新码会静默落进「成功」。
 */
export const EXIT_BY_WIRE: Readonly<Record<ActionErrorCode, number>> = {
  'bad-args': EXIT.usage,
  'action-unknown': EXIT.notFound,
  'client-unavailable': EXIT.unreachable,
  'ui-not-ready': EXIT.unreachable,
  'unknown-path': EXIT.notFound,
  timeout: EXIT.unknown,
  'engine-missing': EXIT.notFound,
  'data-unavailable': EXIT.unreachable,
  'script-error': EXIT.denied,
  'strategy-in-use': EXIT.denied,
  'stale-revision': EXIT.conflict,
  superseded: EXIT.conflict,
  'blocked-session': EXIT.denied,
  'not-implemented': EXIT.notFound,
  'read-only': EXIT.denied,
};

/**
 * 业务拒绝的码不在上面那个封闭集合里(`not-operator`、`order-unknown`……),
 * 所以只能单独归类。`bad-args` 是**同一个词**但属于用法错误;`order-unknown`
 * 表示"下单结果未知",脚本该去查而不是重试,因此不算"被拒"。
 */
export function exitCodeOfNested(code: string): number {
  if (code === 'bad-args') return EXIT.usage;
  if (code === 'order-unknown') return EXIT.unknown;
  return EXIT.denied;
}

/**
 * 一次调用的三种结局。分开建模,是因为 wire 失败与业务拒绝**都**要让退出码非零,
 * 但两者能拿到的字段不同(前者有 `retryable`,后者没有)。
 */
export type OUTCOME =
  | { kind: 'ok'; result: unknown }
  | { kind: 'wire'; code: ActionErrorCode; message: string; retryable: boolean }
  | { kind: 'nested'; code: string; message: string };

/**
 * 从 `ActionResult` 判结局。**关键在嵌套那一支**:宿主动作成功返回的 `result`
 * 本身可能是一个业务拒绝(`trade.place` 回 `{ok:false, code:'not-operator'}`),
 * 把它当成功会让"订单被拒"以退出码 0 收场。
 */
export function outcomeOf(envelope: ActionResult): OUTCOME {
  if (!envelope.ok) {
    return {
      kind: 'wire',
      code: envelope.code,
      message: envelope.message,
      retryable: envelope.retryable,
    };
  }

  const nested = nestedRejectionOf(envelope.result);
  if (nested !== undefined) {
    return { kind: 'nested', code: nested.code, message: nested.message };
  }
  return { kind: 'ok', result: envelope.result };
}

/** 结局对应的退出码。 */
export function exitCodeOfOutcome(outcome: OUTCOME): number {
  switch (outcome.kind) {
    case 'ok':
      return EXIT.ok;
    case 'wire':
      // 运行期可能收到**更新的宿主**发来的码：映射表是编译期封闭集合，挡不住它。
      // 落回 internal 是刻意选的方向 —— 未知码绝不能变成 0（`process.exit(undefined)`
      // 会退出 0，那正是这个模块要防的 fail-open）。
      //
      // 必须用 `Object.hasOwn` 而不是 `??`：`'constructor'` / `'toString'` /
      // `'__proto__'` 会命中原型链，返回一个函数，而"退出码是函数"会让
      // `process.exitCode = fn` 抛 ERR_INVALID_ARG_TYPE。
      if (!Object.hasOwn(EXIT_BY_WIRE, outcome.code)) return EXIT.internal;
      return EXIT_BY_WIRE[outcome.code];
    case 'nested':
      return exitCodeOfNested(outcome.code);
  }
}

/**
 * 业务拒绝的判据只要求 `ok === false` 且 `code` 是字符串 —— 拒绝词表不归这里管,
 * 也不该管:核心不认识交易/回测的拒绝码,拿一份白名单只会让新码静默变成功。
 * `message` 缺失时按码补一句:失败必须有一行可读的话,空行会让 `--json` 之外
 * 的输出看起来像命令什么都没做。
 */
function nestedRejectionOf(value: unknown): { code: string; message: string } | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const candidate = value as { ok?: unknown; code?: unknown; message?: unknown };
  if (candidate.ok !== false) return undefined;
  if (typeof candidate.code !== 'string') return undefined;
  return {
    code: candidate.code,
    message:
      typeof candidate.message === 'string' && candidate.message !== ''
        ? candidate.message
        : `动作被拒绝（${candidate.code}）`,
  };
}
