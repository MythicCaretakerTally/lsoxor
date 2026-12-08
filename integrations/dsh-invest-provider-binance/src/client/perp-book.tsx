// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Binance 永续票据右侧的盘口。
 *
 * 和通用 `OrderBook` 的差异是币安 App 的两块：资金费率/倒计时、最新价/标记价，
 * 以及 7 档、价格聚合和深度开关。数据仍由票据拿（book hook + ticker/mark/funding
 * 订阅），这里只画。
 *
 * @module dsh-invest-provider-binance/client/perp-book
 */

import { useEffect, useMemo, useState, type ReactElement } from 'react';
import type { OrderBookLevel, TicketFundingRate } from 'dsh-invest-executor-ui';
import type { Translate } from 'dsh-invest-executor-ticket';

export interface BinancePerpBookProps {
  readonly t?: Translate;
  readonly levels: readonly OrderBookLevel[];
  readonly priceUnit: string;
  readonly instrument: string;
  readonly loading?: boolean;
  readonly last?: number;
  readonly lastTone?: 'up' | 'down' | 'flat';
  readonly mark?: number;
  readonly funding?: TicketFundingRate;
}

type Side = 'bid' | 'ask';

interface Row {
  readonly price: number;
  readonly qty: number;
  readonly side: Side;
}

function numeric(value: string | number | undefined): number | undefined {
  if (value === undefined || value === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function priceDigitsOf(levels: readonly OrderBookLevel[]): number {
  let digits = 0;
  for (const level of levels) {
    const fraction = String(level.price).split('.')[1];
    digits = Math.max(digits, fraction === undefined ? 0 : fraction.length);
  }
  return Math.max(0, Math.min(8, digits));
}

function stepsOf(digits: number): number[] {
  const base = 10 ** -digits;
  return [base, base * 10, base * 100].filter((value, index, all) => all.indexOf(value) === index);
}

function formatPrice(value: number, digits: number, locale: string | undefined): string {
  return value.toLocaleString(locale, { minimumFractionDigits: Math.min(8, digits), maximumFractionDigits: Math.min(8, digits) });
}

function formatQty(value: number): string {
  if (value >= 1000) return `${(value / 1000).toFixed(2)}K`;
  if (value >= 1) return value.toFixed(2).replace(/\.?0+$/u, '');
  return value.toPrecision(3).replace(/0+$/u, '').replace(/\.$/u, '');
}

function formatRate(rate: number): string {
  return `${(rate * 100).toFixed(5)}%`;
}

function formatCountdown(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '00:00:00';
  const total = Math.floor(ms / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return [hours, minutes, seconds].map((value) => String(value).padStart(2, '0')).join(':');
}

function aggregate(levels: readonly OrderBookLevel[], step: number): Row[] {
  const buckets = new Map<string, Row>();
  for (const level of levels) {
    const price = numeric(level.price);
    const qty = numeric(level.qty);
    if (price === undefined || qty === undefined || qty <= 0) continue;
    const rounded = Math.round(price / step) * step;
    const key = `${level.side}:${rounded}`;
    const current = buckets.get(key);
    if (current === undefined) buckets.set(key, { price: rounded, qty, side: level.side });
    else buckets.set(key, { ...current, qty: current.qty + qty });
  }
  return [...buckets.values()];
}

function numberLocale(t: Translate | undefined): string {
  return t?.locale === 'en' ? 'en-US' : 'zh-CN';
}

export function BinancePerpBook(props: BinancePerpBookProps): ReactElement {
  const { t, levels, priceUnit, instrument, loading } = props;
  const digits = useMemo(() => priceDigitsOf(levels), [levels]);
  const steps = useMemo(() => stepsOf(digits), [digits]);
  const [step, setStep] = useState<number>(() => steps[0] ?? 0.1);
  const [showDepth, setShowDepth] = useState(true);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    setStep(steps[0] ?? 0.1);
  }, [instrument, steps]);

  useEffect(() => {
    const timer = setInterval(() => { setNow(Date.now()); }, 1_000);
    return () => { clearInterval(timer); };
  }, []);

  const rows = useMemo(() => aggregate(levels, step), [levels, step]);
  const asks = rows.filter((row) => row.side === 'ask').sort((left, right) => right.price - left.price).slice(0, 7);
  const bids = rows.filter((row) => row.side === 'bid').sort((left, right) => right.price - left.price).slice(0, 7);
  const valueOf = (row: Row): number => row.qty * row.price;
  const askMax = asks.reduce((max, row) => Math.max(max, valueOf(row)), 0);
  const bidMax = bids.reduce((max, row) => Math.max(max, valueOf(row)), 0);
  const askTotal = asks.reduce((sum, row) => sum + valueOf(row), 0);
  const bidTotal = bids.reduce((sum, row) => sum + valueOf(row), 0);
  const total = askTotal + bidTotal;
  const bidShare = total > 0 ? Math.round((bidTotal / total) * 100) : undefined;
  const locale = numberLocale(t);
  const stepDigits = Math.max(0, Math.min(8, -Math.floor(Math.log10(step))));
  const bestAsk = asks[asks.length - 1]?.price;
  const bestBid = bids[0]?.price;
  const mid = bestAsk !== undefined && bestBid !== undefined ? (bestAsk + bestBid) / 2 : bestAsk ?? bestBid;
  const last = props.last ?? mid;
  const tone = props.lastTone ?? 'flat';

  const row = (entry: Row, sideMax: number): ReactElement => {
    const width = sideMax > 0 ? Math.max(2, Math.min(100, (valueOf(entry) / sideMax) * 100)) : 0;
    return (
      <div key={`${entry.side}:${entry.price}`} className="dsh-invest-binance-perp-book-row" data-book-row data-side={entry.side}>
        {showDepth ? <i className="dsh-invest-binance-perp-book-depth" data-side={entry.side} style={{ width: `${width}%` }} aria-hidden="true" /> : null}
        <span className="dsh-invest-binance-perp-book-price" data-side={entry.side}>{formatPrice(entry.price, stepDigits, locale)}</span>
        <span className="dsh-invest-binance-perp-book-qty">{formatQty(valueOf(entry))}</span>
      </div>
    );
  };

  return (
    <div className="dsh-invest-binance-perp-book" data-binance-perp-book>
      <div className="dsh-invest-binance-perp-book-funding">
        <span className="dsh-invest-binance-perp-book-funding-label">
          {t?.('executor.funding.title') ?? '资金费率 (8时)/倒计时'}
        </span>
        <b>
          {props.funding === undefined ? '—' : formatRate(props.funding.fundingRate)}
          <span>/</span>
          {props.funding?.nextFundingTime === undefined ? '--:--:--' : formatCountdown(props.funding.nextFundingTime - now)}
        </b>
      </div>
      <div className="dsh-invest-binance-perp-book-head">
        <span>{t?.('executor.book.orderPrice') ?? '委托价格'} ({priceUnit})</span>
        <span>{t?.('executor.book.qty') ?? '数量'} ({priceUnit})</span>
      </div>
      {loading && levels.length === 0 ? (
        <div className="dsh-invest-binance-perp-book-empty" data-ob-loading>
          {t?.('executor.book.loading') ?? '正在读取盘口…'}
        </div>
      ) : levels.length === 0 ? (
        <div className="dsh-invest-binance-perp-book-empty" data-ob-empty>
          {t?.('executor.book.emptyTitle') ?? '暂无盘口'}
        </div>
      ) : (
        <>
          <div className="dsh-invest-binance-perp-book-asks" data-ob-asks>{asks.map((entry) => row(entry, askMax))}</div>
          <div className="dsh-invest-binance-perp-book-mid">
            <b data-tone={last === undefined ? 'flat' : tone}>{last === undefined ? '—' : formatPrice(last, digits, locale)}</b>
            {props.mark === undefined ? null : (
              <span className="dsh-invest-binance-perp-book-mark" title={t?.('executor.book.mark') ?? '标记价'}>
                {formatPrice(props.mark, digits, locale)}
              </span>
            )}
          </div>
          <div className="dsh-invest-binance-perp-book-bids" data-ob-bids>{bids.map((entry) => row(entry, bidMax))}</div>
        </>
      )}
      {bidShare === undefined ? null : (
        <div className="dsh-invest-binance-perp-book-ratio" data-book-ratio>
          <span data-side="bid">{`${String(bidShare)}%`}</span>
          <div className="dsh-invest-binance-perp-book-ratio-bar" aria-hidden="true">
            <i style={{ width: `${bidShare}%` }} />
            <b />
          </div>
          <span data-side="ask">{`${String(100 - bidShare)}%`}</span>
        </div>
      )}
      <div className="dsh-invest-binance-perp-book-foot">
        <label className="dsh-invest-binance-perp-book-step">
          <select
            value={String(step)}
            aria-label={t?.('executor.book.aggregation') ?? '价格聚合'}
            data-ticket-aggregation
            onChange={(event) => { setStep(Number(event.target.value)); }}
          >
            {steps.map((value) => <option key={value} value={value}>{String(value)}</option>)}
          </select>
        </label>
        <button
          className="dsh-invest-binance-perp-book-depth-toggle"
          type="button"
          data-ticket-depth-toggle
          aria-pressed={showDepth}
          aria-label={t?.('executor.book.depth') ?? '深度'}
          title={t?.('executor.book.depth') ?? '深度'}
          onClick={() => { setShowDepth((current) => !current); }}
        >
          <i data-side="ask" /><b data-side="bid" />
        </button>
      </div>
    </div>
  );
}
