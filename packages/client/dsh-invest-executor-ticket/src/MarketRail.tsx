// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import type { ReactElement } from 'react';
import { LOCAL_TRANSLATE, numberLocale, type Translate } from './i18n.ts';
import { OrderBook, type OrderBookLevel } from './OrderBook.tsx';

/** 票据右侧的最新价/买卖一/涨跌幅；与 provider 的 `TicketTicker` 同形。 */
export interface TicketTicker {
  readonly last?: number;
  readonly bid?: number;
  readonly ask?: number;
  readonly changePct?: number;
}

export interface MarketRailProps {
  readonly t?: Translate;
  readonly levels: readonly OrderBookLevel[];
  readonly ticker?: TicketTicker;
  readonly loading?: boolean;
  readonly priceUnit: string;
  readonly quantityUnit?: string;
  readonly instrument?: string;
}

function finite(value: number | undefined): number | undefined {
  return value !== undefined && Number.isFinite(value) ? value : undefined;
}

function bestOf(levels: readonly OrderBookLevel[], side: 'bid' | 'ask'): number | undefined {
  let best: number | undefined;
  for (const level of levels) {
    if (level.side !== side) continue;
    const price = finite(Number(level.price.replaceAll(',', '')));
    if (price === undefined) continue;
    if (side === 'bid') best = best === undefined ? price : Math.max(best, price);
    else best = best === undefined ? price : Math.min(best, price);
  }
  return best;
}

function symbolOf(instrument: string | undefined): string {
  return instrument === undefined ? '' : instrument.replace(/^(?:[a-z][a-z0-9-]*(?::|\.))+/, '');
}

function priceText(value: number | undefined, locale: string): string {
  if (value === undefined) return '—';
  return value.toLocaleString(locale, { maximumFractionDigits: 4 });
}

/**
 * 下单票据右侧的行情栏：最新价/买一/卖一 + 五档盘口。
 *
 * 和 `OrderBook` 分开是为了让 provider 的票据也能复用同一块右侧栏；ticker 缺席
 * 时用盘口最优价/中间价补，盘口也空时保持「—」而不是整栏消失。
 */
export function MarketRail({
  t = LOCAL_TRANSLATE, levels, ticker, loading = false, priceUnit, quantityUnit, instrument,
}: MarketRailProps): ReactElement {
  const locale = numberLocale(t);
  const bid = finite(ticker?.bid) ?? bestOf(levels, 'bid');
  const ask = finite(ticker?.ask) ?? bestOf(levels, 'ask');
  const mid = bid !== undefined && ask !== undefined ? (bid + ask) / 2 : ask ?? bid;
  const last = finite(ticker?.last) ?? mid;
  const change = finite(ticker?.changePct);
  const tone = change === undefined || change === 0 ? 'flat' : change > 0 ? 'up' : 'down';
  return (
    <div className="dsh-invest-ticket-market-rail" data-ticket-market-rail>
      <div className="dsh-invest-ticket-ticker" data-ticket-ticker>
        <div className="dsh-invest-ticket-ticker-head">
          <span>{symbolOf(instrument) === '' ? priceUnit : symbolOf(instrument)}</span>
          <b data-tone={tone} data-ticket-ticker-change>
            {change === undefined ? '—' : `${change > 0 ? '+' : ''}${change.toFixed(2)}%`}
          </b>
        </div>
        <div className="dsh-invest-ticket-ticker-last">
          <span>{t('executor.ticket.ticker.last')}</span>
          <b data-ticket-ticker-last>{priceText(last, locale)}</b>
        </div>
        <div className="dsh-invest-ticket-ticker-pair">
          <span>{t('executor.ticket.ticker.bid')}</span><b data-ticket-ticker-bid>{priceText(bid, locale)}</b>
          <span>{t('executor.ticket.ticker.ask')}</span><b data-ticket-ticker-ask>{priceText(ask, locale)}</b>
        </div>
      </div>
      <OrderBook t={t} levels={levels} priceUnit={priceUnit} {...(quantityUnit === undefined ? {} : { quantityUnit })} {...(instrument === undefined ? {} : { instrument })} loading={loading} />
    </div>
  );
}
