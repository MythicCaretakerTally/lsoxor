// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 热门板块：行业板块涨幅榜（附领涨股或主力净流入）。
 *
 * 与「板块热点」（东财的行业/概念热榜）不是一回事：这里是**行业板块**按涨幅排的
 * 一张榜，行里带领涨股与主力净流入。两者并列放在「板块」段里，一个回答「哪个概念
 * 热」，一个回答「哪些行业在涨、谁带的头」。
 *
 * @module dsh-invest-market/client/components/modules/hot-sectors
 */

import { useMemo, type ReactNode } from 'react';
import { formatAmount, formatPct, toneOf } from '../../format.ts';
import type { Translate } from '../../i18n.ts';
import type { HotSectorsPayload } from '../../market-data.ts';
import type { OpenInstrumentTarget } from '../../types.ts';
import { boardTargetOf } from '../../instrument-target.ts';
import { EmptyState, Row, listOf } from './shared.tsx';

/** 热门板块榜。 */
export function HotSectorList(props: {
  readonly value: HotSectorsPayload;
  readonly t: Translate;
  readonly locale: string;
  readonly closed: boolean;
  readonly onOpenInstrument?: (target: OpenInstrumentTarget) => void;
}): ReactNode {
  const rows = useMemo(() => listOf(props.value.rows).map((row) => ({ ...row, target: boardTargetOf(row) })), [props.value.rows]);
  if (rows.length === 0) return <EmptyState t={props.t} closed={props.closed} />;
  return (
    <ul className="dsh-invest-market-rows">
      {rows.map((row, index) => (
        <Row
          key={row.code}
          rank={index + 1}
          name={row.name}
          code={row.code}
          tone={toneOf(row.changePct)}
          primary={formatPct(row.changePct)}
          secondary={row.leader ?? (row.inflow === undefined ? undefined : formatAmount(row.inflow, props.locale))}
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
