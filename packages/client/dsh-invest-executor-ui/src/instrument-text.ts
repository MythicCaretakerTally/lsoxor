import type { InstrumentRef } from 'dsh-invest-executor-api';

/**
 * 从任意载荷里读结构化标的；字符串形态（旧展示串）不再被认。
 * @param value - 事件/参数里的 instrument 字段。
 * @returns 结构化标的；缺 venue 或 ticker 时 undefined。
 */
export function instrumentRefOf(value: unknown): InstrumentRef | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const row = value as Record<string, unknown>;
  const venue = typeof row['venue'] === 'string' && row['venue'] !== '' ? row['venue'] : undefined;
  const ticker = typeof row['ticker'] === 'string' && row['ticker'] !== '' ? row['ticker'] : undefined;
  if (venue === undefined || ticker === undefined) return undefined;
  const market = typeof row['market'] === 'string' && row['market'] !== '' ? row['market'] : undefined;
  return { venue, ticker, ...(market === undefined ? {} : { market }) };
}

/**
 * 卡片上只画源侧 ticker。
 *
 * 场所已经在卡片头的字母标记里；再把 `venue:market:ticker` 拼成一行既重复，
 * 也让展示端为了拆开它去解析字符串。
 * @param instrument - 结构化标的。
 * @returns ticker；缺席时 undefined。
 */
export function instrumentTickerOf(instrument: InstrumentRef | undefined): string | undefined {
  return instrument?.ticker;
}

/**
 * 画在一行文本里的完整标的：`venue[:market]:ticker`。
 * 只给展示/诊断出口用；身份仍以三个字段为准。
 * @param instrument - 结构化标的。
 * @returns 标的文本；缺席时空串。
 */
export function instrumentTextOf(instrument: InstrumentRef | undefined): string {
  if (instrument === undefined) return '';
  return instrument.market === undefined
    ? `${instrument.venue}:${instrument.ticker}`
    : `${instrument.venue}:${instrument.market}:${instrument.ticker}`;
}

/** 两张卡的标的身份是否是同一只；投影每次都会新建对象，不能比引用。 */
export function sameInstrument(left: InstrumentRef | undefined, right: InstrumentRef | undefined): boolean {
  if (left === right) return true;
  if (left === undefined || right === undefined) return false;
  return left.venue === right.venue
    && left.market === right.market
    && left.ticker === right.ticker;
}
