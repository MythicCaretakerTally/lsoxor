// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 名单卡共用的排版：「共 N 条」+ 若干行，行可点进标的详情。
 *
 * 只被卡片消费，不是对外契约；`ListRow.cells` 的格数必须与表格的列定义一致，
 * 否则同一张表里各行的格子会错位（grid 是按列铺的）。
 *
 * @module dsh-invest-provider-eastmoney/client/cards/list-body
 */

import type { ReactElement } from 'react';
import type { HomeCardProps } from 'dsh-invest-home/client/service';
import type { InstrumentRowTarget } from '../../shared/descriptor.ts';
import type { Translate } from './common.tsx';

/** 卡片最多画 5 行。 */
export const CARD_ROWS = 5;

/** 详情最多画 100 行（与 dataset 的 limit 上限一致）。 */
export const DETAIL_ROWS = 100;

/** 列表里的一行。 */
export interface ListRow {
  readonly key: string;
  readonly ticker?: string;
  /** 打开详情用的结构化目标；随行一起造，点击时不再从 ticker 恢复。 */
  readonly target?: InstrumentRowTarget;
  readonly title: string;
  readonly meta?: string;
  /** 逐格文本；格数必须与表格的列定义一致。 */
  readonly cells: readonly string[];
  /** 逐格颜色类（与 `cells` 同长；空串表示不上色）。 */
  readonly tones?: readonly string[];
}

/** 「共 N 条」那一行。 */
export function CountLine(
  props: { readonly t: Translate; readonly label: string; readonly count: number },
): ReactElement {
  return (
    <div className="dsh-invest-eastmoney-count">
      <span className="dsh-invest-eastmoney-count-label">{props.label}</span>
      <span className="dsh-invest-eastmoney-count-value">
        {props.t('list.countValue', { count: props.count })}
      </span>
    </div>
  );
}

/** 一张名单表（可带表头）。 */
export function ListTable(props: {
  readonly rows: readonly ListRow[];
  readonly table: string;
  readonly headers?: readonly string[];
  openInstrument: HomeCardProps['openInstrument'];
}): ReactElement {
  const rowClass = `dsh-invest-eastmoney-row dsh-invest-eastmoney-row-${props.table}`;
  return (
    <div className="dsh-invest-eastmoney-table" data-table={props.table}>
      {props.headers === undefined ? null : (
        <div className={`dsh-invest-eastmoney-head dsh-invest-eastmoney-row-${props.table}`}>
          {props.headers.map((header, at) => (
            <span key={header} className={at === 0 ? undefined : 'dsh-invest-eastmoney-num'}>{header}</span>
          ))}
        </div>
      )}
      {props.rows.map((row) => (
        <button
          key={row.key}
          type="button"
          className={rowClass}
          data-card-interactive="true"
          data-ticker={row.ticker}
          onClick={() => {
            if (row.target === undefined) return;
            props.openInstrument(row.target, undefined, row.title);
          }}
        >
          <span className="dsh-invest-eastmoney-name" title={row.title}>
            <span>{row.title}</span>
            {row.meta === undefined ? null : (
              <span className="dsh-invest-eastmoney-ticker" title={row.meta}>{row.meta}</span>
            )}
          </span>
          {row.cells.map((cell, at) => (
            <span key={`${row.key}:${String(at)}`} className={`dsh-invest-eastmoney-num ${row.tones?.[at] ?? ''}`}>
              {cell}
            </span>
          ))}
        </button>
      ))}
    </div>
  );
}
