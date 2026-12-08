/**
 * 交易页共用的数值格式化与 tone 判定。
 *
 * 为什么固定两位小数:同一个数字会同时出现在列表、详情、Executor Session 页与订单摘要里,
 * 而 `Intl` 的默认写法是「有多少写多少」——`$200.00` 变成 `$200`、`$0.00` 变成
 * `$0`,同一个权益在两张表里长得不一样。设计稿的金额一律两位小数,这里照办。
 *
 * 为什么 tone 按符号判:0 是「没赚没亏」,不是正数。`value > 0` 与 `value < 0`
 * 都不成立时归 flat,NaN 也落在这里 —— 它不能冒充 up。
 *
 * @module dsh-invest/client/trading-format
 */

import type { Translate } from './i18n.ts';
import type { ExecutorSession } from '../shared/trading/index.ts';

/** 缺失指标的占位符(设计稿用破折号,不用 0)。 */
const MISSING = '—';

const MONEY_FORMAT = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/*
 * 百分比格式化器按小数位缓存:表格每帧会格式化几十个单元格,而 `Intl.NumberFormat`
 * 的构造比 `format` 贵一个数量级。键只可能是几个小整数,不会长成无界缓存。
 */
const PCT_FORMATS = new Map<number, Intl.NumberFormat>();

function pctFormat(digits: number): Intl.NumberFormat {
  let formatter = PCT_FORMATS.get(digits);
  if (formatter === undefined) {
    formatter = new Intl.NumberFormat('en-US', {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
    PCT_FORMATS.set(digits, formatter);
  }
  return formatter;
}

/**
 * 金额:千分位 + 固定两位小数。
 *
 * `currency` 是**显示符号**而不是 ISO 代码:交易界面只显示一种计价货币
 * (USD / USDT),不做多币种换算与符号本地化,所以这里拼前缀就够了。
 *
 * @param value - 金额;缺失时给 `undefined`。
 * @param currency - 货币符号,默认 `$`。
 * @returns 例如 `$10,248.06`、`-$248.06`、`$0.00`;缺失或非有限数时 `—`。
 */
export function formatMoney(value: number | undefined, currency = '$'): string {
  if (value === undefined || !Number.isFinite(value)) return MISSING;
  // 自己写符号:负号要在货币符号之前(整数金额的 `-$` 是设计稿的写法,
  // 而小数样式的 Intl 不带货币符号),同时把 `-0` 归一成 `$0.00`。
  const sign = value < 0 ? '-' : '';
  return `${sign}${currency}${MONEY_FORMAT.format(Math.abs(value))}`;
}

/**
 * 带符号的金额:正数带 `+`,零与负数沿用 {@link formatMoney}。
 *
 * @param value - 金额。
 * @returns 例如 `+$248.06`、`-$14.20`、`$0.00`;非有限数时 `—`。
 */
export function formatSignedMoney(value: number): string {
  return value > 0 ? `+${formatMoney(value)}` : formatMoney(value);
}

/**
 * 百分比:固定小数位,正数带 `+`,零不带符号。
 *
 * @param value - 百分数(已经乘过 100,`2.48` 表示 2.48%)。
 * @param digits - 小数位,默认 2。
 * @returns 例如 `+2.48%`、`-0.14%`、`0.00%`;缺失或非有限数时 `—`。
 */
export function formatPct(value: number | undefined, digits = 2): string {
  if (value === undefined || !Number.isFinite(value)) return MISSING;
  const sign = value > 0 ? '+' : value < 0 ? '-' : '';
  // 取绝对值再自己拼符号:负数不会既有 Intl 的负号又有我们拼的负号。
  return `${sign}${pctFormat(digits).format(Math.abs(value))}%`;
}

/**
 * 时长:按设计的粗粒度展示(`12m 03s` / `4h 12m` / `3d 04h`)。
 *
 * 不足一秒写成 `0s` 而不是 `—`:Executor Session 存在就有时长,0 是「不到一秒」这个真实值,
 * 而 `—` 是「没有这条数据」。
 *
 * 有 day 这一档是因为回测/长跑 Executor Session 会跨天;画成 `76h` 要用户自己换算。
 * 分钟精度在跨天之后不再有意义,所以 day 档只保留小时。
 *
 * @param ms - 毫秒;缺失或非法时给 `—`。
 * @returns 人类可读时长。
 */
export function durationOf(ms: number | undefined): string {
  if (ms === undefined || !Number.isFinite(ms) || ms < 0) return MISSING;
  const total = Math.floor(ms / 1000);
  if (total === 0) return '0s';
  const days = Math.floor(total / 86_400);
  const hours = Math.floor((total % 86_400) / 3_600);
  const minutes = Math.floor((total % 3_600) / 60);
  const seconds = total % 60;
  if (days > 0) return `${days}d ${String(hours).padStart(2, '0')}h`;
  if (hours > 0) return `${hours}h ${String(minutes).padStart(2, '0')}m`;
  if (minutes > 0) return `${minutes}m ${String(seconds).padStart(2, '0')}s`;
  return `${seconds}s`;
}

/*
 * 日期格式化器按「语言 + 是否带时间」缓存:列表与详情会逐行格式化。
 * 键只可能是有限的语言标签,不会长成无界缓存。
 */
const DATE_FORMATS = new Map<string, Intl.DateTimeFormat>();

function dateFormat(locale: string, withTime: boolean): Intl.DateTimeFormat {
  const key = `${locale}|${withTime ? 'datetime' : 'date'}`;
  let formatter = DATE_FORMATS.get(key);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat(locale, {
      // 时间戳是绝对时刻:时区固定 UTC,换台机器不会换一天。
      timeZone: 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      ...(withTime ? { hour: '2-digit', minute: '2-digit', hour12: false } : {}),
    });
    DATE_FORMATS.set(key, formatter);
  }
  return formatter;
}

/**
 * 日期(只到天):列表的 Last activity 与详情的 Updated / Last change 共用。
 *
 * 没有 locale 时保留 ISO 口径(UTC);有 locale 时走 `Intl`,en/zh 的分隔符各自
 * 正确。0 与非有限数是「没记录」,不是 1970 年。
 *
 * @param value - epoch 毫秒。
 * @param locale - 语言标签;缺省时给 ISO。
 * @returns 例如 `2026-10-19`、`10/19/2026`、`2026/10/19`;缺失时 `—`。
 */
export function formatDate(value: number, locale?: string): string {
  if (!(value > 0) || !Number.isFinite(value)) return MISSING;
  const date = new Date(value);
  return locale === undefined || locale === '' ? date.toISOString().slice(0, 10) : dateFormat(locale, false).format(date);
}

/**
 * 日期 + 时分(UTC):文件 mtime 这类可能跨天的时刻需要日期,否则只有 `08:14`
 * 无法复核是哪一天。
 *
 * @param value - epoch 毫秒。
 * @param locale - 语言标签;缺省时给 ISO。
 * @returns 例如 `2026-10-19 08:14`、`10/19/2026, 08:14`;缺失时 `—`。
 */
export function formatDateTime(value: number, locale?: string): string {
  if (!(value > 0) || !Number.isFinite(value)) return MISSING;
  const date = new Date(value);
  return locale === undefined || locale === ''
    ? date.toISOString().slice(0, 16).replace('T', ' ')
    : dateFormat(locale, true).format(date);
}

/** 盈亏配色档。 */
export type PnlTone = 'up' | 'down' | 'flat';

/**
 * 盈亏的配色档。
 *
 * @param value - 盈亏(金额或百分比)。
 * @returns 正数 `up`、负数 `down`、其余(含 0 与 NaN)`flat`。
 */
export function pnlTone(value: number): PnlTone {
  if (value > 0) return 'up';
  if (value < 0) return 'down';
  return 'flat';
}

/** Executor Session 状态的配色档。 */
export type ExecutorSessionTone = 'ok' | 'warn' | 'idle' | 'error';

/**
 * Executor Session 状态与 tone 的对应表。
 *
 * 用穷尽表而不是 `switch` + `default`:新增 Executor Session 状态时 TypeScript 会在这里报错,
 * 而不是让新状态悄悄落到某个默认色上。
 */
const RUN_TONES: Readonly<Record<ExecutorSession['status'], ExecutorSessionTone>> = {
  created: 'idle',
  running: 'ok',
  stopped: 'idle',
  failed: 'error',
};

/**
 * Executor Session 状态对应的 tone。
 *
 * @param status - Executor Session 状态。
 * @returns `running` = ok,`paused` = warn,`interrupted` = error,其余 = idle。
 */
export function sessionTone(status: ExecutorSession['status']): ExecutorSessionTone {
  return RUN_TONES[status];
}

/**
 * 数据源 id → 人能读的 label。
 *
 * 名字只来自宿主 `/sources` 的 `label`（调用方折成当前语言后传入）；没有标签时
 * 原样显示 id。这里**不再**维护按交易所品牌写死的字典：新增一个 provider 只要
 * 它在 `/sources` 里声明 label，界面就自动认识它。
 * @param id - 数据源 id（大小写与连字符都容错）。
 * @param labels - 源 id → 当前语言的 label；缺省时回退到 id。
 * @returns 例如 `Binance`、`Binance 测试网`，或 id 本身。
 */
export function sourceLabel(id: string, labels?: Readonly<Record<string, string>>): string {
  const raw = id.trim();
  if (raw === '') return '';
  if (labels !== undefined) {
    const exact = labels[raw];
    if (exact !== undefined && exact.trim() !== '') return exact;
    const lower = labels[raw.toLowerCase()];
    if (lower !== undefined && lower.trim() !== '') return lower;
  }
  return raw;
}
