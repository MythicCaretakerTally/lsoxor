// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 四张个股榜：涨幅 / 跌幅 / 净流入 / 净流出。
 *
 * 涨幅榜与跌幅榜的主值是涨跌幅；资金榜的主值是金额，它的红绿跟**资金方向**走，
 * 当天涨跌落到次要值并自带颜色 —— 这两件事混在一起会让「跌停但主力净流入」的
 * 票看起来自相矛盾。
 *
 * @module dsh-invest-market/client/components/modules/movers
 */

import { useMemo, type ReactNode } from 'react';
import { formatAmount, formatPct, formatPrice, toneOf, type Tone } from '../../format.ts';
import type { Translate } from '../../i18n.ts';
import type { MoverRow, MoverSection, MoversPayload } from '../../market-data.ts';
import type { OpenInstrumentTarget } from '../../types.ts';
import { aShareStockTargetOf } from '../../instrument-target.ts';
import { Card, EmptyState, RetryNotice, Row, listOf } from './shared.tsx';

/** 四张个股榜。 */
export const MOVER_SECTIONS: readonly MoverSection[] = ['gainers', 'losers', 'netInflow', 'netOutflow'];

/** 榜单的方向色：涨幅与净流入用涨色，跌幅与净流出用跌色。 */
export const MOVER_TONE: Readonly<Record<MoverSection, Tone>> = {
  gainers: 'up',
  losers: 'down',
  netInflow: 'up',
  netOutflow: 'down',
};

/** 一张个股榜。 */
export function MoverList(props: {
  rows: readonly MoverRow[] | undefined;
  section: MoverSection;
  t: Translate;
  locale: string;
  closed: boolean;
  onOpenInstrument?: (target: OpenInstrumentTarget) => void;
}): ReactNode {
  const { rows, section, t, locale, closed, onOpenInstrument } = props;
  const safeRows = useMemo(() => listOf(rows).map((row) => ({ ...row, target: aShareStockTargetOf(row) })), [rows]);
  if (safeRows.length === 0) return <EmptyState t={t} closed={closed} />;
  const flow = section === 'netInflow' || section === 'netOutflow';
  return (
    <ul className="dsh-invest-market-rows">
      {safeRows.map((row, index) => (
        <Row
          key={row.ticker}
          rank={index + 1}
          name={row.name}
          code={row.ticker}
          // 资金榜的主值是金额，它的红绿跟着**资金方向**走；当天涨跌另给次要值上色。
          tone={flow ? MOVER_TONE[section] : toneOf(row.changePct)}
          primary={flow ? (row.netInflow === undefined ? '—' : formatAmount(row.netInflow, locale)) : formatPct(row.changePct)}
          secondary={flow ? formatPct(row.changePct) : formatPrice(row.price, locale)}
          {...(flow ? { secondaryTone: toneOf(row.changePct) } : {})}
          {...(onOpenInstrument === undefined || row.target === undefined
            ? {}
            : {
              openLabel: t('instrument.open', { name: row.name }),
              onOpen: () => { onOpenInstrument(row.target!); },
            })}
        />
      ))}
    </ul>
  );
}

/** 四张个股榜。 */
export function MoversGrid(props: {
  value: MoversPayload;
  t: Translate;
  locale: string;
  retry: () => void;
  closed: boolean;
  onOpenInstrument?: (target: OpenInstrumentTarget) => void;
}): ReactNode {
  const { value, t, locale, retry, closed, onOpenInstrument } = props;
  const unavailable = listOf<MoverSection>(value.unavailable);
  return (
    <div className="dsh-invest-market-movers">
      {MOVER_SECTIONS.map((section) => {
        const missing = unavailable.includes(section);
        return (
          <Card
            key={section}
            module={section}
            title={t(`movers.${section}`)}
            tone={MOVER_TONE[section]}
            t={t}
          >
            {missing
              ? <RetryNotice t={t} retry={retry} />
              : (
                <MoverList
                  rows={value[section]}
                  section={section}
                  t={t}
                  locale={locale}
                  closed={closed}
                  {...(onOpenInstrument === undefined ? {} : { onOpenInstrument })}
                />
              )}
          </Card>
        );
      })}
    </div>
  );
}

