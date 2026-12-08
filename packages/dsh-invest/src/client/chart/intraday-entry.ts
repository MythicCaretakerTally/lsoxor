// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 分时入口的宿主表：哪个 workspace host 支持分时、以及入口事件。
 *
 * 动作的 `when` 不能从 `ctx.symbol` 里恢复 venue（那是在解析 instrument 串），
 * 所以每个容器在自己的 subject/元数据变化时把结论写进这张表，`when` 只查表。
 *
 * @module dsh-invest/client/chart/intraday-entry
 */

import type { IntradaySubject } from '../../shared/invest/intraday.ts';
import type { VenueClock } from '../../shared/venue-clock.ts';

const SUPPORT = new WeakMap<HTMLElement, boolean>();
interface IntradayHostContext {
  readonly subject: IntradaySubject;
  readonly clock?: VenueClock;
  /** 分时进入/退出时隐藏/恢复原生 OHLC 状态行。 */
  setStatuslineOhlc?(visible: boolean): void;
  /** 分时进入/退出时锁住/恢复图表的平移、缩放与触摸滑动。 */
  setInteractionLock?(locked: boolean): void;
}

const CONTEXT = new WeakMap<HTMLElement, IntradayHostContext>();

/**
 * 写一个 host 的支持状态。
 * @param host - workspace 根元素。
 * @param supported - 有真实交易时段且支持 1m。
 */
export function setIntradaySupport(host: HTMLElement | undefined, supported: boolean): void {
  if (host !== undefined) SUPPORT.set(host, supported);
}

/**
 * 查一个 host 的支持状态。
 * @param host - 动作拿到的 `ctx.host`。
 * @returns 明确支持才 true；未知按 false（fail closed）。
 */
export function hostSupportsIntraday(host: Element | undefined): boolean {
  return host instanceof HTMLElement && SUPPORT.get(host) === true;
}

/** 写一个 host 的分时上下文（subject + venue clock），供动作取昨收。 */
export function setIntradayContext(
  host: HTMLElement | undefined,
  context: IntradayHostContext | undefined,
): void {
  if (host === undefined) return;
  if (context === undefined) CONTEXT.delete(host);
  else CONTEXT.set(host, context);
}

/** 读一个 host 的分时上下文；动作不解析 instrument 串。 */
export function intradayContextOf(host: Element | undefined): IntradayHostContext | undefined {
  return host instanceof HTMLElement ? CONTEXT.get(host) : undefined;
}
