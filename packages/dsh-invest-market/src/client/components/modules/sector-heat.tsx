/**
 * 板块热力：一张按涨跌幅着色的行业网格。
 *
 * 榜单回答「谁排第一」，热力图回答「整片市场长什么样」：48 个行业铺开之后，
 * 一眼能看出是全面开花、二八分化还是一片绿。格子大小一致，颜色深浅按组内最大
 * 幅度归一（开方压缩），金额是当日主力净额。
 *
 * @module dsh-invest-market/client/components/modules/sector-heat
 */

import type { ReactNode } from 'react';
import { formatAmount, formatPct, toneOf, type Tone } from '../../format.ts';
import type { Translate } from '../../i18n.ts';
import type { BoardFlowPayload, BoardFlowRow } from '../../market-data.ts';
import type { OpenInstrumentTarget } from '../../types.ts';
import { boardTargetOf } from '../../instrument-target.ts';
import { EmptyState, listOf } from './shared.tsx';

/** 颜色分四档；再细分人眼也读不出来，只会让相邻格子的差异变成噪声。 */
const TINT_LEVELS = 4;

/** 一个格子的颜色档。 */
function tintOf(changePct: number, peak: number): number {
  const ratio = peak <= 0 ? 0 : Math.sqrt(Math.abs(changePct) / peak);
  return Math.min(TINT_LEVELS, Math.max(1, Math.ceil(ratio * TINT_LEVELS)));
}

/** 板块热力网格。 */
export function SectorHeatmap(props: {
  readonly value: BoardFlowPayload;
  readonly t: Translate;
  readonly locale: string;
  readonly closed: boolean;
  readonly onOpenInstrument?: (target: OpenInstrumentTarget) => void;
}): ReactNode {
  const { t, locale, closed } = props;
  const rows = listOf(props.value.rows).filter(
    (row): row is BoardFlowRow & { changePct: number } => typeof row?.changePct === 'number',
  );
  if (rows.length === 0) return <EmptyState t={t} closed={closed} />;
  const peak = rows.reduce((max, row) => Math.max(max, Math.abs(row.changePct)), 0);
  const sorted = [...rows].sort((a, b) => b.changePct - a.changePct);
  return (
    <div
      className="dsh-invest-market-heat"
      role="group"
      aria-label={t('sectorHeat.aria', { count: String(sorted.length) })}
    >
      {sorted.map((row) => {
        const tone: Tone = toneOf(row.changePct);
        const cellClass = tone === 'flat'
          ? 'dsh-invest-market-heat-cell is-flat'
          : `dsh-invest-market-heat-cell is-${tone}-${tintOf(row.changePct, peak)}`;
        const content = (
          <>
            <span className="dsh-invest-market-heat-name">{row.name}</span>
            <span className={`dsh-invest-market-heat-pct is-${tone}`}>{formatPct(row.changePct)}</span>
            {row.mainNet === undefined ? null : (
              <span className="dsh-invest-market-heat-flow">{formatAmount(row.mainNet, locale)}</span>
            )}
          </>
        );
        const target = boardTargetOf(row);
        if (props.onOpenInstrument === undefined || target === undefined) {
          return <div key={row.code} className={cellClass} data-board={row.code}>{content}</div>;
        }
        return (
          <button
            key={row.code}
            type="button"
            className={`${cellClass} is-clickable`}
            data-board={row.code}
            aria-label={t('instrument.open', { name: row.name })}
            onClick={() => { props.onOpenInstrument?.(target); }}
          >
            {content}
          </button>
        );
      })}
    </div>
  );
}
