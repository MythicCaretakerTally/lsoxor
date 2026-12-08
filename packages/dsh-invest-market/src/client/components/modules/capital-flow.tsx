/**
 * 主力资金：净流入榜。
 *
 * 载荷是**个股级**的一张表（每行一只票的净流入与净占比），不是「大盘资金净流入」
 * 那一个数。所以这里只写「主力净流入榜」，不把榜单合计冒充成全市场 —— 那需要
 * 另一条 dataset。金额的方向决定红绿，净占比作为次要值自己带颜色。
 *
 * @module dsh-invest-market/client/components/modules/capital-flow
 */

import { useMemo, type ReactNode } from 'react';
import { formatAmount, formatPct, toneOf } from '../../format.ts';
import type { Translate } from '../../i18n.ts';
import type { CapitalFlowPayload } from '../../market-data.ts';
import type { OpenInstrumentTarget } from '../../types.ts';
import { aShareStockTargetOf } from '../../instrument-target.ts';
import { EmptyState, Row, listOf } from './shared.tsx';

/** 净流入榜。 */
export function CapitalFlowList(props: {
  readonly value: CapitalFlowPayload;
  readonly t: Translate;
  readonly locale: string;
  readonly closed: boolean;
  readonly onOpenInstrument?: (target: OpenInstrumentTarget) => void;
}): ReactNode {
  const rows = useMemo(() => listOf(props.value.rows).flatMap((row) => {
    const net = row.mainNet ?? row.netAmount;
    if (net === undefined) return [];
    const pct = row.mainPct ?? row.netPct;
    return [{ ...row, net, pct, target: aShareStockTargetOf(row) }];
  }), [props.value.rows]);
  if (rows.length === 0) return <EmptyState t={props.t} closed={props.closed} />;
  return (
    <ul className="dsh-invest-market-rows">
      {rows.map((row, index) => (
        <Row
          key={row.ticker}
          rank={index + 1}
          name={row.name}
          code={row.ticker}
          tone={toneOf(row.net)}
          primary={formatAmount(row.net, props.locale)}
          secondary={row.pct === undefined ? undefined : formatPct(row.pct)}
          secondaryTone={row.pct === undefined ? undefined : toneOf(row.pct)}
          {...(props.onOpenInstrument === undefined || row.target === undefined
            ? {}
            : {
              openLabel: props.t('instrument.open', { name: row.name }),
              onOpen: () => { props.onOpenInstrument?.(row.target!); },
            })}
        />
      ))}
    </ul>
  );
}
