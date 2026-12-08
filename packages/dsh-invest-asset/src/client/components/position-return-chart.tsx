// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 持仓详情下方的一段收益曲线：左轴盈亏金额，右轴收益率；0 与 0% 都在轴上。
 * @module dsh-invest/client/components/position-return-chart
 */

import type { ReactElement } from 'react';
import { formatMoney } from '../format.ts';
import type { Translate } from '../i18n.ts';
import { ValueHoverChart } from 'dsh-invest-ui-primitives';

export interface PositionReturnPoint {
  readonly at: number;
  readonly pnl: number;
}

export function PositionReturnChart({ points, cost, xs, t, locale }: {
  readonly points: readonly PositionReturnPoint[];
  readonly cost: number | undefined;
  readonly xs?: readonly number[];
  readonly t: Translate;
  readonly locale: 'zh' | 'en';
}): ReactElement {
  const format = (value: number | undefined): string => {
    if (value === undefined) return '—';
    const normalized = Math.abs(value) < 0.005 ? 0 : value;
    const amount = formatMoney(normalized, '');
    return normalized > 0 ? `+${amount}` : amount;
  };
  return (
    <ValueHoverChart
      points={points.map((point) => ({ at: point.at, value: point.pnl }))}
      {...(xs === undefined ? {} : { xs })}
      locale={locale}
      labels={{
        loading: t('quoteHover.chart.loading'),
        empty: t('quoteHover.chart.empty'),
        error: t('quoteHover.chart.error'),
      }}
      formatValue={format}
      rightReference={0}
      rightBase={cost}
      {...(cost === undefined ? {} : { minPad: Math.max(cost * 0.01, 0.000001) })}
      testId="position-return-chart"
      status={points.length === 0 ? 'empty' : 'ready'}
    />
  );
}
