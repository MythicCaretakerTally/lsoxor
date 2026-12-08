/**
 * 资产页的 hero:主数字、多空构成带与数字行。
 *
 * 账户切片的主数字是权益(策略不拥有资金,所以策略切片画毛敞口);构成带一律按
 * `notional` 算多空,不用 `weight` —— 两个切片的分母不同。
 *
 * @module dsh-invest-asset/client/components/hero
 */

import { memo, type ReactElement } from 'react';
import {
  MISSING,
  formatMoney,
  formatMultiple,
  formatShare,
  formatSignedMoney,
  pnlTone,
} from '../format.ts';
import type { Translate } from '../i18n.ts';
import type {
  AssetComposition,
  AssetConcentration,
  AssetSlice,
  AssetTotals,
} from '../model.ts';
import { StatRow, type StatCell } from './shared.tsx';

/** hero props。 */
export interface AssetHeroProps {
  readonly slice: AssetSlice;
  readonly loaded: boolean;
  readonly totals: AssetTotals;
  readonly composition: AssetComposition;
  readonly concentration?: AssetConcentration;
  readonly t: Translate;
}

/** 构成带。 */
function CompositionBand(props: {
  readonly composition: AssetComposition;
  readonly loaded: boolean;
  readonly t: Translate;
}): ReactElement | null {
  const { composition, loaded, t } = props;
  /*
   * 没有持仓时整条带子不画:下面持仓表的空行已经把「没有持仓」说过了,
   * 再画一条空轨道加一句同样的话只是重复。
   */
  if (loaded && composition.gross === 0) return null;
  const has = loaded && composition.gross > 0;
  const longPct = has ? composition.longPct : 0;
  const shortPct = has ? composition.shortPct : 0;
  const longText = t('asset.composition.long', { pct: formatShare(longPct) });
  const shortText = t('asset.composition.short', { pct: formatShare(shortPct) });
  return (
    <div className="dsh-invest-asset-band">
      <div
        className="dsh-invest-asset-band-track"
        role={has ? 'img' : undefined}
        aria-label={has ? t('asset.composition.aria', { long: formatShare(longPct), short: formatShare(shortPct) }) : undefined}
      >
        {has && longPct > 0
          ? <span className="dsh-invest-asset-band-seg is-long" style={{ flexGrow: longPct }} />
          : null}
        {has && shortPct > 0
          ? <span className="dsh-invest-asset-band-seg is-short" style={{ flexGrow: shortPct }} />
          : null}
      </div>
      <div className="dsh-invest-asset-band-legend">
        {has ? (
          <>
            <span className="dsh-invest-asset-band-item">
              <i className="dsh-invest-asset-band-dot is-long" aria-hidden="true" />
              {longText}
            </span>
            <span className="dsh-invest-asset-band-item">
              <i className="dsh-invest-asset-band-dot is-short" aria-hidden="true" />
              {shortText}
            </span>
          </>
        ) : (
          <span className="dsh-invest-asset-band-empty">{MISSING}</span>
        )}
      </div>
    </div>
  );
}

/**
 * 资产 hero。
 * @param props - 见 {@link AssetHeroProps}。
 * @returns hero、构成带与数字行。
 */
function AssetHeroView(props: AssetHeroProps): ReactElement {
  const { slice, loaded, totals, composition, concentration, t } = props;
  const money = (value: number | undefined): string => (loaded ? formatMoney(value) : MISSING);
  const signed = (value: number): string => (loaded ? formatSignedMoney(value) : MISSING);

  const equity = slice === 'account' ? totals.equity : undefined;
  const leverage = loaded && totals.equity !== undefined && totals.equity > 0
    ? totals.gross / totals.equity
    : undefined;
  const concentrationShare = concentration?.share;

  const cells: StatCell[] = [];
  if (slice === 'account') {
    cells.push({ key: 'gross', label: t('asset.stat.gross'), value: money(totals.gross) });
    cells.push({ key: 'net', label: t('asset.stat.net'), value: signed(totals.net) });
  }
  cells.push({
    key: 'unrealized',
    label: t('asset.stat.unrealized'),
    value: signed(totals.unrealizedPnl),
    tone: pnlTone(totals.unrealizedPnl),
  });
  cells.push({
    key: 'realized',
    label: t('asset.stat.realized'),
    value: signed(totals.realizedPnl),
    tone: pnlTone(totals.realizedPnl),
  });
  if (slice === 'account') {
    cells.push({
      key: 'leverage',
      label: t('asset.stat.leverage'),
      value: formatMultiple(leverage),
    });
  }
  cells.push({
    key: 'concentration',
    label: t('asset.stat.concentration'),
    value: formatShare(concentrationShare),
    ...(concentration === undefined ? {} : { sub: concentration.instrument.ticker }),
  });

  return (
    <section className="dsh-invest-asset-hero" aria-label={t(slice === 'account' ? 'asset.hero.equity' : 'asset.hero.gross')}>
      <div className="dsh-invest-asset-hero-main">
        <div className="dsh-invest-asset-hero-label">
          {t(slice === 'account' ? 'asset.hero.equity' : 'asset.hero.gross')}
        </div>
        <div className="dsh-invest-asset-hero-value">
          {slice === 'account' ? money(equity) : money(totals.gross)}
        </div>
        <div className="dsh-invest-asset-hero-sub">
          {slice === 'account' ? (
            <>
              <span className="dsh-invest-asset-hero-sub-item">
                {t('asset.hero.cash', { value: money(totals.cash) })}
              </span>
              {loaded && totals.count > 1 ? (
                <span className="dsh-invest-asset-hero-sub-item">
                  {t('asset.hero.accounts', { n: totals.count })}
                </span>
              ) : null}
            </>
          ) : (
            <>
              <span className="dsh-invest-asset-hero-sub-item">
                {t('asset.hero.net', { value: signed(totals.net) })}
              </span>
              {loaded && totals.count > 1 ? (
                <span className="dsh-invest-asset-hero-sub-item">
                  {t('asset.hero.strategies', { n: totals.count })}
                </span>
              ) : null}
            </>
          )}
        </div>
      </div>
      <CompositionBand composition={composition} loaded={loaded} t={t} />
      <StatRow cells={cells} />
    </section>
  );
}

/** memo 包装：数字没变的帧不重画 hero。 */
export const AssetHero = memo(AssetHeroView);
