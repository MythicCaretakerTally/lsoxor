/**
 * 盘口阶梯：表头、档位、买一/卖一/价差、累计深度条。
 *
 * 纯受控展示件：档位按「最优在前」传入，格式、单位、档位标签、买卖色都由调用方给。
 * 行以 `side:level` 为 key：价格变了也原地更新那一行，不重建、不做入场动画；数量变化只
 * 让那一行重渲染，数字本身不做闪烁，深度条只做宽度过渡。累计在组件内只算一次
 * （按 `totalBasis`），不随父级的无关状态更新重算。
 *
 * @module dsh-invest-ui-primitives/order-book
 */

import { memo, useMemo, type ReactElement } from 'react';
import { clsx } from 'clsx';
import { useUiPrimitivesStyles } from './use-styles.ts';

/** 一档；`size` 是数量（股/币），不是金额。 */
export interface OrderBookLevel {
  readonly price: number;
  readonly size: number;
}

/** 三列的格式化函数；由调用方按品种给（股票/加密）。 */
export interface OrderBookFormat {
  readonly price: (value: number) => string;
  readonly size: (value: number) => string;
  readonly total: (value: number) => string;
}

/** 表头三列的文字（含单位）。 */
export interface OrderBookColumns {
  readonly price: string;
  readonly size: string;
  readonly total: string;
}

/** 买一/卖一/价差；已格式化，含各自的标签。 */
export interface OrderBookMid {
  readonly bid: string;
  readonly ask: string;
  readonly spread: string;
}

/** 给测试/诊断用的锚点；不传就不写 data-testid。 */
export interface OrderBookTestIds {
  readonly row?: (side: 'ask' | 'bid', level: number) => string;
  readonly head?: string;
  readonly mid?: string;
  readonly bestBid?: string;
  readonly bestAsk?: string;
  readonly spread?: string;
}

/** 盘口入参。 */
export interface OrderBookProps {
  /** 最优在前。 */
  readonly asks: readonly OrderBookLevel[];
  /** 最优在前。 */
  readonly bids: readonly OrderBookLevel[];
  /** 至少画几档；不足补空行（默认 5）。 */
  readonly rows?: number;
  readonly columns: OrderBookColumns;
  readonly format: OrderBookFormat;
  /** 累计口径：数量（股票）或价格×数量（加密）。 */
  readonly totalBasis?: 'size' | 'quote';
  /** 档位标签（卖5/买1）；不传就不画第一列。 */
  readonly levelLabel?: (side: 'ask' | 'bid', level: number) => string;
  readonly mid?: OrderBookMid;
  /** 买/卖色；可以是 CSS 变量（`var(--x)`）。只用于价格与深度条。 */
  readonly askColor?: string;
  readonly bidColor?: string;
  readonly testIds?: OrderBookTestIds;
  readonly className?: string;
  readonly label?: string;
}

/** 一行的入参；全是原始值，memo 才能跳过没变的行。 */
interface RowProps {
  readonly side: 'ask' | 'bid';
  readonly level: number;
  readonly levelText?: string;
  readonly price?: number;
  readonly size?: number;
  readonly total?: number;
  readonly maxTotal: number;
  readonly format: OrderBookFormat;
  readonly tone?: string;
  readonly testId?: string;
}

/** 一档。 */
const LevelRow = memo(function LevelRow(props: RowProps): ReactElement {
  const { side, level, levelText, price, size, total, maxTotal, format, tone, testId } = props;
  const width = total !== undefined && maxTotal > 0 ? Math.min(100, (total / maxTotal) * 100) : 0;
  return (
    <div
      className="dsh-invest-ui-book-row"
      data-side={side}
      data-testid={testId}
      role="row"
    >
      {levelText === undefined ? null : (
        <span className="dsh-invest-ui-book-label" role="cell">{levelText}</span>
      )}
      <span className="dsh-invest-ui-book-price" role="cell" style={tone === undefined ? undefined : { color: tone }}>
        {price === undefined ? '—' : format.price(price)}
      </span>
      <span className="dsh-invest-ui-book-size" role="cell">
        {size === undefined ? '—' : format.size(size)}
      </span>
      <span className="dsh-invest-ui-book-total" role="cell">
        {total === undefined ? '—' : format.total(total)}
      </span>
      <span
        className="dsh-invest-ui-book-bar"
        data-side={side}
        aria-hidden="true"
        style={{
          width: `${width}%`,
          ...(tone === undefined ? {} : { background: `color-mix(in srgb, ${tone} 14%, transparent)` }),
        }}
      />
    </div>
  );
});

/** 补到至少 `rows` 档；空档留在外侧。 */
function padLevels(levels: readonly OrderBookLevel[], rows: number): readonly (OrderBookLevel | undefined)[] {
  const count = Math.max(rows, levels.length);
  return Array.from({ length: count }, (_, index) => levels[index]);
}

/** 从最优档往外累计；空档没有累计。 */
function totalsOf(
  levels: readonly (OrderBookLevel | undefined)[],
  basis: 'size' | 'quote',
): readonly (number | undefined)[] {
  let sum = 0;
  return levels.map((level) => {
    if (level === undefined) return undefined;
    sum += basis === 'quote' ? level.price * level.size : level.size;
    return sum;
  });
}

/** 最后一档的累计（两侧取大者当深度条 100%）。 */
function lastTotal(totals: readonly (number | undefined)[]): number {
  for (let at = totals.length - 1; at >= 0; at -= 1) {
    const value = totals[at];
    if (value !== undefined) return value;
  }
  return 0;
}

/**
 * 盘口阶梯。
 * @param props - 见 {@link OrderBookProps}。
 * @returns 表头 + 卖盘 + 中间条 + 买盘。
 */
export const OrderBook = memo(function OrderBook(props: OrderBookProps): ReactElement {
  useUiPrimitivesStyles();
  const {
    asks, bids, rows = 5, columns, format, totalBasis = 'size',
    levelLabel, mid, askColor, bidColor, testIds, className, label,
  } = props;
  const askLevels = useMemo(() => padLevels(asks, rows), [asks, rows]);
  const bidLevels = useMemo(() => padLevels(bids, rows), [bids, rows]);
  const askTotals = useMemo(() => totalsOf(askLevels, totalBasis), [askLevels, totalBasis]);
  const bidTotals = useMemo(() => totalsOf(bidLevels, totalBasis), [bidLevels, totalBasis]);
  const maxTotal = Math.max(lastTotal(askTotals), lastTotal(bidTotals));

  const row = (side: 'ask' | 'bid', level: number, index: number): ReactElement => {
    const definedSide = side === 'ask' ? askLevels : bidLevels;
    const totals = side === 'ask' ? askTotals : bidTotals;
    const value = definedSide[index];
    const levelText = levelLabel?.(side, level);
    return (
      <LevelRow
        key={`${side}:${level}`}
        side={side}
        level={level}
        {...(levelText === undefined ? {} : { levelText })}
        {...(value === undefined ? {} : { price: value.price, size: value.size })}
        {...(totals[index] === undefined ? {} : { total: totals[index] })}
        maxTotal={maxTotal}
        format={format}
        {...(side === 'ask'
          ? (askColor === undefined ? {} : { tone: askColor })
          : (bidColor === undefined ? {} : { tone: bidColor }))}
        {...(testIds?.row === undefined ? {} : { testId: testIds.row(side, level) })}
      />
    );
  };

  return (
    <div
      className={clsx('dsh-invest-ui-book', levelLabel !== undefined && 'is-leveled', className)}
      role="table"
      aria-label={label}
    >
      <div className="dsh-invest-ui-book-head" role="row" data-testid={testIds?.head}>
        {levelLabel === undefined ? null : <span className="dsh-invest-ui-book-head-label" role="columnheader" />}
        <span role="columnheader">{columns.price}</span>
        <span role="columnheader">{columns.size}</span>
        <span role="columnheader">{columns.total}</span>
      </div>
      {askLevels.map((_, index) => ({ index })).reverse().map(({ index }, at) => (
        row('ask', askLevels.length - at, index)
      ))}
      {mid === undefined ? null : (
        <div className="dsh-invest-ui-book-mid" role="row" data-testid={testIds?.mid}>
          <span role="cell" data-testid={testIds?.bestBid}>{mid.bid}</span>
          <span role="cell" data-testid={testIds?.bestAsk}>{mid.ask}</span>
          <span role="cell" data-testid={testIds?.spread}>{mid.spread}</span>
        </div>
      )}
      {bidLevels.map((_, index) => row('bid', index + 1, index))}
    </div>
  );
});
