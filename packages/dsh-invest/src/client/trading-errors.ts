// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 交易错误码 → 界面文案。
 *
 * host 的动作名是稳定的机器契约(`approval-rejected` / `session-active` / `slug-taken`…),
 * 界面不能把它们原样丢给用户。Executor Session 页与运行弹窗都要用同一张表:两处各译一半,同一个
 * 错误就会在两个入口显示成两种东西。
 *
 * @module dsh-invest/client/trading-errors
 */

import { DEFAULT_LOCALE, resolveText, type LocalizedText } from '../shared/locale.ts';
import type { Translate } from './i18n.ts';

/** 不经过字典的通用兜底文案（封闭码不属于任何交易所，也不该为它扩字典）。 */
const GENERIC_TEXT: Record<string, LocalizedText> = {
  'unauthorized': { zh: '该账户未授权：缺少 API 密钥或权限不足。', en: 'That account is unauthorized: missing API key or insufficient permission.' },
  'venue-error': { zh: '交易所返回错误，稍后再试。', en: 'The venue returned an error; try again later.' },
  'not-covered': { zh: '这个标的或市场不在当前数据源覆盖范围内。', en: 'This instrument or market is not covered by the current source.' },
};

/** host 错误码 → 字典 key。 */
export const ERROR_KEYS: Record<string, string> = {
  'session-active': 'trading.error.sessionActive',
  'position-open': 'trading.error.positionOpen',
  'attach the strategy to this session first': 'trading.error.strategyUnattached',
  'strategy-unattached': 'trading.error.strategyUnattached',
  'kill switch is latched': 'trading.error.killLatched',
  'session-not-startable': 'trading.error.sessionTerminal',
  'session-not-running': 'trading.error.sessionNotRunning',
  'insufficient-position': 'trading.error.insufficientPosition',
  'insufficient-funds': 'trading.error.insufficientFunds',
  'instrument-not-tradable': 'trading.error.instrumentNotTradable',
  'executor-missing': 'trading.error.executorMissing',
  'stale-revision': 'trading.error.staleRevision',
  // 交易所无关的封闭码：provider 把「缺密钥 / 拒单 / 上游错误」折成这三类。
  'rejected': 'trading.error.orderNotFilled',
  'approval-rejected': 'trading.error.approvalRejected',
  'slug-taken': 'trading.error.slugTaken',
  'account-not-in-strategy': 'trading.error.accountNotInStrategy',
  'strategy-has-sessions': 'trading.error.strategyHasExecutorSessions',
  'max-order-notional': 'trading.error.maxOrder',
  'max-daily-notional': 'trading.error.maxDailyNotional',
  'max-daily-orders': 'trading.error.maxDailyOrders',
  'max-position-notional': 'trading.error.maxPosition',
  'max-daily-loss': 'trading.error.maxDailyLoss',
  'max-drawdown': 'trading.error.maxDrawdown',
  'consecutive-losses': 'trading.error.consecutiveLosses',
  'symbol-not-allowed': 'trading.error.symbolNotAllowed',
  'risk-rule-missing': 'trading.error.riskPolicyMissing',
  // A 股/ETF 现金账户：整手、T+1、涨跌停与交易时段。
  'order-lot-size': 'trading.error.lotSize',
  't1-not-sellable': 'trading.error.t1',
  'market-closed': 'trading.error.marketClosed',
  'no-recent-trade': 'trading.error.noRecentTrade',
  'price-cage-exceeded': 'trading.error.priceCage',
  'price-limit-exceeded': 'trading.error.priceLimit',
  'limit-up-locked': 'trading.error.limitUpLocked',
  'limit-down-locked': 'trading.error.limitDownLocked',
  'history-not-installed': 'trading.error.noBar',
  'unsupported-order-type': 'trading.error.unsupportedOrderType',
};

/**
 * 把一次失败折成一句可读的话。
 *
 * 表里没有的错误保留原文:猜一句「操作失败」会把实际的诊断信息埋掉。
 * @param error - 抛出的值(Error 或字符串)。
 * @param t - 翻译函数。
 * @returns 已翻译的错误码,或原文。
 */
export function messageOf(error: unknown, t: Translate): string {
  const raw = error instanceof Error ? error.message : String(error);
  /*
   * 稳定的是 `code`,不是句子:host 可能把 message 写成一句人类可读的话,而 code
   * 仍是 ERROR_KEYS 里的动作名。两者都在时优先 code,否则同一类错误会因为文案
   * 改动而突然不再翻译。
   */
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined;
  /*
   * code 可能是一个**新**动作名(比表更新):此时不能拿「有 code」当「已翻译」,
   * 要继续用 message 走同一张表 —— host 的 kill-switch 码不在表里,但它的 message
   * `kill switch is latched` 在,丢掉这层回退就会把英文原文漏到界面上。
   */
  const coded = typeof code === 'string' && code !== '' ? ERROR_KEYS[code] : undefined;
  const key = coded ?? ERROR_KEYS[raw.trim()];
  if (key !== undefined) return t(key);
  /*
   * provider 的拒单消息常是 `market-closed: next open …` / `order-lot-size` 这类
   * 「码: 附注」形状。码在表里就译码，附注里的时刻留给需要的人读原文。
   */
  const prefix = /^([a-z][a-z0-9-]*):/u.exec(raw.trim())?.[1];
  const prefixed = prefix === undefined ? undefined : ERROR_KEYS[prefix];
  if (prefixed !== undefined) return t(prefixed);
  // 封闭码的通用文案不依赖字典：字典加键是另一条改动线，而这是交易所无关的兜底。
  const generic = typeof code === 'string' && code !== '' ? GENERIC_TEXT[code] : undefined;
  return generic === undefined ? raw : resolveText(generic, t.locale ?? DEFAULT_LOCALE);
}
