// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 七张卡片共用的 body 原语:五态、金额/涨跌格式化、语言选择(静态入口只用语言选择)。
 *
 * 放在卡片目录里而不是 `src/client/` 顶层:只有卡片消费它们,且它们不是对外契约。
 * 这里不碰任何宿主值;`HomeCardData` 只是类型。
 *
 * @module dsh-invest-provider-eastmoney/client/cards/common
 */

import type { ReactElement } from 'react';
import type { HomeCardData } from 'dsh-invest-home/client/service';
import { isEnglish, translator } from '../locale.ts';
import type { Translate } from '../locale.ts';

/** 缺字段时的占位:数据里没有这一格,就不画一个像是值的 0。 */
export const DASH = '—';

export { isEnglish, translator };
export type { Translate };

/** 加载态的几行占位;可读文本仍然在(视觉上隐藏),骨架只是视觉。 */
function LoadingSkeleton(props: { readonly label: string }): ReactElement {
  return (
    <div className="dsh-invest-eastmoney-state dsh-invest-eastmoney-state-loading" role="status">
      <span className="dsh-invest-eastmoney-visually-hidden">{props.label}</span>
      <span className="dsh-invest-eastmoney-skeleton-line is-wide" aria-hidden="true" />
      <span className="dsh-invest-eastmoney-skeleton-line is-mid" aria-hidden="true" />
      <span className="dsh-invest-eastmoney-skeleton-line is-short" aria-hidden="true" />
    </div>
  );
}

/** 一个没有行的状态行(loading / empty / static 共用排版)。 */
export function stateBlock(t: Translate, key: 'state.loading' | 'state.empty'): ReactElement {
  if (key === 'state.loading') return <LoadingSkeleton label={t(key)} />;
  return <div className="dsh-invest-eastmoney-state" role="status">{t(key)}</div>;
}

/**
 * 失败态:原因(两行以内)+ 重试;重试走同一条 dataset 订阅,不新开请求。
 *
 * 不给「加载失败」再起一行:状态词归卡片外框的状态章,这里只答「为什么没有数据」。
 */
function errorBlock(t: Translate, data: Extract<HomeCardData, { status: 'error' }>): ReactElement {
  const message = data.message.trim() === '' ? t('state.error') : data.message.trim();
  return (
    <div className="dsh-invest-eastmoney-state-error" role="status">
      <p className="dsh-invest-eastmoney-error-message" title={message}>{message}</p>
      <button
        type="button"
        className="dsh-invest-eastmoney-retry"
        data-card-interactive="true"
        onClick={() => { data.retry(); }}
      >{t('state.retry')}</button>
    </div>
  );
}

/** 卡片/详情共用的五态分派;`ready` 只负责把载荷画成列表或空态。 */
export function CardBody(props: {
  readonly locale?: string;
  readonly data: HomeCardData;
  readonly ready: (value: unknown, stale: boolean) => ReactElement;
}): ReactElement {
  const { data } = props;
  const t = translator(props.locale);
  switch (data.status) {
    case 'static':
    case 'empty':
      return stateBlock(t, 'state.empty');
    case 'loading':
      return stateBlock(t, 'state.loading');
    case 'error':
      return errorBlock(t, data);
    case 'ready':
      return props.ready(data.value, data.stale === true);
  }
}

/** 价格:两位小数,不编造货币符号(标的市场由卡片的来源决定)。 */
export function formatPrice(value: number): string {
  return value.toFixed(2);
}

/** 涨跌幅:正数带 `+`,负数自带 `-`,零不带符号。 */
export function formatPct(value: number): string {
  const text = `${value.toFixed(2)}%`;
  return value > 0 ? `+${text}` : text;
}

/**
 * 金额:按语言选中文的亿/万或英文的 B/M/K;两位小数。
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

/** 带符号的金额(资金净流入:正数带 `+`)。 */
export function formatSignedAmount(value: number, locale: string | undefined): string {
  const text = formatAmount(value, locale);
  return value > 0 ? `+${text}` : text;
}

/** 涨跌颜色类名。 */
export function toneClass(value: number): string {
  if (value > 0) return 'dsh-invest-eastmoney-up';
  if (value < 0) return 'dsh-invest-eastmoney-down';
  return '';
}

/**
 * 载荷里的行数组;形状不对时返回 undefined(卡片按空态画,不编造行)。
 * @param value - `dataset` 的 `ready.value`。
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
