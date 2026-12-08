// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 逐笔成交表：表头、按笔的行、最新在上。
 *
 * 行以成交 id 为 key；新的一笔只挂一行并播一次入场动画，已有行不重渲染。
 * 格式化、单位、买卖色由调用方给，组件不读市场/语言。
 *
 * @module dsh-invest-ui-primitives/trade-tape
 */

import { memo, type ReactElement, type ReactNode } from 'react';
import { clsx } from 'clsx';
import { useUiPrimitivesStyles } from './use-styles.ts';

/** 一笔成交；`size` 是基础资产量。 */
export interface TradeTapeRow {
  readonly id: string;
  /** 上游成交时间（epoch ms）。 */
  readonly timestamp: number;
  readonly price: number;
  readonly size: number;
  readonly side?: 'buy' | 'sell';
}

/** 三列格式化；`time` 由调用方绑定时区。 */
export interface TradeTapeFormat {
  readonly time: (timestamp: number) => string;
  readonly price: (value: number) => string;
  readonly size: (value: number) => string;
}

/** 表头三列。 */
export interface TradeTapeColumns {
  readonly time: string;
  readonly price: string;
  readonly size: string;
}

/** 测试/诊断锚点。 */
export interface TradeTapeTestIds {
  readonly count?: string;
  readonly columns?: string;
  readonly row?: string;
}

/** 逐笔表入参。 */
export interface TradeTapeProps {
  /** 最新在前。 */
  readonly rows: readonly TradeTapeRow[];
  readonly columns: TradeTapeColumns;
  readonly title: string;
  /** 条数；0/缺省不画。 */
  readonly count?: number;
  /** 没有成交时画什么（加载/失败/空态由调用方给）。 */
  readonly empty?: ReactNode;
  readonly format: TradeTapeFormat;
  /** 主买/主卖色；可以是 CSS 变量。未知方向不着色。 */
  readonly buyColor?: string;
  readonly sellColor?: string;
  readonly testIds?: TradeTapeTestIds;
  readonly className?: string;
  readonly label?: string;
}

/**
 * 一行；只比较原始值。
 *
 * 父级每来一笔都会重建 `rows` 数组（甚至整行对象），按对象引用比会让 60 行全部
 * 重渲染；这里把 id/时间/价/量/方向拆成基本类型，未变的行 memo 直接跳过。
 */
const TapeRow = memo(function TapeRow(props: {
  readonly timestamp: number;
  readonly price: number;
  readonly size: number;
  readonly side?: 'buy' | 'sell';
  readonly format: TradeTapeFormat;
  readonly tone?: string;
  readonly testId?: string;
}): ReactElement {
  const { timestamp, price, size, side, format, tone, testId } = props;
  return (
    <div className="dsh-invest-ui-tape-row" data-side={side ?? 'unknown'} role="row" data-testid={testId}>
      <span className="dsh-invest-ui-tape-time" role="cell">{format.time(timestamp)}</span>
      <span
        className="dsh-invest-ui-tape-price"
        role="cell"
        style={tone === undefined ? undefined : { color: tone }}
      >
        {format.price(price)}
      </span>
      <span className="dsh-invest-ui-tape-size" role="cell">{format.size(size)}</span>
    </div>
  );
});

/**
 * 逐笔成交表。
 * @param props - 见 {@link TradeTapeProps}。
 * @returns 标题 + 表头 + 行。
 */
export const TradeTape = memo(function TradeTape(props: TradeTapeProps): ReactElement {
  useUiPrimitivesStyles();
  const {
    rows, columns, title, count, empty, format, buyColor, sellColor, testIds, className, label,
  } = props;
  return (
    <div className={clsx('dsh-invest-ui-tape', className)}>
      <div className="dsh-invest-ui-tape-head">
        <span className="dsh-invest-ui-tape-title">{title}</span>
        {count === undefined || count <= 0 ? null : (
          <span className="dsh-invest-ui-tape-count" data-testid={testIds?.count}>{count}</span>
        )}
      </div>
      {rows.length === 0 ? empty : (
        <div className="dsh-invest-ui-tape-table" role="table" aria-label={label}>
          <div className="dsh-invest-ui-tape-columns" role="row" data-testid={testIds?.columns}>
            <span role="columnheader">{columns.time}</span>
            <span role="columnheader">{columns.price}</span>
            <span role="columnheader">{columns.size}</span>
          </div>
          <div className="dsh-invest-ui-tape-list" role="rowgroup">
            {rows.map((trade) => (
              <TapeRow
                key={trade.id}
                timestamp={trade.timestamp}
                price={trade.price}
                size={trade.size}
                {...(trade.side === undefined ? {} : { side: trade.side })}
                format={format}
                {...(trade.side === 'buy'
                  ? (buyColor === undefined ? {} : { tone: buyColor })
                  : trade.side === 'sell'
                    ? (sellColor === undefined ? {} : { tone: sellColor })
                    : {})}
                {...(testIds?.row === undefined ? {} : { testId: testIds.row })}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
});
