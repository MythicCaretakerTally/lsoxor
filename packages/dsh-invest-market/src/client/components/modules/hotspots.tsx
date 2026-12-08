// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 两组板块热点：行业与概念。
 *
 * 行内色带按该组最大涨跌幅归一（开方压缩）：一个 15% 的异常值不该把其余板块压成
 * 细线，读者要能比较「第二热的和第三热的差多少」。
 *
 * @module dsh-invest-market/client/components/modules/hotspots
 */

import type { ReactNode } from 'react';
import { formatPct, toneOf } from '../../format.ts';
import type { Translate } from '../../i18n.ts';
import type { HotspotGroup, HotspotsPayload } from '../../market-data.ts';
import type { OpenInstrumentTarget } from '../../types.ts';
import { boardTargetOf } from '../../instrument-target.ts';
import { Card, EmptyState, RetryNotice, Row, listOf } from './shared.tsx';

/** 两组板块热点。 */
export const HOTSPOT_GROUPS: readonly HotspotGroup[] = ['industry', 'concept'];

/** 两组板块热点：行内色带按该组最大涨跌幅归一（开方压缩，免得一个 15% 的异常值把其余压成细线）。 */
export function HotspotsGrid(props: {
  value: HotspotsPayload;
  t: Translate;
  retry: () => void;
  closed: boolean;
  onOpenInstrument?: (target: OpenInstrumentTarget) => void;
}): ReactNode {
  const { value, t, retry, closed } = props;
  const unavailable = listOf<HotspotGroup>(value.unavailable);
  return (
    <div className="dsh-invest-market-hotspots">
      {HOTSPOT_GROUPS.map((group) => {
        const missing = unavailable.includes(group);
        const rows = listOf(value[group]).map((row) => ({ ...row, target: boardTargetOf(row) }));
        const peak = rows.reduce((max, row) => Math.max(max, Math.abs(row.changePct)), 0);
        return (
          <Card key={group} module={group} title={t(`hotspots.${group}`)} t={t}>
            {missing ? (
              <RetryNotice t={t} retry={retry} />
            ) : rows.length === 0 ? (
              <EmptyState t={t} closed={closed} />
            ) : (
              <ul className="dsh-invest-market-rows is-heat">
                {rows.map((row, index) => (
                  <Row
                    key={row.code}
                    rank={index + 1}
                    name={row.name}
                    code={row.code}
                    tone={toneOf(row.changePct)}
                    primary={formatPct(row.changePct)}
                    heat={peak > 0 ? Math.sqrt(Math.abs(row.changePct) / peak) : 0}
                    {...(props.onOpenInstrument === undefined || row.target === undefined
                      ? {}
                      : {
                        openLabel: t('instrument.open', { name: row.name }),
                        onOpen: () => { props.onOpenInstrument?.(row.target!); },
                      })}
                  />
                ))}
              </ul>
            )}
          </Card>
        );
      })}
    </div>
  );
}

