// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 发现页卡片 body 共用的原语：五态、金额/涨跌格式化、行与字段收窄。
 *
 * 这里不碰任何宿主值 —— `HomeCardData` 只是类型；骨架、状态行与重试按钮都由卡片
 * 自己画，外框只负责标题、来源与状态章。
 *
 * @module dsh-invest-home/client/discover/cards/common
 */

import type { ReactElement } from 'react';
import type { HomeCardData } from '../../../shared/cards.ts';
import { isEnglish, translator, type Translate } from './translate.ts';

/** 缺字段时的占位：数据里没有这一格，就不画一个像是值的 0。 */
export const DASH = '—';

export { isEnglish, translator };
export type { Translate };

/** 加载态的几行占位；可读文本仍然在（视觉上隐藏），骨架只是视觉。 */
function LoadingSkeleton(props: { readonly label: string }): ReactElement {
  return (
    <div className="dsh-invest-home-cards-state dsh-invest-home-cards-state-loading" role="status">
      <span className="dsh-invest-home-cards-visually-hidden">{props.label}</span>
      <span className="dsh-invest-home-cards-skeleton-line is-wide" aria-hidden="true" />
      <span className="dsh-invest-home-cards-skeleton-line is-mid" aria-hidden="true" />
      <span className="dsh-invest-home-cards-skeleton-line is-short" aria-hidden="true" />
    </div>
  );
}

/** 一个没有行的状态行（loading / empty 共用排版）；空态可以带一句下一步。 */
export function stateBlock(t: Translate, key: 'card.loading' | 'card.empty', hint?: string): ReactElement {
  if (key === 'card.loading') return <LoadingSkeleton label={t(key)} />;
  return (
    <div className="dsh-invest-home-cards-state" role="status">
      <span>{t(key)}</span>
      {hint === undefined ? null : <span className="dsh-invest-home-cards-state-hint">{hint}</span>}
    </div>
  );
}

/** 失败态：原因（两行以内）+ 重试；重试走同一条订阅，不新开请求。 */
function errorBlock(t: Translate, data: Extract<HomeCardData, { status: 'error' }>): ReactElement {
  const message = data.message.trim() === '' ? t('card.failed') : data.message.trim();
  return (
    <div className="dsh-invest-home-cards-state-error" role="status">
      <p className="dsh-invest-home-cards-error-message" title={message}>{message}</p>
      <button
        type="button"
        className="dsh-invest-home-cards-retry"
        data-card-interactive="true"
        onClick={() => { data.retry(); }}
      >{t('card.retry')}</button>
    </div>
  );
}

/**
 * 卡片/详情共用的五态分派。
 *
 * `ready` 也拿到帧的 `asOf`：有的卡画自己的行情时间，有的卡要把「这份快照是什么
 * 时候到的」写出来；五态分派不该逼每张卡各自 switch 一遍。
 */
export function CardBody(props: {
  readonly locale?: string;
  readonly data: HomeCardData;
  readonly ready: (value: unknown, stale: boolean, asOf: number) => ReactElement;
}): ReactElement {
  const { data } = props;
  const t = translator(props.locale);
  switch (data.status) {
    case 'static':
    case 'empty':
      return stateBlock(t, 'card.empty');
    case 'loading':
      return stateBlock(t, 'card.loading');
    case 'error':
      return errorBlock(t, data);
    case 'ready':
      return props.ready(data.value, data.stale === true, data.asOf);
  }
}

/** 价格：两位小数，不编造货币符号（标的市场由卡片的来源决定）。 */
export function formatPrice(value: number): string {
  return value.toFixed(2);
}

/** 涨跌幅：正数带 `+`，负数自带 `-`，零不带符号。 */
export function formatPct(value: number): string {
  const text = `${value.toFixed(2)}%`;
  return value > 0 ? `+${text}` : text;
}

/**
 * 金额：按语言选中文的亿/万或英文的 B/M/K；两位小数。
 * @param value - 元。
 * @param locale - 宿主语言。
 * @returns 紧凑金额文本。
 */
export function formatAmount(value: number, locale: string | undefined): string {
  const abs = Math.abs(value);
  if (isEnglish(locale)) {
    if (abs >= 1e9) return `${(value / 1e9).toFixed(2)}B`;
    if (abs >= 1e6) return `${(value / 1e6).toFixed(2)}M`;
    if (abs >= 1e3) return `${(value / 1e3).toFixed(2)}K`;
    return value.toFixed(2);
  }
  if (abs >= 1e8) return `${(value / 1e8).toFixed(2)}亿`;
  if (abs >= 1e4) return `${(value / 1e4).toFixed(2)}万`;
  return value.toFixed(2);
}

/** 带符号的金额（资金净流入：正数带 `+`）。 */
export function formatSignedAmount(value: number, locale: string | undefined): string {
  const text = formatAmount(value, locale);
  return value > 0 ? `+${text}` : text;
}

/** 千分位价格：`12,345.67`。 */
export function formatGrouped(value: number): string {
  const [whole = '0', fraction = '00'] = value.toFixed(2).split('.');
  return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${fraction}`;
}

/** 涨跌颜色类名。 */
export function toneClass(value: number): string {
  if (value > 0) return 'dsh-invest-home-cards-up';
  if (value < 0) return 'dsh-invest-home-cards-down';
  return '';
}

/**
 * 载荷里的行数组；形状不对时返回 undefined（卡片按空态画，不编造行）。
 * @param value - 数据集的 `ready.value`。
 * @returns 对象行数组或 undefined。
 */
export function rowsOf(value: unknown): readonly Record<string, unknown>[] | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const rows = (value as { rows?: unknown }).rows;
  if (!Array.isArray(rows)) return undefined;
  return rows.filter((row): row is Record<string, unknown> =>
    typeof row === 'object' && row !== null && !Array.isArray(row));
}

/** 非空字符串。 */
export function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

/** 有限数字。 */
export function numberOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}
