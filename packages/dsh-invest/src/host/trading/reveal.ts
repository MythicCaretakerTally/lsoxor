/**
 * 从「创建执行会话」的结果里读出该自动展示哪一页。
 *
 * 创建成功之后，用户最想看到的就是这个会话本身 —— 让 agent 再调一次导航、或者让
 * 用户自己去列表里点，都是把一件已经确定的事重新问一遍。所以 `session.create` /
 * `executor.create` 声明 `reveal`,由代理在成功后推一条前端 `view` 帧。
 *
 * 两种创建入口的结果形状不同（JSONL 服务回 `executorSessionId`,旧动作回 `id`），
 * 这里只认这两个键;回测（旧 `ExecutorSession`）没有整页、也不该把窗口翻走，所以
 * 明确跳过 `execution.kind === 'backtest'`。
 *
 * @module dsh-invest/host/trading/reveal
 */

import type { ViewRequest } from '../../shared/actions.ts';
import { EXECUTOR_SESSION_PAGE } from '../../shared/pages.ts';

/**
 * 读一个非空字符串字段。
 * @param value - 待检查的值。
 * @returns 非空字符串;否则 undefined。
 */
function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

/**
 * 创建执行会话的动作成功后，应该自动展示的整页。
 *
 * 返回 `undefined` 的三种情况都表示「没有可展示的整页」:结果不是对象、没有会话 id、
 * 或者这是回测（旧 runtime 的 `ExecutorSession`,它只有底页结果、没有 JSONL 整页）。
 * @param result - `session.create` / `executor.create` 的成功结果。
 * @returns 前端视图请求;不该自动打开时 undefined。
 */
export function executorSessionViewOf(result: unknown): ViewRequest | undefined {
  if (typeof result !== 'object' || result === null || Array.isArray(result)) return undefined;
  const record = result as Record<string, unknown>;
  // `ok: false` 是「动作跑成了、但没连上/没停成」：这时翻走窗口只会把人带到一张旧页面上。
  if (record['ok'] === false) return undefined;
  const execution = record['execution'];
  if (typeof execution === 'object' && execution !== null && !Array.isArray(execution)) {
    if ((execution as Record<string, unknown>)['kind'] === 'backtest') return undefined;
  }
  const executorSessionId = textOf(record['executorSessionId']) ?? textOf(record['id']);
  if (executorSessionId === undefined) return undefined;
  const title = textOf(record['title']) ?? textOf(record['name']);
  return {
    kind: EXECUTOR_SESSION_PAGE,
    params: { executorSessionId },
    ...(title === undefined ? {} : { title }),
  };
}
