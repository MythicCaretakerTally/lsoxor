// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 资产页共用的小件:涨跌配色、数字行与空态块。
 *
 * 数字行是 hero 与组合体共用的同一套排布 —— 同一个指标在页面任何位置都该长得一样。
 *
 * @module dsh-invest-asset/client/components/shared
 */

import type { CSSProperties, ReactElement, ReactNode } from 'react';
import { pnlTone } from '../format.ts';

/**
 * 涨跌配色类。
 * @param value - 盈亏。
 * @returns `up` / `down` / `flat` 的类名。
 */
export function toneClass(value: number): string {
  const tone = pnlTone(value);
  if (tone === 'up') return 'dsh-invest-asset-up';
  if (tone === 'down') return 'dsh-invest-asset-down';
  return 'dsh-invest-asset-flat';
}

/** 数字行里的一格。 */
export interface StatCell {
  readonly key: string;
  readonly label: string;
  readonly value: string;
  /** 第二行:标的名这类附带信息。 */
  readonly sub?: string;
  /** 盈亏类指标的配色档。 */
  readonly tone?: 'up' | 'down' | 'flat';
}

/** 数字行 props。 */
export interface StatRowProps {
  readonly cells: readonly StatCell[];
  /** 组合体里的紧凑版:去掉上下分隔线。 */
  readonly inline?: boolean;
}

/**
 * 一行指标(标签在上、值在下)。
 * @param props - 见 {@link StatRowProps}。
 * @returns 数字行。
 */
export function StatRow(props: StatRowProps): ReactElement {
  return (
    <dl
      className={`dsh-invest-asset-stats${props.inline === true ? ' is-inline' : ''}`}
      style={{ '--asset-stat-cols': Math.min(props.cells.length, 6) } as CSSProperties}
    >
      {props.cells.map((cell) => (
        <div className="dsh-invest-asset-stat" key={cell.key}>
          <dt className="dsh-invest-asset-stat-label">{cell.label}</dt>
          <dd className={`dsh-invest-asset-stat-value${cell.tone === undefined ? '' : ` dsh-invest-asset-${cell.tone}`}`}>
            {cell.value}
            {cell.sub === undefined ? null : <span className="dsh-invest-asset-stat-sub">{cell.sub}</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** 空态块 props。 */
export interface EmptyBlockProps {
  readonly title: string;
  readonly hint?: string;
  readonly action?: ReactNode;
}

/**
 * 空态:一句判断 + 一条出路。
 * @param props - 见 {@link EmptyBlockProps}。
 * @returns 空态块。
 */
export function EmptyBlock(props: EmptyBlockProps): ReactElement {
  return (
    <div className="dsh-invest-asset-empty">
      <div className="dsh-invest-asset-empty-title">{props.title}</div>
      {props.hint === undefined ? null : <div className="dsh-invest-asset-empty-hint">{props.hint}</div>}
      {props.action ?? null}
    </div>
  );
}
