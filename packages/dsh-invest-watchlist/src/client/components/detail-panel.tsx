// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 详情面板:概览 / 分时 / 派生 + 插件注入的 tab。
 *
 * 概览只画行情**真的**给了的字段:缺的是 `—`,不是 0,也不是一条编出来的五档盘口。
 * 编出来的盘口比空白更糟 —— 它看起来像交易所的深度,而用户会照着它挂单。
 *
 * 第三个 tab 叫「派生」,不叫「日 K」:它把 48 根 1 分钟收盘价分成 8 桶画成蜡烛
 * (没有真实的开高低量)。名字必须诚实 —— 一个叫「日 K」的假日线会被当成真实的
 * 日线去读;标题与提示(`detail.derived`)都直接说清它是 1 分钟聚合。
 *
 * @module dsh-invest-watchlist/client/components/detail-panel
 */

import { createElement, useState, type ReactElement, type ReactNode } from 'react';
import type {
  WatchlistDetailTabContribution,
  WatchlistItem,
  WatchlistQuote,
} from 'dsh-invest/client/service';
import type { Translate } from '../i18n.ts';
import { displayNameOf, quoteStatusKey, quoteStatusOf } from '../query.ts';
import { formatCompact, formatPrice, formatSigned, sparkXsOfQuote } from '../grid.ts';

/** props。 */
export interface DetailPanelProps {
  readonly item?: WatchlistItem;
  readonly quote?: WatchlistQuote;
  readonly tabs: readonly WatchlistDetailTabContribution[];
  readonly t: Translate;
  readonly locale: string;
  /**
   * 追加到详情 section 上的呈现类(内联详情用它挂 `is-candle-colors`)。
   *
   * 挂在这里而不是外面再包一层:`.dsh-invest-watchlist-detail` 是父级 flex 的
   * 直接子项(`max-height: 46%` 就是相对它算的),外面多一层会改掉布局。
   */
  readonly className?: string;
}

/** 内建 tab id。 */
const OVERVIEW = 'detail:overview';
const INTRADAY = 'detail:intraday';
const DAILY = 'detail:daily';

/** 缺失值的占位。 */
const MISSING = '—';

/** 概览里一行。 */
interface OverviewRow {
  readonly key: string;
  readonly label: string;
  readonly value: string;
}

/**
 * 一个时间戳:同一天只写时分秒,跨天才带上月日。
 *
 * 只写时分秒会让「昨天的日线收盘」看起来像今天刚成交;`asOf` 是 bar 的时间,退回
 * 日线时它就是几小时甚至一天前。
 * @param at - 要显示的时间(epoch ms)。
 * @param ref - 参照时刻(取数时间)。
 * @param locale - 插件语言。
 * @returns 可读时间;缺失时 `—`。
 */
function formatStamp(at: number | undefined, ref: number | undefined, locale: string): string {
  if (at === undefined || !Number.isFinite(at)) return MISSING;
  const zone = locale === 'zh' ? 'zh-CN' : 'en-US';
  const date = new Date(at);
  const hasRef = ref !== undefined && Number.isFinite(ref);
  const sameDay = hasRef && new Date(ref).toDateString() === date.toDateString();
  if (!hasRef || sameDay) {
    return date.toLocaleTimeString(zone, { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
  }
  return date.toLocaleString(zone, {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

/**
 * 概览行:前收 / 开 / 高 / 低 / 量 / 额 / 状态 / 更新时间。
 *
 * 量额走紧凑记法(由语言决定 `150M` 还是 `1.5亿`),价格走两位/四位小数 —— 与
 * 主表的数字是同一套格式化函数,同一份数据在两处不会显示成两个样子。状态词与
 * 表格的 status 列用同一个 `quoteStatusOf`,不是详情面板自己再算一遍。
 * @param quote - 行情(可缺席)。
 * @param t - 翻译。
 * @param locale - 插件语言。
 * @param now - 判断新鲜度的时刻。
 * @returns 八行。
 */
function overviewRows(
  quote: WatchlistQuote | undefined,
  t: Translate,
  locale: string,
  now: number,
): OverviewRow[] {
  const price = (value: number | undefined): string => formatPrice(value, locale);
  const compact = (value: number | undefined): string => formatCompact(value, locale);
  return [
    { key: 'prevClose', label: t('detail.prevClose'), value: price(quote?.prevClose) },
    { key: 'open', label: t('detail.open'), value: price(quote?.open) },
    { key: 'high', label: t('detail.high'), value: price(quote?.high) },
    { key: 'low', label: t('detail.low'), value: price(quote?.low) },
    { key: 'volume', label: t('detail.volumeLabel'), value: compact(quote?.volume) },
    { key: 'amount', label: t('detail.amount'), value: compact(quote?.amount) },
    {
      key: 'status',
      label: t('column.status'),
      value: t(quoteStatusKey(quoteStatusOf(quote, now))),
    },
    {
      key: 'updated',
      label: t('detail.updated'),
      value: formatStamp(quote?.asOf, quote?.fetchedAt, locale),
    },
  ];
}

/** 分时折线。 */
function IntradayChart(props: {
  readonly values: readonly number[];
  readonly up: boolean;
  readonly xs?: readonly number[];
  readonly t: Translate;
}): ReactElement {
  if (props.values.length < 2) {
    return createElement('div', { className: 'dsh-invest-watchlist-hint' }, props.t('detail.noSpark'));
  }
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const value of props.values) {
    if (value < min) min = value;
    if (value > max) max = value;
  }
  const span = max - min || 1;
  const width = 320;
  const height = 72;
  // 有横坐标时按点的时间摆点:盘中只占左边一段,右边留白。
  const xAt = (index: number): number => {
    const ratio = props.xs?.[index];
    if (ratio === undefined) return (index / (props.values.length - 1)) * width;
    return Math.min(1, Math.max(0, ratio)) * width;
  };
  const points = props.values.map((value, index) =>
    `${xAt(index).toFixed(1)},${(height - ((value - min) / span) * height).toFixed(1)}`).join(' ');
  const color = props.up ? 'var(--wl-up)' : 'var(--wl-down)';
  return createElement('svg', {
    className: 'dsh-invest-watchlist-spark',
    viewBox: `0 0 ${width} ${height}`,
    preserveAspectRatio: 'none',
    role: 'img',
    'aria-label': props.t('detail.intraday'),
  }, createElement('polyline', {
    points,
    fill: 'none',
    stroke: color,
    strokeWidth: 1.4,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
  }));
}

/** 派生的蜡烛(把 spark 切成 8 桶,没有真实开高低量)。 */
function DailyChart(props: { values: readonly number[]; t: Translate }): ReactElement {
  if (props.values.length < 8) {
    return createElement('div', { className: 'dsh-invest-watchlist-hint' }, props.t('detail.noSpark'));
  }
  const bucket = Math.floor(props.values.length / 8);
  const candles = Array.from({ length: 8 }, (_, index) => {
    const slice = props.values.slice(index * bucket, (index + 1) * bucket);
    const open = slice[0] ?? 0;
    const close = slice.at(-1) ?? open;
    const high = Math.max(...slice);
    const low = Math.min(...slice);
    return { open, close, high, low };
  });
  const min = Math.min(...candles.map((candle) => candle.low));
  const max = Math.max(...candles.map((candle) => candle.high));
  const span = max - min || 1;
  const width = 320;
  const height = 72;
  const slot = width / candles.length;
  const y = (value: number): number => height - ((value - min) / span) * height;
  return createElement('svg', {
    className: 'dsh-invest-watchlist-spark',
    viewBox: `0 0 ${width} ${height}`,
    preserveAspectRatio: 'none',
    role: 'img',
    'aria-label': props.t('detail.daily'),
  }, ...candles.map((candle, index) => {
    const x = index * slot + slot / 2;
    const up = candle.close >= candle.open;
    const color = up ? 'var(--wl-up)' : 'var(--wl-down)';
    return createElement('g', { key: index },
      createElement('line', { x1: x, x2: x, y1: y(candle.high), y2: y(candle.low), stroke: color, strokeWidth: 1 }),
      createElement('rect', {
        x: x - slot * 0.28,
        width: slot * 0.56,
        y: Math.min(y(candle.open), y(candle.close)),
        height: Math.max(1, Math.abs(y(candle.close) - y(candle.open))),
        fill: color,
      }));
  }));
}

/** 安全渲染插件 tab:一次抛错只让这个 tab 显示错误,不带走整页。 */
function safeRender(render: () => ReactNode, t: Translate): ReactNode {
  try {
    return render();
  } catch {
    return createElement('div', { className: 'dsh-invest-watchlist-hint' }, t('error.unavailable'));
  }
}

/**
 * 详情面板。
 * @param props - 选中行、行情、注入 tab 与翻译。
 * @returns 面板节点。
 */
export function DetailPanel(props: DetailPanelProps): ReactElement {
  const [active, setActive] = useState<string>(OVERVIEW);
  const { item, quote, t, locale } = props;
  const className = `dsh-invest-watchlist-detail${props.className ?? ''}`;
  if (item === undefined) {
    return createElement('section', { className },
      createElement('div', { className: 'dsh-invest-watchlist-detail-empty' }, t('detail.empty')));
  }
  const display = displayNameOf(item, quote);
  const venue = display.market?.trim().toUpperCase();
  /*
   * 身份写两段:第一行是名称(行情来源的名称就是 ticker),第二行只在它**带来信息**
   * 时出现。名称就是代码时(行情源的 ticker),第二行只写场所 —— 再写一遍同一个
   * ticker 是在暗示那里有两个标的;名称与代码不同时(Bitcoin / BTCUSDT),代码仍必须
   * 出现,否则「Bitcoin」在自选里对应哪一个市场合约就没人知道了。
   */
  const sameSymbol = display.code === display.name;
  const identity = venue === undefined || venue === ''
    ? (sameSymbol ? undefined : display.code)
    : (sameSymbol ? venue : `${venue} \u00b7 ${display.code}`);
  const tabs: Array<{ id: string; title: string }> = [
    { id: OVERVIEW, title: t('detail.overview') },
    { id: INTRADAY, title: t('detail.intraday') },
    { id: DAILY, title: t('detail.daily') },
    ...props.tabs.map((tab) => ({
      id: tab.id,
      title: typeof tab.title === 'function' ? tab.title() : tab.title,
    })),
  ];
  const current = tabs.some((tab) => tab.id === active) ? active : OVERVIEW;

  let body: ReactNode;
  if (current === OVERVIEW) {
    const rows = overviewRows(quote, t, locale, Date.now());
    /*
     * 概览是「这一屏的全部事实」:场所在最上面,然后是价格与涨跌,再是八行明细。
     * 价格**只**出现在这里 —— 放在标题行会让「分时/派生」tab 顶着一个与当前视图
     * 无关的价格,也让标题行同时承担身份与行情两件事。
     */
    const direction = (quote?.pct ?? 0) >= 0 ? 'is-up' : 'is-down';
    body = createElement('div', { 'data-testid': 'detail-overview' },
      createElement('div', { className: 'dsh-invest-watchlist-detail-head' },
        venue === undefined || venue === ''
          ? null
          : createElement('span', {
            className: 'dsh-invest-watchlist-detail-venue',
            'data-testid': 'detail-venue',
          }, venue)),
      quote === undefined
        ? createElement('div', { className: 'dsh-invest-watchlist-hint' }, t('detail.noQuote'))
        : createElement('div', { className: 'dsh-invest-watchlist-detail-quote' },
          createElement('span', {
            className: `dsh-invest-watchlist-detail-price ${direction}`,
            'data-testid': 'detail-price',
          }, formatPrice(quote.price, locale)),
          createElement('span', {
            className: `dsh-invest-watchlist-detail-change ${direction}`,
            'data-testid': 'detail-change',
          }, formatSigned(quote.pct, locale, '%'), ' ', formatSigned(quote.chg, locale))),
      createElement('div', { className: 'dsh-invest-watchlist-detail-rows' },
        ...rows.map((row) => createElement('div', {
          key: row.key,
          className: 'dsh-invest-watchlist-detail-row',
          'data-row': row.key,
        },
        createElement('span', { className: 'dsh-invest-watchlist-detail-label' }, row.label),
        createElement('span', { className: 'dsh-invest-watchlist-detail-value' }, row.value)))));
  } else if (current === INTRADAY) {
    const intraday = quote?.sparkInterval === '1d' ? undefined : quote;
    const xs = sparkXsOfQuote(intraday);
    body = createElement(IntradayChart, {
      values: intraday?.spark ?? [],
      up: (quote?.pct ?? 0) >= 0,
      ...(xs === undefined ? {} : { xs }),
      t,
    });
  } else if (current === DAILY) {
    const derived = quote?.sparkInterval === '1d' ? [] : quote?.spark ?? [];
    body = createElement('div', null,
      createElement(DailyChart, { values: derived, t }),
      ...(derived.length < 8
        ? []
        : [createElement('div', { className: 'dsh-invest-watchlist-hint' }, t('detail.derived'))]));
  } else {
    const tab = props.tabs.find((one) => one.id === current);
    body = tab === undefined
      ? null
      : safeRender(() => tab.render({ item, ...(quote === undefined ? {} : { quote }) }), t);
  }

  return createElement('section', { className, 'aria-label': t('detail.overview') },
    createElement('div', { className: 'dsh-invest-watchlist-detail-title' },
      createElement('span', {
        className: 'dsh-invest-watchlist-detail-name',
        'data-testid': 'detail-title',
      }, display.name),
      identity === undefined
        ? null
        : createElement('span', {
          className: 'dsh-invest-watchlist-detail-identity',
          'data-testid': 'detail-identity',
        }, identity),
      item.note === undefined ? null : createElement('span', { className: 'dsh-invest-watchlist-hint' }, item.note)),
    createElement('div', { className: 'dsh-invest-watchlist-detail-tabs' },
      ...tabs.map((tab) => createElement('button', {
        key: tab.id,
        type: 'button',
        className: `dsh-invest-watchlist-detail-tab${tab.id === current ? ' is-active' : ''}`,
        'aria-pressed': tab.id === current,
        onClick: () => setActive(tab.id),
      }, tab.title))),
    body);
}
