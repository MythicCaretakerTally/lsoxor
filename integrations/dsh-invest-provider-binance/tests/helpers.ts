// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { expect } from 'vitest';
import type { FetchJson } from 'dsh-invest';

/** 按 `URL.pathname` 查表的假出站面;`urls` 留下每次请求的完整 URL 供断言。 */
export type FakeHttp = FetchJson & { readonly urls: string[] };

/**
 * 造一个假 `FetchJson`。
 *
 * 只按 path 匹配:query 是驱动自己拼的,断言留在用例里,不参与路由 —— 否则每个
 * 翻页用例都得为 startTime 写一份新表。
 *
 * `statuses` 按 path 覆盖状态码,缺省仍是 200:非 2xx 用例必须能造出真状态码,
 * 否则「429 被当成空页」这类缺陷在测试里根本看不见。
 */
export function fakeHttp(
  routes: Readonly<Record<string, unknown>>,
  statuses: Readonly<Record<string, number>> = {},
): FakeHttp {
  const urls: string[] = [];
  const http = async (url: string) => {
    urls.push(url);
    const path = new URL(url).pathname;
    if (!(path in routes)) throw new Error(`fakeHttp: 没有为 ${path} 配置响应`);
    return { status: statuses[path] ?? 200, body: routes[path] };
  };
  return Object.assign(http, { urls }) as FakeHttp;
}

/** 执行面封闭码（与 `host/execution-error.ts` 的契约一致）。 */
export type ClosedExecutionCode = 'unauthorized' | 'not-covered' | 'rejected' | 'venue-error' | 'unknown';

/**
 * 断言一次**异步**执行失败：`error.code` 是封闭码，`message` 保留私有诊断串。
 *
 * 只断言 message 会放过「私有码直接当 code 抛出去」的缺陷 —— 执行面会把它当成
 * 未知码，UI 也就选不到正确的提示/动作。
 * @param promise - 被调用的执行器方法。
 * @param code - 期望的封闭码。
 * @param message - 期望的私有诊断串。
 */
export async function expectExecutionFailure(
  promise: Promise<unknown> | undefined,
  code: ClosedExecutionCode,
  message: string,
): Promise<void> {
  // 方法在 `TradingExecutor` 上是可选的：没实现时这里会清楚地失败，而不是静默跳过。
  expect(promise).toBeDefined();
  const error = await promise!.then(() => undefined, (reason: unknown) => reason);
  expect(error).toBeInstanceOf(Error);
  expect((error as { code?: unknown }).code).toBe(code);
  expect((error as Error).message).toBe(message);
}

/** 同步版本（本地模拟盘的 `restoreState` 之类）。 */
export function expectSyncExecutionFailure(
  run: () => unknown,
  code: ClosedExecutionCode,
  message: string,
): void {
  let error: unknown;
  try {
    run();
  } catch (reason) {
    error = reason;
  }
  expect(error).toBeInstanceOf(Error);
  expect((error as { code?: unknown }).code).toBe(code);
  expect((error as Error).message).toBe(message);
}
