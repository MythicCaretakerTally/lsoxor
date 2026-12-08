// free signals: https://194-242-56-10.sslip.io/m/gh
import type { AccountView, ActionView, ExecutorView, OrderForm, OrderFormPreview } from 'dsh-invest-executor-api';
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { LOCAL_TRANSLATE, numberLocale, type Translate } from './i18n.ts';
import {
  executorText, isLimitLikeOrderType, orderFormCall, orderFormEntries,
  orderFormEntryOf, orderFormIssueField, orderFormReferencePriceOf, orderFormValidation,
  unitNotional, type OrderFormDraft, type OrderFormErrorCode,
} from './order-form.ts';
import type { OrderBookLevel } from './OrderBook.tsx';
import { MarketRail, type TicketTicker } from './MarketRail.tsx';

/** 盘口按 plugin + instrument 缓存:重挂/切回时先显示旧快照,再由刷新结果替换,避免空白一帧。 */
const BOOK_CACHE_LIMIT = 32;
const BOOK_CACHE = new Map<string, readonly OrderBookLevel[]>();
let LAST_BOOK: { readonly key: string; readonly instrument: string; readonly levels: readonly OrderBookLevel[] } | undefined;

function rememberBook(key: string, instrument: string, levels: readonly OrderBookLevel[]): void {
  if (levels.length > 0) LAST_BOOK = { key, instrument, levels };
  if (levels.length === 0) return;
  BOOK_CACHE.delete(key);
  BOOK_CACHE.set(key, levels);
  if (BOOK_CACHE.size <= BOOK_CACHE_LIMIT) return;
  const oldest = BOOK_CACHE.keys().next().value;
  if (oldest !== undefined) BOOK_CACHE.delete(oldest);
}

export interface OrderFormTicketIntent {
  readonly actionName: string;
  readonly args: Readonly<Record<string, unknown>>;
}

/** 改单票据的编辑态信息：锁定原订单的标的 / 方向 / 类型，只让改数量与价格。 */
export interface OrderFormAmend {
  readonly clientOrderId: string;
  readonly originalQty: string;
  readonly originalPrice?: string;
  readonly onCancel?: () => void;
}

export interface OrderFormTicketProps {
  readonly t?: Translate;
  readonly form: OrderForm;
  readonly draft: OrderFormDraft;
  readonly preview?: OrderFormPreview | null;
  /** 最近一次提交被拒的原因（`data.message`）。 */
  readonly submitIssue?: string;
  readonly executor: ExecutorView;
  readonly account: AccountView;
  readonly action: ActionView;
  readonly instruments: readonly { readonly symbol: string; readonly label?: string }[];
  readonly book?: readonly OrderBookLevel[];
  readonly disabled?: boolean;
  onChange(next: OrderFormDraft): void;
  submit(intent: OrderFormTicketIntent): void;
  readonly loadBook?: (venue: string, instrument: string, market: string) => Promise<readonly OrderBookLevel[]>;
  readonly subscribeBook?: (venue: string, instrument: string, market: string, onLevels: (levels: readonly OrderBookLevel[]) => void) => () => void;
  readonly subscribeTicker?: (venue: string, instrument: string, market: string, onTick: (tick: TicketTicker) => void) => () => void;
  readonly position?: { readonly qty: string; readonly instrument: string; readonly sellable?: string };
  readonly onPickSymbol?: (current: string) => Promise<string | undefined>;
  readonly onOpenInstrument?: (instrument: string) => void;
  readonly amend?: OrderFormAmend;
}

const KIND_KEY: Readonly<Record<string, string>> = {
  perp: 'executor.ticket.kind.perp',
  spot: 'executor.ticket.kind.spot',
  hk: 'executor.ticket.kind.hk',
  ashare: 'executor.ticket.kind.ashare',
  fx: 'executor.ticket.kind.fx',
  stock: 'executor.ticket.kind.stock',
  etf: 'executor.ticket.kind.etf',
  prediction: 'executor.ticket.kind.prediction',
};

function kindLabel(t: Translate, kind: string): string {
  const key = KIND_KEY[kind];
  return key === undefined ? kind : t(key);
}

const ERROR_KEY: Readonly<Record<OrderFormErrorCode, string>> = {
  'missing-instrument': 'executor.ticket.error.missingInstrument',
  'unsupported-type': 'executor.ticket.error.unsupportedType',
  'bad-qty': 'executor.ticket.error.badQty',
  'order-lot-size': 'executor.ticket.error.lotSize',
  'order-too-small': 'executor.ticket.error.tooSmall',
  'min-notional': 'executor.ticket.error.minNotional',
  'missing-price': 'executor.ticket.error.missingPrice',
  'bad-price': 'executor.ticket.error.badPrice',
  'price-limit-exceeded': 'executor.ticket.error.priceLimit',
  'missing-reference': 'executor.ticket.error.missingReference',
  'missing-trigger': 'executor.ticket.error.missingTrigger',
  'bad-trigger': 'executor.ticket.error.badTrigger',
  'bad-trailing': 'executor.ticket.error.badTrailing',
  'missing-take-profit': 'executor.ticket.error.missingTakeProfit',
  'bad-take-profit': 'executor.ticket.error.badTakeProfit',
  'missing-stop-loss': 'executor.ticket.error.missingStopLoss',
  'bad-stop-loss': 'executor.ticket.error.badStopLoss',
  'missing-oto-leg': 'executor.ticket.error.missingOtoLeg',
  'oto-one-leg-only': 'executor.ticket.error.otoOneLegOnly',
  'unsupported-tif': 'executor.ticket.error.unsupportedTif',
  'unsupported-session': 'executor.ticket.error.unsupportedSession',
  'bad-leverage': 'executor.ticket.error.badLeverage',
};

const TYPE_KEY: Readonly<Record<string, string>> = {
  limit: 'executor.ticket.type.limit',
  market: 'executor.ticket.type.market',
  'stop-limit': 'executor.ticket.type.stopLimit',
  'stop-market': 'executor.ticket.type.stopMarket',
  'take-profit-limit': 'executor.ticket.type.takeProfitLimit',
  'take-profit-market': 'executor.ticket.type.takeProfitMarket',
  'trailing-stop': 'executor.ticket.type.trailingStop',
  bracket: 'executor.ticket.type.bracket',
  oco: 'executor.ticket.type.oco',
  oto: 'executor.ticket.type.oto',
};

const ISSUE_KEY: Readonly<Record<string, string>> = {
  'order-lot-size': 'executor.ticket.issue.lotSize',
  'order-too-small': 'executor.ticket.issue.tooSmall',
  'price-limit-exceeded': 'executor.ticket.issue.priceLimit',
  'price-cage-exceeded': 'executor.ticket.issue.priceCage',
  'insufficient-funds': 'executor.ticket.issue.insufficientFunds',
  't1-not-sellable': 'executor.ticket.issue.t1',
  'market-closed': 'executor.ticket.issue.marketClosed',
  'no-recent-trade': 'executor.ticket.issue.noRecentTrade',
  'history-not-installed': 'executor.ticket.issue.historyNotInstalled',
  'paper-orderbook-unavailable': 'executor.ticket.issue.orderbookUnavailable',
  'limit-up-locked': 'executor.ticket.issue.limitUpLocked',
  'limit-down-locked': 'executor.ticket.issue.limitDownLocked',
  'qty-not-on-step': 'executor.ticket.issue.qtyNotOnStep',
  'price-invalid': 'executor.ticket.issue.priceInvalid',
  'unsupported-order-type': 'executor.ticket.issue.unsupportedType',
};

function issueText(t: Translate, issue: string): string {
  const code = issue.split(':')[0]!.trim();
  const key = ISSUE_KEY[code];
  if (key === undefined) return issue;
  const rest = issue.slice(code.length).replace(/^:\s*/, '');
  return rest === '' ? t(key) : `${t(key)} · ${rest}`;
}

function typeWord(t: Translate, entry: { readonly type: string; readonly label?: { readonly zh: string; readonly en: string } }): string {
  if (entry.label !== undefined) return executorText(entry.label, t.locale ?? 'zh');
  const key = TYPE_KEY[entry.type];
  return key === undefined ? entry.type : t(key);
}

function displayInstrument(symbol: string): string {
  return symbol.replace(/^(?:[a-z][a-z0-9-]*(?::|\.))+/, '');
}

function numeric(value: string): number | undefined {
  if (value.trim() === '') return undefined;
  const parsed = Number(value.replaceAll(',', ''));
  return Number.isFinite(parsed) ? parsed : undefined;
}

function finiteNumber(value: number | undefined): number | undefined {
  return value !== undefined && Number.isFinite(value) ? value : undefined;
}

function decimalsOf(tick: number): number {
  if (!Number.isFinite(tick) || tick <= 0) return 2;
  const text = String(tick);
  const dot = text.indexOf('.');
  return dot < 0 ? 0 : Math.min(8, text.length - dot - 1);
}

/** 行情价按最小价格变动对齐；没有 tick 时不取整（由执行器在提交时规整）。 */
function priceAtTick(value: number, tick: number | undefined): string {
  if (tick === undefined || !(tick > 0)) return String(value);
  const decimals = decimalsOf(tick);
  return (Math.round(value / tick) * tick).toFixed(decimals);
}

function displayPrice(value: number, tick: number | undefined): string {
  if (tick !== undefined && tick > 0) return priceAtTick(value, tick);
  return String(Number(value.toFixed(8)));
}

function currencyMark(unit: string): string {
  if (unit === 'USDT' || unit === 'USDC' || unit === 'USD') return '$';
  if (unit === 'HKD') return 'HK$';
  if (unit === 'CNY') return '¥';
  return unit;
}

function unitOf(t: Translate, form: OrderForm, kind: string, instrument: string, quantityUnit: OrderForm['quantity']['unit'] = form.quantity.unit): string {
  if (kind === 'prediction' || quantityUnit === 'contract') return t('executor.ticket.unit.contract');
  if (kind === 'fx') {
    const pair = instrument.split(':').at(-1)?.replace(/[/_-]/g, '').toUpperCase() ?? '';
    return /^[A-Z]{6}$/.test(pair) ? pair.slice(0, 3) : t('executor.ticket.unit.base');
  }
  if (quantityUnit === 'share') return t('executor.ticket.unit.share');
  if (quantityUnit === 'quote') return form.currency;
  const clean = displayInstrument(instrument);
  const slash = clean.indexOf('/');
  if (slash > 0) return clean.slice(0, slash);
  for (const quote of ['USDT', 'USDC', 'BUSD', 'USD', 'HKD', 'CNY']) {
    if (clean.endsWith(quote) && clean.length > quote.length) return clean.slice(0, -quote.length);
  }
  return t('executor.ticket.unit.coin');
}

function modeWord(t: Translate, mode: string): string {
  if (mode === 'live') return t('executor.ticket.mode.live');
  if (mode === 'testnet') return t('executor.ticket.mode.testnet');
  return t('executor.ticket.mode.paper');
}

function sideWord(t: Translate, kind: string, side: 'buy' | 'sell'): string {
  if (kind === 'perp') return side === 'buy' ? t('executor.ticket.side.long') : t('executor.ticket.side.short');
  return side === 'buy' ? t('executor.ticket.side.buy') : t('executor.ticket.side.sell');
}

function positionWord(t: Translate, kind: string, qty: string): string {
  if (kind !== 'perp') return t('executor.ticket.position.hold');
  return Number(qty) < 0 ? t('executor.ticket.position.short') : t('executor.ticket.position.long');
}

function OpenInstrumentButton({ t, instrument, onOpen }: { readonly t: Translate; readonly instrument: string; readonly onOpen?: (instrument: string) => void }): ReactElement | null {
  if (onOpen === undefined) return null;
  const label = t('executor.ticket.openDetail');
  return (
    <button
      className="dsh-invest-ticket-symbol-open"
      type="button"
      data-ticket-open-instrument
      disabled={instrument === ''}
      aria-label={label}
      title={label}
      onClick={() => { onOpen(instrument); }}
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M14 4h6v6M20 4l-9 9" />
        <path d="M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5" />
      </svg>
    </button>
  );
}

/**
 * 表单驱动的默认下单票据。
 *
 * 条目、字段、数量 / 价格约束、交收与费用全部读 `OrderForm`（费用来自预览）；
 * provider 的自定义票据是同一份表单的另一种排版。
 */
export function OrderFormTicket(props: OrderFormTicketProps): ReactElement {
  const { t = LOCAL_TRANSLATE, form, draft, preview, submitIssue, disabled, onChange, submit } = props;
  const amend = props.amend;
  const kind = props.action.kind;
  const pluginId = props.executor.pluginId;
  const market = props.executor.marketType;
  const [loadedBook, setLoadedBook] = useState<{ readonly key: string; readonly levels: readonly OrderBookLevel[] } | undefined>(undefined);
  const [ticker, setTicker] = useState<TicketTicker | undefined>(undefined);
  const [touched, setTouched] = useState(false);
  const [picking, setPicking] = useState(false);
  const bookKey = `${pluginId}:${draft.instrument}`;
  const loadBookRef = useRef(props.loadBook);
  const subscribeBookRef = useRef(props.subscribeBook);
  const subscribeTickerRef = useRef(props.subscribeTicker);
  const liveBook = useRef(false);
  const edited = useRef({ price: false, qty: false });
  const lastInstrument = useRef(draft.instrument);
  if (lastInstrument.current !== draft.instrument) {
    lastInstrument.current = draft.instrument;
    edited.current = { price: false, qty: false };
  }
  const hasLoader = props.loadBook !== undefined;
  const hasSubscriber = props.subscribeBook !== undefined;
  const hasTickerSubscriber = props.subscribeTicker !== undefined;
  const bookMarket = market === undefined || market === '' ? undefined : market;
  useEffect(() => { loadBookRef.current = props.loadBook; }, [props.loadBook]);
  useEffect(() => { subscribeBookRef.current = props.subscribeBook; }, [props.subscribeBook]);
  useEffect(() => { subscribeTickerRef.current = props.subscribeTicker; }, [props.subscribeTicker]);
  useEffect(() => {
    const loader = loadBookRef.current;
    liveBook.current = false;
    if (loader === undefined || bookMarket === undefined || draft.instrument === '') { setLoadedBook(undefined); return; }
    let alive = true;
    void loader(pluginId, draft.instrument, bookMarket)
      .then((levels) => {
        if (!alive || liveBook.current) return;
        rememberBook(bookKey, draft.instrument, levels);
        setLoadedBook({ key: bookKey, levels });
      })
      .catch(() => { if (alive && !liveBook.current) setLoadedBook({ key: bookKey, levels: [] }); });
    return () => { alive = false; };
  }, [bookKey, pluginId, draft.instrument, bookMarket, hasLoader]);
  useEffect(() => {
    const subscribe = subscribeBookRef.current;
    if (subscribe === undefined || bookMarket === undefined || draft.instrument === '') return undefined;
    let alive = true;
    const off = subscribe(pluginId, draft.instrument, bookMarket, (levels) => {
      if (!alive) return;
      liveBook.current = true;
      rememberBook(bookKey, draft.instrument, levels);
      setLoadedBook({ key: bookKey, levels });
    });
    return () => {
      alive = false;
      off();
    };
  }, [bookKey, pluginId, draft.instrument, bookMarket, hasSubscriber]);
  useEffect(() => {
    const subscribe = subscribeTickerRef.current;
    if (subscribe === undefined || bookMarket === undefined || draft.instrument === '') {
      setTicker(undefined);
      return undefined;
    }
    let alive = true;
    let off: (() => void) | undefined;
    try {
      off = subscribe(pluginId, draft.instrument, bookMarket, (next) => {
        if (alive) setTicker(next);
      });
    } catch {
      setTicker(undefined);
      return undefined;
    }
    return () => {
      alive = false;
      off?.();
    };
  }, [bookKey, pluginId, draft.instrument, bookMarket, hasTickerSubscriber]);

  const suppliedBook = props.book !== undefined && props.book.length > 0 ? props.book : undefined;
  const fallback = draft.instrument === '' && LAST_BOOK !== undefined && LAST_BOOK.key.startsWith(`${pluginId}:`)
    ? LAST_BOOK
    : undefined;
  const book = (loadedBook?.key === bookKey ? loadedBook.levels : undefined) ?? BOOK_CACHE.get(bookKey) ?? suppliedBook ?? fallback?.levels;
  const bookInstrument = fallback !== undefined && book === fallback.levels ? fallback.instrument : draft.instrument;
  const hasBookSeam = hasLoader || hasSubscriber || props.book !== undefined;
  const hasMarketRail = hasBookSeam || hasTickerSubscriber;
  const waitingForBook = book === undefined && bookMarket !== undefined && draft.instrument !== '' && (hasLoader || hasSubscriber);
  const bookState = book !== undefined ? 'ready' : waitingForBook ? 'loading' : hasBookSeam ? 'empty' : 'none';

  const marketReference = (() => {
    if (book === undefined) return undefined;
    let bestAsk: number | undefined;
    let bestBid: number | undefined;
    for (const level of book) {
      const price = numeric(level.price);
      if (price === undefined) continue;
      if (level.side === 'ask') bestAsk = bestAsk === undefined ? price : Math.min(bestAsk, price);
      else bestBid = bestBid === undefined ? price : Math.max(bestBid, price);
    }
    return bestAsk !== undefined && bestBid !== undefined ? (bestAsk + bestBid) / 2 : bestAsk ?? bestBid;
  })();

  const tickerBid = finiteNumber(ticker?.bid);
  const tickerAsk = finiteNumber(ticker?.ask);
  const tickerMid = tickerBid !== undefined && tickerAsk !== undefined ? (tickerBid + tickerAsk) / 2 : tickerBid ?? tickerAsk;
  const livePrice = finiteNumber(ticker?.last) ?? tickerMid ?? marketReference;
  const bookMid = marketReference ?? tickerMid;

  const visibleEntries = orderFormEntries(form);
  const entry = orderFormEntryOf(form, draft.type);
  const fields = new Set(entry?.fields ?? []);
  const timeInForces = entry?.timeInForces ?? ['GTC'];
  const referencePrice = orderFormReferencePriceOf(entry, {
    ...(livePrice === undefined ? {} : { last: livePrice }),
    ...(bookMid === undefined ? {} : { bookMid }),
  });
  const autoPrice = livePrice === undefined ? '' : priceAtTick(livePrice, form.price.tick);

  useEffect(() => {
    const patch: { price?: string; qty?: string } = {};
    if (fields.has('price') && !edited.current.price && draft.price === '' && autoPrice !== '') patch.price = autoPrice;
    if (form.quantity.minQty > 0 && !edited.current.qty && draft.qty === '') patch.qty = String(form.quantity.minQty);
    if (patch.price === undefined && patch.qty === undefined) return;
    onChange({ ...draft, ...patch });
  }, [draft, autoPrice, fields.has('price'), form.quantity.minQty, onChange]);

  const validation = orderFormValidation(form, draft, referencePrice === undefined ? {} : { referencePrice });
  const previewIssues = preview?.issues ?? [];
  const previewBlocked = preview !== null && preview !== undefined && (preview.ok === false || previewIssues.length > 0);
  const submitField = submitIssue === undefined ? undefined : orderFormIssueField(submitIssue);
  const submitCode = submitIssue?.split(':')[0]?.trim();
  const qtyIssue = previewIssues.find((issue) => orderFormIssueField(issue) === 'qty')
    ?? (submitField === 'qty' ? submitIssue : undefined);
  const priceIssue = previewIssues.find((issue) => orderFormIssueField(issue) === 'price')
    ?? (submitField === 'price' ? submitIssue : undefined);
  const bannerIssue = previewIssues.find((issue) => orderFormIssueField(issue) === 'banner')
    ?? (submitField === 'banner' || submitCode === 'insufficient-funds' || submitCode === 't1-not-sellable'
      ? submitIssue
      : undefined);
  const changedFrom = (from: string | undefined, to: string | undefined): boolean => {
    if (from === undefined || to === undefined) return false;
    const a = numeric(from);
    const b = numeric(to);
    return a === undefined || b === undefined ? from !== to : a !== b;
  };
  const amendQtyChanged = amend !== undefined && changedFrom(amend.originalQty, draft.qty);
  const amendPriceChanged = amend !== undefined && changedFrom(amend.originalPrice, draft.price);
  const submitDisabled = disabled === true || !validation.ok || previewBlocked
    || (amend !== undefined && !amendQtyChanged && !amendPriceChanged);

  const quantityUnit = entry?.quantityUnit ?? form.quantity.unit;
  const unit = unitOf(t, form, kind, draft.instrument, quantityUnit);
  const qtyLabel = quantityUnit === 'quote' ? t('executor.ticket.amount') : t('executor.ticket.qty');
  const qtyNumber = numeric(draft.qty);
  const priceNumber = numeric(draft.price);
  const estimatePrice = fields.has('price') ? priceNumber : referencePrice;
  const unitValue = unitNotional({ ...form.quantity, unit: quantityUnit }, estimatePrice);
  const settle = form.settlement?.currency ?? form.currency;
  const localNotional = quantityUnit === 'quote'
    ? qtyNumber
    : (qtyNumber !== undefined && unitValue !== undefined ? qtyNumber * unitValue : undefined);
  const displayNotional = preview?.notional ?? localNotional;
  const availableCash = props.account.availableCash ?? props.account.cash;
  const sellableQty = props.position !== undefined && props.position.instrument === draft.instrument
    ? props.position.sellable ?? props.position.qty
    : undefined;
  const quickPrice = unitValue;
  const quickEnabled = (kind === 'perp' || kind === 'spot') && isLimitLikeOrderType(draft.type)
    && quickPrice !== undefined && quickPrice > 0;
  const quickAmounts = [25, 50, 100, 250] as const;

  function update(patch: Partial<OrderFormDraft>): void {
    setTouched(true);
    onChange({ ...draft, ...patch });
  }

  function editPrice(next: string): void {
    edited.current.price = true;
    update({ price: next });
  }

  function editQty(next: string): void {
    edited.current.qty = true;
    update({ qty: next });
  }

  function chooseType(type: string): void {
    const next = orderFormEntryOf(form, type);
    const allowed = next?.timeInForces ?? ['GTC'];
    const sessions = next?.sessions ?? [];
    update({
      type,
      ...(fields.has('timeInForce') && !allowed.includes(draft.timeInForce) ? { timeInForce: allowed[0]! } : {}),
      ...(fields.has('session') && sessions.length > 0 && !sessions.some((option) => option.value === draft.session)
        ? { session: sessions[0]!.value } : {}),
    });
  }

  function applyQuick(amount: number): void {
    if (quickPrice === undefined || quickPrice <= 0) return;
    const raw = quantityUnit === 'quote' ? amount : amount / quickPrice;
    const rounded = Math.floor(raw * 1_000_000) / 1_000_000;
    editQty(String(rounded));
  }

  function stepQuantity(direction: 1 | -1): void {
    if (!(form.quantity.step > 0)) return;
    const min = form.quantity.minQty;
    const step = form.quantity.step;
    const current = qtyNumber ?? min;
    const raw = current + direction * step;
    const base = min > 0 ? min : 0;
    const snapped = base + Math.round((raw - base) / step) * step;
    editQty(String(Math.max(min, snapped)));
  }

  async function pickSymbol(): Promise<void> {
    if (props.onPickSymbol === undefined || picking) return;
    setPicking(true);
    try {
      const next = await props.onPickSymbol(draft.instrument);
      if (next !== undefined && next !== '') update({ instrument: next });
    } finally {
      setPicking(false);
    }
  }

  function send(): void {
    if (submitDisabled) return;
    const result = orderFormCall(form, draft, referencePrice === undefined ? {} : { referencePrice });
    if (result.ok) submit(result.call);
  }

  const bandBps = form.price.bandBps;
  const prevClose = form.price.prevClose;
  const limitLabel = bandBps === undefined
    ? undefined
    : prevClose !== undefined && prevClose > 0
      ? t('executor.ticket.priceLimit', {
        up: displayPrice(prevClose * (1 + bandBps / 10_000), form.price.tick),
        down: displayPrice(prevClose * (1 - bandBps / 10_000), form.price.tick),
      })
      : t('executor.ticket.priceLimitPct', { pct: String(bandBps / 100) });
  const settlementDays = form.settlement?.days;
  const draftTypeLabel = visibleEntries.find((option) => option.type === draft.type) ?? { type: draft.type };

  return (
    <div className="dsh-invest-ticket" data-ticket data-ticket-kind={kind} data-book={bookState} data-side={draft.side} data-ticket-amend={amend === undefined ? undefined : 'true'}>
      <div className="dsh-invest-ticket-layout">
        <form className="dsh-invest-ticket-form" onSubmit={(event) => { event.preventDefault(); send(); }}>
          {amend === undefined ? null : (
            <div className="dsh-invest-ticket-amend-head" data-ticket-amend-head>
              <div className="dsh-invest-ticket-amend-title">
                <span className="dsh-invest-ticket-amend-kicker">{t('executor.ticket.amend.title')}</span>
                <strong>{displayInstrument(draft.instrument)}</strong>
                <span className="dsh-invest-ticket-amend-lock">{sideWord(t, kind, draft.side)} · {typeWord(t, draftTypeLabel)}</span>
                <span className="dsh-invest-ticket-amend-id" title={amend.clientOrderId}>#{amend.clientOrderId.slice(-8)}</span>
              </div>
              {amend.onCancel === undefined ? null : (
                <button className="dsh-invest-ticket-amend-cancel" type="button" data-ticket-amend-cancel onClick={amend.onCancel}>
                  {t('executor.ticket.amend.cancel')}
                </button>
              )}
            </div>
          )}
          {amend === undefined ? (
          <div className="dsh-invest-ticket-symbol">
            <div className="dsh-invest-ticket-symbol-row">
              {props.onPickSymbol === undefined ? (
                <label className="dsh-invest-ticket-symbol-trigger">
                  <span className="dsh-invest-ticket-symbol-venue" aria-hidden="true">{pluginId.slice(0, 1).toUpperCase()}</span>
                  {props.instruments.length === 0 ? (
                    <input
                      className="dsh-invest-ticket-symbol-input"
                      data-ticket-instrument
                      aria-label={t('executor.ticket.symbol')}
                      value={draft.instrument}
                      placeholder={t('executor.ticket.symbolPlaceholder')}
                      onChange={(event) => update({ instrument: event.target.value })}
                    />
                  ) : (
                    <select
                      className="dsh-invest-ticket-symbol-input"
                      data-ticket-instrument
                      aria-label={t('executor.ticket.symbol')}
                      value={draft.instrument}
                      onChange={(event) => update({ instrument: event.target.value })}
                    >
                      {props.instruments.map((instrument) => (
                        <option key={instrument.symbol} value={instrument.symbol}>{instrument.label ?? instrument.symbol}</option>
                      ))}
                    </select>
                  )}
                  {props.instruments.length === 0 ? null : (
                    <svg className="dsh-invest-ticket-symbol-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
                  )}
                </label>
              ) : (
                <button
                  className="dsh-invest-ticket-symbol-trigger dsh-invest-ticket-symbol-picker"
                  type="button"
                  data-ticket-instrument-picker
                  aria-haspopup="dialog"
                  aria-busy={picking}
                  aria-label={t('executor.ticket.pickSymbolLabel', { symbol: draft.instrument === '' ? t('executor.ticket.notPicked') : displayInstrument(draft.instrument) })}
                  disabled={picking}
                  onClick={() => { void pickSymbol(); }}
                >
                  <span className="dsh-invest-ticket-symbol-venue" aria-hidden="true">{pluginId.slice(0, 1).toUpperCase()}</span>
                  <span className="dsh-invest-ticket-symbol-picked">{draft.instrument === '' ? t('executor.ticket.pickSymbol') : displayInstrument(draft.instrument)}</span>
                  <svg className="dsh-invest-ticket-symbol-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
                </button>
              )}
              <OpenInstrumentButton t={t} instrument={draft.instrument} {...(props.onOpenInstrument === undefined ? {} : { onOpen: props.onOpenInstrument })} />
            </div>
            <div className="dsh-invest-ticket-product">
              <span className="dsh-invest-ticket-product-badge">{kindLabel(t, kind)}</span>
              <span>{t('executor.ticket.settlement', { mode: modeWord(t, props.executor.mode), unit: settle })}</span>
              {limitLabel === undefined ? null : <span>{limitLabel}</span>}
              {settlementDays === undefined ? null : (
                <span data-ticket-t1>{settlementDays === 1 ? t('executor.ticket.t1') : t('executor.ticket.settlementDays', { days: String(settlementDays) })}</span>
              )}
            </div>
          </div>
          ) : null}
          {amend !== undefined ? null : (form.hints ?? []).map((hint, index) => (
            <p key={index} className="dsh-invest-ticket-hint" data-ticket-hint role="note">
              {executorText(hint, t.locale ?? 'zh')}
            </p>
          ))}
          {amend === undefined ? (
          <div className="dsh-invest-ticket-type" role="group" aria-label={t('executor.ticket.orderType')} data-ticket-type={draft.type}>
            {visibleEntries.map((option) => (
              <button
                key={option.type}
                className="dsh-invest-ticket-type-option"
                type="button"
                data-ticket-type-option={option.type}
                aria-pressed={draft.type === option.type}
                onClick={() => chooseType(option.type)}
              >
                {typeWord(t, option)}
              </button>
            ))}
          </div>
          ) : null}
          {amend === undefined ? (
          <div className="dsh-invest-ticket-side" role="group" aria-label={t('executor.ticket.side')}>
            <button className="dsh-invest-ticket-side-buy" type="button" data-ticket-side-buy aria-pressed={draft.side === 'buy'} onClick={() => update({ side: 'buy' })}>
              {sideWord(t, kind, 'buy')}
            </button>
            <button className="dsh-invest-ticket-side-sell" type="button" data-ticket-side-sell aria-pressed={draft.side === 'sell'} onClick={() => update({ side: 'sell' })}>
              {sideWord(t, kind, 'sell')}
            </button>
          </div>
          ) : null}
          {(amend === undefined ? entry?.fields ?? [] : (entry?.fields ?? []).filter((field) => field === 'price')).map((field) => {
            if (field === 'price') {
              return (
                <label key={field} className="dsh-invest-ticket-price">
                  <span className="dsh-invest-ticket-price-label">
                    {isLimitLikeOrderType(draft.type) ? t('executor.ticket.limitPrice') : t('executor.ticket.price')}
                    {amend === undefined || amend.originalPrice === undefined ? null : (
                      <span className="dsh-invest-ticket-amend-was" data-ticket-amend-price-was> · {t('executor.ticket.amend.wasPrice', { price: amend.originalPrice })}</span>
                    )}
                  </span>
                  <input data-ticket-price inputMode="decimal" value={draft.price} aria-label={t('executor.ticket.price')} onChange={(event) => editPrice(event.target.value)} />
                  <span className="dsh-invest-ticket-price-unit">{form.currency}</span>
                </label>
              );
            }
            if (field === 'triggerPrice') {
              return (
                <label key={field} className="dsh-invest-ticket-price">
                  <span className="dsh-invest-ticket-price-label">{t('executor.ticket.triggerPrice')}</span>
                  <input data-ticket-trigger inputMode="decimal" value={draft.triggerPrice} aria-label={t('executor.ticket.triggerPrice')} onChange={(event) => update({ triggerPrice: event.target.value })} />
                  <span className="dsh-invest-ticket-price-unit">{form.currency}</span>
                </label>
              );
            }
            if (field === 'takeProfitPrice' || field === 'stopLossPrice' || field === 'stopLossLimitPrice') {
              const labelKey = field === 'takeProfitPrice' ? 'executor.ticket.takeProfitPrice'
                : field === 'stopLossPrice' ? 'executor.ticket.stopLossPrice' : 'executor.ticket.stopLossLimitPrice';
              return (
                <label key={field} className="dsh-invest-ticket-price">
                  <span className="dsh-invest-ticket-price-label">{t(labelKey)}</span>
                  <input data-ticket-leg-price={field} inputMode="decimal" value={draft[field]} aria-label={t(labelKey)} onChange={(event) => update({ [field]: event.target.value })} />
                  <span className="dsh-invest-ticket-price-unit">{form.currency}</span>
                </label>
              );
            }
            if (field === 'trailingPercent') {
              return (
                <label key={field} className="dsh-invest-ticket-price">
                  <span className="dsh-invest-ticket-price-label">{t('executor.ticket.trailingPercent')}</span>
                  <input data-ticket-trailing inputMode="decimal" value={draft.trailingPercent} aria-label={t('executor.ticket.trailingPercent')} onChange={(event) => update({ trailingPercent: event.target.value })} />
                  <span className="dsh-invest-ticket-price-unit">%</span>
                </label>
              );
            }
            if (field === 'timeInForce') {
              if (timeInForces.length <= 1) return null;
              return (
                <label key={field} className="dsh-invest-ticket-price">
                  <span className="dsh-invest-ticket-price-label">{t('executor.ticket.timeInForce')}</span>
                  <select data-ticket-tif className="dsh-invest-ticket-symbol-input" value={draft.timeInForce} aria-label={t('executor.ticket.timeInForce')} onChange={(event) => update({ timeInForce: event.target.value as OrderFormDraft['timeInForce'] })}>
                    {timeInForces.map((value) => <option key={value} value={value}>{t(`executor.ticket.tif.${value}`)}</option>)}
                  </select>
                </label>
              );
            }
            if (field === 'postOnly') {
              return (
                <button
                  key={field}
                  className="dsh-invest-ticket-option"
                  type="button"
                  role="switch"
                  data-ticket-post-only
                  aria-checked={draft.postOnly}
                  onClick={() => update({ postOnly: !draft.postOnly })}
                >
                  <span className="dsh-invest-ticket-option-title">{t('executor.ticket.postOnly')}</span>
                  <span className="dsh-invest-ticket-option-key">postOnly</span>
                  <span className="dsh-invest-ticket-switch" aria-hidden="true"><i /></span>
                </button>
              );
            }
            if (field === 'reduceOnly') {
              return (
                <button
                  key={field}
                  className="dsh-invest-ticket-option"
                  type="button"
                  role="switch"
                  data-ticket-reduce-only
                  aria-checked={draft.reduceOnly}
                  onClick={() => update({ reduceOnly: !draft.reduceOnly })}
                >
                  <span className="dsh-invest-ticket-option-title">{t('executor.ticket.reduceOnly')}</span>
                  <span className="dsh-invest-ticket-option-key">reduceOnly</span>
                  <span className="dsh-invest-ticket-switch" aria-hidden="true"><i /></span>
                </button>
              );
            }
            if (field === 'session') {
              const options = entry?.sessions ?? [];
              if (options.length <= 1) return null;
              return (
                <label key={field} className="dsh-invest-ticket-price">
                  <span className="dsh-invest-ticket-price-label">{t('executor.ticket.session')}</span>
                  <select
                    data-ticket-session
                    className="dsh-invest-ticket-symbol-input"
                    value={draft.session}
                    aria-label={t('executor.ticket.session')}
                    onChange={(event) => update({ session: event.target.value })}
                  >
                    {options.map((option) => (
                      <option key={option.value} value={option.value}>{executorText(option.label, t.locale ?? 'zh')}</option>
                    ))}
                  </select>
                </label>
              );
            }
            if (field === 'leverage') {
              return (
                <label key={field} className="dsh-invest-ticket-price">
                  <span className="dsh-invest-ticket-price-label">{t('executor.ticket.leverage')}</span>
                  <input data-ticket-leverage inputMode="decimal" value={draft.leverage} aria-label={t('executor.ticket.leverage')} onChange={(event) => update({ leverage: event.target.value })} />
                  <span className="dsh-invest-ticket-price-unit">
                    {form.leverage === undefined ? '' : `${form.leverage.min}–${form.leverage.max}x`}
                  </span>
                </label>
              );
            }
            return null;
          })}
          <label className="dsh-invest-ticket-size">
            <span className="dsh-invest-ticket-size-top">
              <span className="dsh-invest-ticket-size-label">{qtyLabel}</span>
              {amend === undefined ? null : (
                <span className="dsh-invest-ticket-amend-was" data-ticket-amend-qty-was> · {t('executor.ticket.amend.wasQty', { qty: amend.originalQty })}</span>
              )}
            </span>
            <span className="dsh-invest-ticket-size-input">
              {quantityUnit !== 'quote' && form.quantity.step > 0 ? (
                <button
                  className="dsh-invest-ticket-size-step"
                  type="button"
                  data-ticket-qty-dec
                  aria-label={t('executor.ticket.qtyDecrease')}
                  disabled={qtyNumber === undefined || qtyNumber <= Math.max(form.quantity.minQty, form.quantity.step)}
                  onClick={() => { stepQuantity(-1); }}
                >−</button>
              ) : null}
              <input data-ticket-qty inputMode="decimal" value={draft.qty} aria-label={qtyLabel} onChange={(event) => editQty(event.target.value)} />
              {quantityUnit !== 'quote' && form.quantity.step > 0 ? (
                <button
                  className="dsh-invest-ticket-size-step"
                  type="button"
                  data-ticket-qty-inc
                  aria-label={t('executor.ticket.qtyIncrease')}
                  onClick={() => { stepQuantity(1); }}
                >+</button>
              ) : null}
              <span data-ticket-unit>{unit}</span>
            </span>
            <span className="dsh-invest-ticket-size-sub">
              {displayNotional === undefined ? null : (
                <span data-ticket-value>{t('executor.ticket.orderValue', { value: displayNotional.toLocaleString(numberLocale(t), { maximumFractionDigits: 2 }), unit: form.currency })}</span>
              )}
              {quantityUnit !== 'quote' && (form.quantity.minQty > 0 || form.quantity.step > 0) ? (
                <span data-ticket-quantity-rule>
                  {t('executor.ticket.quantityRule', { unit, min: String(form.quantity.minQty), step: String(form.quantity.step) })}
                </span>
              ) : form.price.tick === undefined ? null : (
                <span>{t('executor.ticket.tickSize', { tick: String(form.price.tick), unit: form.currency })}</span>
              )}
            </span>
            {quickEnabled && amend === undefined ? (
              <span className="dsh-invest-ticket-quick" data-ticket-quick>
                {quickAmounts.map((amount) => (
                  <button key={amount} type="button" onClick={() => applyQuick(amount)}>{currencyMark(form.currency)}{amount}</button>
                ))}
              </span>
            ) : null}
            {qtyIssue === undefined ? null : (
              <p className="dsh-invest-ticket-error" data-ticket-issue="qty" role="status">{issueText(t, qtyIssue)}</p>
            )}
          </label>
          {priceIssue === undefined ? null : (
            <p className="dsh-invest-ticket-error" data-ticket-issue="price" role="status">
              {isLimitLikeOrderType(draft.type) ? '' : `${t('executor.ticket.price')} · `}{issueText(t, priceIssue)}
            </p>
          )}
          {amend === undefined ? null : (
            <div className="dsh-invest-ticket-amend-summary" data-ticket-amend-summary>
              <span className="dsh-invest-ticket-amend-summary-title">{t('executor.ticket.amend.summary')}</span>
              {amendQtyChanged ? (
                <span data-ticket-amend-qty-diff>{t('executor.ticket.amend.qtyDiff', { from: amend.originalQty, to: draft.qty })}</span>
              ) : null}
              {amendPriceChanged && amend.originalPrice !== undefined ? (
                <span data-ticket-amend-price-diff>{t('executor.ticket.amend.priceDiff', { from: amend.originalPrice, to: draft.price })}</span>
              ) : null}
              {amendQtyChanged || amendPriceChanged ? null : (
                <span className="dsh-invest-ticket-amend-hint">{t('executor.ticket.amend.noChanges')}</span>
              )}
            </div>
          )}
          <div className="dsh-invest-ticket-footer">
            <div className="dsh-invest-ticket-summary" data-ticket-summary>
              <span className="dsh-invest-ticket-summary-key">{t('executor.ticket.orderValueLabel')}</span>
              <span className="dsh-invest-ticket-summary-value">
                {displayNotional === undefined
                  ? t('executor.ticket.marketValue')
                  : `${displayNotional.toLocaleString(numberLocale(t), { maximumFractionDigits: 2 })} ${form.currency}`}
              </span>
              {preview !== null && preview !== undefined && (preview.qty !== undefined || preview.price !== undefined) ? (
                <>
                  <span className="dsh-invest-ticket-summary-key">{t('executor.ticket.normalized')}</span>
                  <span className="dsh-invest-ticket-summary-value" data-ticket-normalized>
                    {preview.qty === undefined ? '—' : String(preview.qty)}
                    {preview.price === undefined ? '' : ` @ ${String(preview.price)}`}
                  </span>
                </>
              ) : null}
              <span className="dsh-invest-ticket-summary-key">{t('executor.ticket.currentPosition')}</span>
              <span className="dsh-invest-ticket-summary-value" data-ticket-position>
                {props.position === undefined || props.position.instrument !== draft.instrument
                  ? '—'
                  : `${Number.isFinite(Number(props.position.qty)) ? String(Math.abs(Number(props.position.qty))) : props.position.qty} · ${positionWord(t, kind, props.position.qty)}`}
              </span>
              {sellableQty === undefined ? null : (
                <>
                  <span className="dsh-invest-ticket-summary-key">{t('executor.ticket.sellable')}</span>
                  <span className="dsh-invest-ticket-summary-value" data-ticket-sellable>{sellableQty} {unit}</span>
                </>
              )}
              {availableCash === undefined ? null : (
                <>
                  <span className="dsh-invest-ticket-summary-key">{t('executor.ticket.available')}</span>
                  <span className="dsh-invest-ticket-summary-value" data-ticket-available>
                    {Number(availableCash).toLocaleString(numberLocale(t), { maximumFractionDigits: 8 })} {settle}
                  </span>
                </>
              )}
              {preview?.fee === undefined ? null : (
                <>
                  <span className="dsh-invest-ticket-summary-key">{t('executor.ticket.commission')}</span>
                  <span className="dsh-invest-ticket-summary-value" data-ticket-fee>
                    {preview.fee.toLocaleString(numberLocale(t), { maximumFractionDigits: 2 })} {form.currency}
                  </span>
                </>
              )}
              <span className="dsh-invest-ticket-summary-key">{t('executor.ticket.executor')}</span>
              <span className="dsh-invest-ticket-summary-value">{pluginId} · {kindLabel(t, kind)}</span>
              <span className="dsh-invest-ticket-summary-key">{t('executor.ticket.mode')}</span>
              <span className="dsh-invest-ticket-summary-value">{modeWord(t, props.executor.mode)}</span>
            </div>
            {!validation.ok && touched ? (
              <p className="dsh-invest-ticket-error" data-ticket-error role="status">{t(ERROR_KEY[validation.code])}</p>
            ) : null}
            {bannerIssue === undefined ? null : (
              <p className="dsh-invest-ticket-error" data-ticket-error role="status">{issueText(t, bannerIssue)}</p>
            )}
            <button className="dsh-invest-ticket-submit" data-ticket-submit type="submit" disabled={submitDisabled}>
              {amend === undefined ? (
                <>
                  {kind === 'perp'
                    ? (draft.side === 'buy' ? t('executor.ticket.submit.perpBuy') : t('executor.ticket.submit.perpSell'))
                    : sideWord(t, kind, draft.side)}
                  {draft.instrument === '' ? '' : ` ${displayInstrument(draft.instrument)}`}
                </>
              ) : t('executor.ticket.amend.save')}
            </button>
          </div>
        </form>
        {hasMarketRail ? (
          <MarketRail t={t} levels={book ?? []} {...(ticker === undefined ? {} : { ticker })} priceUnit={form.currency} quantityUnit={unit} instrument={bookInstrument} loading={waitingForBook} />
        ) : null}
      </div>
    </div>
  );
}
