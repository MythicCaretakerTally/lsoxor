// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Binance USDⓈ-M 永续的专属票据。
 *
 * 通用 Ticket 的形状是「标的/方向/类型/数量/价格」；币安合约下单页还多出
 * 开仓/平仓、杠杆/保证金/持仓模式、可用、最优价、仓位比例、两侧各自的可开/保证金
 * 与「开多/开空」两个提交口。这些差异属于 provider（见
 * docs/architecture/25-executor-ui-plugin-contract.md §1），所以表单由这里拥有，
 * 只把 `TicketIntent` 交回 session-ui。
 *
 * 币本位反向合约仍走通用 Ticket：它的数量单位是「张」，价格口径也不同。
 *
 * @module dsh-invest-provider-binance/client/perp-ticket
 */

import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import {
  createOrderFormDraft,
  numberLocale,
  orderFormCall,
  orderFormEntries,
  orderFormEntryOf,
  orderFormValidation,
  useOrderFormPreview,
  type OrderFormDraft,
  type OrderType as TicketOrderType,
} from 'dsh-invest-executor-ticket';
import {
  useOrderBookFeed,
  type TicketFundingRate,
  type TicketMarkPrice,
  type TicketTicker,
  type TicketUiProps,
} from 'dsh-invest-executor-ui';
import { BinancePerpBook } from './perp-book.tsx';
import { ensureBinancePerpStyles } from './perp-ticket-styles.ts';
import { PREMIUM_DATASET, premiumData, premiumFactsOf, premiumTickerOf, subscribePremiumData, type PremiumFacts } from './premium-data.ts';

type OrderType = Extract<TicketOrderType,
  'limit' | 'market' | 'stop-limit' | 'stop-market' | 'take-profit-limit' | 'take-profit-market' | 'trailing-stop'>;


type Side = 'buy' | 'sell';

/** 币安 USDT 永续的杠杆档位；1–125，与 order.place 的 leverage 校验一致。 */
const LEVERAGES = [1, 2, 3, 5, 10, 20, 25, 50, 75, 100, 125] as const;

interface Copy {
  readonly open: string;
  readonly close: string;
  readonly openLong: string;
  readonly openShort: string;
  readonly closeLong: string;
  readonly closeShort: string;
  readonly bullish: string;
  readonly bearish: string;
  readonly sell: string;
  readonly buy: string;
  readonly best: string;
  readonly price: string;
  readonly referencePrice: string;
  readonly qty: string;
  readonly available: string;
  readonly equity: string;
  readonly unread: string;
  readonly tpsl: string;
  readonly tif: string;
  readonly postOnly: string;
  readonly margin: string;
  readonly maxOpen: string;
  readonly maxClose: string;
  readonly last: string;
  readonly mark: string;
  readonly perpBadge: string;
  readonly cross: string;
  readonly isolated: string;
  readonly oneWay: string;
  readonly hedge: string;
  readonly change24h: string;
  readonly transfer: string;
  readonly orderTypeInfo: string;
  readonly transferNotice: string;
  readonly typeHelp: Readonly<Record<OrderType, string>>;
  readonly emptyPosition: string;
  readonly waitingBook: string;
  readonly exceedsPosition: string;
  readonly types: Readonly<Record<OrderType, string>>;
}

const ZH: Copy = {
  open: '开仓',
  close: '平仓',
  openLong: '开多',
  openShort: '开空',
  closeLong: '平多',
  closeShort: '平空',
  bullish: '看涨',
  bearish: '看跌',
  sell: '卖出',
  buy: '买入',
  best: '最优价',
  price: '价格',
  referencePrice: '参考价',
  qty: '数量',
  available: '可用',
  equity: '权益',
  unread: '尚未读到',
  tpsl: '止盈/止损',
  tif: 'GTC',
  postOnly: '只做 maker',
  margin: '保证金',
  maxOpen: '可开',
  maxClose: '可平',
  last: '最新价',
  mark: '标记价',
  perpBadge: '永续',
  cross: '全仓',
  isolated: '逐仓',
  oneWay: '单',
  hedge: '双向',
  change24h: '24h',
  transfer: '转入保证金',
  orderTypeInfo: '订单类型说明',
  transferNotice: '可用资金在会话创建时设定；模拟盘请新建会话调整初始资金。',
  typeHelp: {
    limit: '限价单：指定价格挂单，成交前不占用对手价。',
    market: '市价单：立即按对手价成交。',
    'stop-limit': '止损限价：价格触及触发价后，按限价挂单。',
    'stop-market': '止损市价：价格触及触发价后，按市价成交。',
    'take-profit-limit': '止盈限价：价格触及触发价后，按限价挂单。',
    'take-profit-market': '止盈市价：价格触及触发价后，按市价成交。',
    'trailing-stop': '追踪止损：从最高/最低价回撤指定比例后触发。',
  },
  emptyPosition: '当前没有可平的仓位',
  waitingBook: '正在读取盘口',
  exceedsPosition: '数量超过当前仓位',
  types: {
    limit: '限价单',
    market: '市价单',
    'stop-limit': '止损限价',
    'stop-market': '止损市价',
    'take-profit-limit': '止盈限价',
    'take-profit-market': '止盈市价',
    'trailing-stop': '追踪止损',
  },
};

const EN: Copy = {
  open: 'Open',
  close: 'Close',
  openLong: 'Long',
  openShort: 'Short',
  closeLong: 'Close long',
  closeShort: 'Close short',
  bullish: 'Bullish',
  bearish: 'Bearish',
  sell: 'Sell',
  buy: 'Buy',
  best: 'Best',
  price: 'Price',
  referencePrice: 'Reference',
  qty: 'Quantity',
  available: 'Available',
  equity: 'Equity',
  unread: 'Not loaded',
  tpsl: 'TP / SL',
  tif: 'TIF',
  postOnly: 'Post only',
  margin: 'Margin',
  maxOpen: 'Max open',
  maxClose: 'Max close',
  last: 'Last',
  mark: 'Mark',
  perpBadge: 'Perp',
  cross: 'Cross',
  isolated: 'Isolated',
  oneWay: 'One-way',
  hedge: 'Hedge',
  change24h: '24h',
  transfer: 'Transfer margin',
  orderTypeInfo: 'Order type help',
  transferNotice: 'Available funds are set when the session is created. For paper, create a new session to change the initial cash.',
  typeHelp: {
    limit: 'Limit: rest at your price; it does not take liquidity until filled.',
    market: 'Market: fill immediately at the best available price.',
    'stop-limit': 'Stop-limit: once the trigger is hit, rest a limit order at your price.',
    'stop-market': 'Stop-market: once the trigger is hit, fill at market.',
    'take-profit-limit': 'TP limit: once the trigger is hit, rest a limit order at your price.',
    'take-profit-market': 'TP market: once the trigger is hit, fill at market.',
    'trailing-stop': 'Trailing stop: trigger after the price retraces the given percentage.',
  },
  emptyPosition: 'No position to close',
  waitingBook: 'Waiting for the order book',
  exceedsPosition: 'Quantity exceeds the position',
  types: {
    limit: 'Limit',
    market: 'Market',
    'stop-limit': 'Stop-limit',
    'stop-market': 'Stop-market',
    'take-profit-limit': 'TP limit',
    'take-profit-market': 'TP market',
    'trailing-stop': 'Trailing stop',
  },
};

const LIMIT_LIKE: ReadonlySet<OrderType> = new Set(['limit', 'stop-limit', 'take-profit-limit']);
const CONDITIONAL: ReadonlySet<OrderType> = new Set(['stop-limit', 'stop-market', 'take-profit-limit', 'take-profit-market']);
const MARKET_LIKE: ReadonlySet<OrderType> = new Set(['market', 'stop-market', 'take-profit-market', 'trailing-stop']);

const ERROR_KEY: Readonly<Record<string, string>> = {
  'missing-instrument': 'executor.ticket.error.missingInstrument',
  'unsupported-type': 'executor.ticket.error.unsupportedType',
  'bad-qty': 'executor.ticket.error.badQty',
  'order-lot-size': 'executor.ticket.error.lotSize',
  'order-too-small': 'executor.ticket.error.tooSmall',
  'min-notional': 'executor.ticket.error.minNotional',
  'missing-price': 'executor.ticket.error.missingPrice',
  'bad-price': 'executor.ticket.error.badPrice',
  'missing-trigger': 'executor.ticket.error.missingTrigger',
  'bad-trigger': 'executor.ticket.error.badTrigger',
  'bad-trailing': 'executor.ticket.error.badTrailing',
  'unsupported-tif': 'executor.ticket.error.unsupportedTif',
  'post-only-not-supported': 'executor.ticket.error.postOnlyNotSupported',
  'post-only-requires-limit': 'executor.ticket.error.postOnlyRequiresLimit',
  'price-limit-exceeded': 'executor.ticket.error.priceLimit',
  'missing-reference': 'executor.ticket.error.missingReference',
  'bad-leverage': 'executor.ticket.error.badLeverage',
  'bad-tp-sl': 'executor.ticket.error.badTpSl',
  'tp-sl-not-supported': 'executor.ticket.error.tpSlNotSupported',
};

const ERROR_FALLBACK: Readonly<Record<string, string>> = {
  'missing-instrument': '请选择标的',
  'unsupported-type': '这个执行器不支持该订单类型',
  'bad-qty': '数量格式不对',
  'order-lot-size': '数量不符合整手规则',
  'order-too-small': '数量低于最小下单量',
  'min-notional': '低于最小名义金额',
  'missing-price': '请输入价格',
  'bad-price': '价格无效',
  'missing-trigger': '请输入触发价',
  'bad-trigger': '触发价格式不对',
  'bad-trailing': '追踪比例需在 0–20% 之间',
  'unsupported-tif': '这个执行器不支持该生效时间',
  'post-only-not-supported': '这个执行器不支持只做 maker',
  'post-only-requires-limit': '只做 maker 只适用于限价类订单',
  'price-limit-exceeded': '价格超出涨跌停',
  'missing-reference': '缺少参考价',
  'bad-leverage': '杠杆无效',
  'bad-tp-sl': '止盈止损价格无效',
  'tp-sl-not-supported': '该品种不支持止盈止损',
  'quote-needs-price': '请先填写价格或等盘口到达',
  'exceeds-position': '数量超过当前仓位',
  fallback: '请检查输入',
};

function copyOf(t: TicketUiProps['t']): Copy {
  return t?.locale === 'en' ? EN : ZH;
}

function errorText(t: TicketUiProps['t'], code: string): string {
  const key = ERROR_KEY[code];
  const fromCore = key === undefined ? undefined : t?.(key);
  if (fromCore !== undefined && fromCore !== key) return fromCore;
  return ERROR_FALLBACK[code] ?? ERROR_FALLBACK['fallback']!;
}

function numeric(value: string | null | undefined): number | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  const parsed = Number(value.replaceAll(',', ''));
  return Number.isFinite(parsed) ? parsed : undefined;
}

function displayInstrument(symbol: string): string {
  return symbol.replace(/^(?:[a-z][a-z0-9-]*(?::|\.))+/, '');
}

function baseOf(instrument: string, fallback: string): string {
  const clean = displayInstrument(instrument);
  const slash = clean.indexOf('/');
  if (slash > 0) return clean.slice(0, slash);
  const dash = clean.indexOf('-');
  if (dash > 0) return clean.slice(0, dash);
  for (const quote of ['USDT', 'USDC', 'BUSD', 'USD', 'BTC', 'ETH']) {
    if (clean.endsWith(quote) && clean.length > quote.length) return clean.slice(0, -quote.length);
  }
  return fallback;
}

/** 数量最多留 8 位小数；不能走 String(Number(...))，2e-8 会被十进制校验拒掉。 */
function decimalText(value: number, digits = 8): string {
  if (!Number.isFinite(value) || value <= 0) return '';
  const fixed = value.toFixed(digits);
  return fixed.includes('.') ? fixed.replace(/0+$/u, '').replace(/\.$/u, '') : fixed;
}

function formatNumber(value: number | undefined, t: TicketUiProps['t'], digits = 2): string {
  if (value === undefined || !Number.isFinite(value)) return '—';
  return value.toLocaleString(numberLocale(t), { maximumFractionDigits: digits });
}

function modeLabel(mode: string, t: TicketUiProps['t']): string {
  if (mode === 'live') return t?.('executor.ticket.mode.live') ?? '实盘';
  if (mode === 'testnet') return t?.('executor.ticket.mode.testnet') ?? '测试网';
  return t?.('executor.ticket.mode.paper') ?? '模拟';
}

function positiveQty(props: TicketUiProps, instrument: string): number | undefined {
  if (props.position === undefined || props.position.instrument !== instrument) return undefined;
  const qty = numeric(props.position.qty);
  return qty === undefined ? undefined : qty;
}

function OpenDetailButton({ t, instrument, onOpen }: { readonly t: TicketUiProps['t']; readonly instrument: string; readonly onOpen?: (instrument: string) => void }): ReactElement | null {
  if (onOpen === undefined) return null;
  const label = t?.('executor.ticket.openDetail') ?? '打开标的详情';
  return (
    <button
      className="dsh-invest-binance-perp-open"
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

export function BinancePerpTicket(props: TicketUiProps): ReactElement {
  if (typeof document !== 'undefined') ensureBinancePerpStyles(document);
  const t = props.t;
  const copy = copyOf(t);
  const form = props.form;
  const entries = orderFormEntries(form).filter(entry => Object.hasOwn(copy.types, entry.type));
  const [draft, setDraft] = useState<OrderFormDraft>(() => {
    const base = createOrderFormDraft(form);
    const seed = props.seed;
    if (seed === undefined) return { ...base, instrument: props.instruments[0]?.symbol ?? '' };
    const available = entries.map((entry) => entry.type);
    const type = available.includes(seed.type) ? seed.type : base.type;
    const entry = orderFormEntryOf(form, type);
    const tifs = entry?.timeInForces ?? ['GTC'];
    return {
      ...base,
      // 目录还没到时也要认持仓种子。
      instrument: seed.instrument === '' || props.instruments.length === 0 || props.instruments.some((entry) => entry.symbol === seed.instrument)
        ? seed.instrument
        : base.instrument,
      side: seed.side,
      type,
      qty: seed.qty,
      price: seed.price ?? base.price,
      timeInForce: tifs.includes('GTC') ? 'GTC' : tifs[0]!,
      reduceOnly: seed.reduceOnly === true,
    };
  });
  const activeEntry = orderFormEntryOf(form, draft.type);
  const orderType = draft.type as OrderType;
  const timeInForces = activeEntry?.timeInForces ?? ['GTC'];
  // 合约页默认按 USDT 报数量；持仓种子里的数量是规范单位（币），不能按显示单位解释。
  const [unit, setUnit] = useState<'coin' | 'quote'>(props.seed !== undefined ? 'coin' : 'quote');
  const [picking, setPicking] = useState(false);
  const [touched, setTouched] = useState(false);
  const [closeMode, setCloseMode] = useState(props.seed?.reduceOnly === true);
  const [ticker, setTicker] = useState<TicketTicker | undefined>(undefined);
  const [mark, setMark] = useState<number | undefined>(undefined);
  const [funding, setFunding] = useState<TicketFundingRate | undefined>(undefined);
  const [lastTone, setLastTone] = useState<'up' | 'down' | 'flat'>('flat');
  const [premium, setPremium] = useState<PremiumFacts | undefined>(undefined);
  const [premiumApi, setPremiumApi] = useState(() => premiumData());
  const priceEdited = useRef(false);

  const venue = props.action.pluginId;
  const market = props.executor.marketType ?? '';
  const reportedInstrument = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (reportedInstrument.current === draft.instrument) return;
    reportedInstrument.current = draft.instrument;
    props.onInstrumentChange?.(draft.instrument);
  }, [draft.instrument, props.onInstrumentChange]);

  const lastInstrument = useRef(draft.instrument);
  useEffect(() => {
    if (lastInstrument.current === draft.instrument) return;
    lastInstrument.current = draft.instrument;
    setDraft((current) => ({
      ...current,
      qty: '', price: '', triggerPrice: '', trailingPercent: '',
    }));
  }, [draft.instrument]);

  const tickerSub = useRef(props.subscribeTicker);
  const markSub = useRef(props.subscribeMarkPrice);
  const fundingSub = useRef(props.subscribeFundingRate);
  const previousLast = useRef<number | undefined>(undefined);
  useEffect(() => { tickerSub.current = props.subscribeTicker; }, [props.subscribeTicker]);
  useEffect(() => { markSub.current = props.subscribeMarkPrice; }, [props.subscribeMarkPrice]);
  useEffect(() => { fundingSub.current = props.subscribeFundingRate; }, [props.subscribeFundingRate]);
  useEffect(() => {
    setTicker(undefined);
    setMark(undefined);
    setFunding(undefined);
    setLastTone('flat');
    previousLast.current = undefined;
    if (draft.instrument === '' || market === '') return undefined;
    const offTicker = tickerSub.current?.(venue, draft.instrument, market, (tick) => {
      if (tick.last !== undefined) {
        const previous = previousLast.current;
        previousLast.current = tick.last;
        if (previous !== undefined && tick.last !== previous) setLastTone(tick.last > previous ? 'up' : 'down');
      }
      setTicker(tick);
    });
    const offMark = markSub.current?.(venue, draft.instrument, market, (price: TicketMarkPrice) => {
      setMark(price.markPrice);
    });
    const offFunding = fundingSub.current?.(venue, draft.instrument, market, (rate: TicketFundingRate) => {
      setFunding(rate);
    });
    return () => {
      offTicker?.();
      offMark?.();
      offFunding?.();
    };
  }, [draft.instrument, market, venue]);

  /*
   * 期货 WS 的 markPrice/ticker 频道在部分网络没有帧；provider 自己的 dataset 走
   * 宿主 2s 轮询 REST，页面仍是一条推送。两个来源都保留：dataset 先到就用它。
   */
  useEffect(() => subscribePremiumData(() => { setPremiumApi(premiumData()); }), []);
  useEffect(() => {
    setPremium(undefined);
    const data = premiumApi;
    const ticker = premiumTickerOf(draft.instrument);
    if (data === undefined || ticker === '') return undefined;
    try {
      return data.subscribe(PREMIUM_DATASET, { ticker }, (event) => {
        const payload = premiumFactsOf(event.data);
        if (payload !== undefined) setPremium(payload);
      });
    } catch {
      return undefined;
    }
  }, [draft.instrument, premiumApi]);
  const previousPremiumLast = useRef<number | undefined>(undefined);
  useEffect(() => {
    const last = premium?.last;
    if (last === undefined) return;
    const previous = previousPremiumLast.current;
    previousPremiumLast.current = last;
    if (previous !== undefined && last !== previous) setLastTone(last > previous ? 'up' : 'down');
  }, [premium?.last]);

  const hasSeam = props.loadBook !== undefined || props.subscribeBook !== undefined || props.book !== undefined;
  const book = useOrderBookFeed({
    venue,
    instrument: draft.instrument,
    market,
    ...(props.book === undefined ? {} : { book: props.book }),
    ...(props.loadBook === undefined ? {} : { loadBook: props.loadBook }),
    ...(props.subscribeBook === undefined ? {} : { subscribeBook: props.subscribeBook }),
  });
  const bookState = book.levels.length > 0 ? 'ready' : book.loading ? 'loading' : hasSeam ? 'empty' : 'none';

  const best = useMemo(() => {
    let bid: number | undefined;
    let ask: number | undefined;
    for (const level of book.levels) {
      const price = numeric(level.price);
      if (price === undefined) continue;
      if (level.side === 'ask') ask = ask === undefined ? price : Math.min(ask, price);
      else bid = bid === undefined ? price : Math.max(bid, price);
    }
    return { bid, ask, mid: bid !== undefined && ask !== undefined ? (bid + ask) / 2 : ask ?? bid };
  }, [book.levels]);

  const typedPrice = numeric(draft.price);
  const explicitPrice = limitLike(orderType) || (marketLike(orderType) && orderType !== 'market') ? typedPrice : undefined;
  const referencePrice = explicitPrice ?? premium?.last ?? ticker?.last ?? best.mid;
  const baseUnit = baseOf(draft.instrument, '');
  const coinUnit = baseUnit === '' ? (unit === 'quote' ? '' : form.currency) : baseUnit;
  const quoteUnit = form.currency;
  const displayQty = numeric(draft.qty);
  const coinQty = displayQty === undefined
    ? undefined
    : unit === 'quote'
      ? (referencePrice === undefined || referencePrice <= 0 ? undefined : displayQty / referencePrice)
      : displayQty;
  const orderValue = coinQty !== undefined && referencePrice !== undefined ? coinQty * referencePrice : undefined;

  const equity = numeric(props.account.equity);
  const accountLeverage = props.account.leverage ?? (props.account.mode === 'paper' ? 1 : undefined);
  const [leverage, setLeverage] = useState<number | undefined>(accountLeverage);
  const [notice, setNotice] = useState<string | undefined>(undefined);
  const [typeHelp, setTypeHelp] = useState(false);
  useEffect(() => { setLeverage(accountLeverage); }, [accountLeverage]);
  const marginMode = props.account.marginMode ?? 'cross';
  const positionMode = props.account.positionMode ?? 'one-way';
  const positionQty = positiveQty(props, draft.instrument);
  const positionLong = positionQty !== undefined && positionQty > 0;
  const positionShort = positionQty !== undefined && positionQty < 0;
  const hasClosePosition = positionLong || positionShort;
  const closeQty = positionQty !== undefined && hasClosePosition ? Math.abs(positionQty) : undefined;
  const maxNotional = leverage !== undefined && equity !== undefined && equity > 0 ? equity * leverage : undefined;
  const maxCoin = closeMode
    ? closeQty
    : maxNotional !== undefined && referencePrice !== undefined && referencePrice > 0
      ? maxNotional / referencePrice
      : undefined;
  const margin = leverage !== undefined && leverage > 0 && orderValue !== undefined ? orderValue / leverage : undefined;

  /*
   * 首帧盘口/报价到达时把限价填成中间价：币安下单页也是带默认价的。用户一改
   * 价格（包括清空）就不再自动覆盖，校验错误仍然看得见。
   */
  useEffect(() => {
    if (priceEdited.current || draft.price !== '' || !LIMIT_LIKE.has(orderType)) return;
    const price = best.mid ?? premium?.last ?? ticker?.last;
    if (price === undefined || price <= 0) return;
    setDraft((current) => current.price === ''
      ? { ...current, price: decimalText(price, priceDigits(best.ask, best.bid, book.levels)) }
      : current);
  }, [best.mid, best.ask, best.bid, ticker?.last, draft.price, draft.type, book.levels]);

  const validationDraft = useMemo<OrderFormDraft>(() => ({
    ...draft,
    qty: coinQty === undefined ? '' : decimalText(coinQty),
    reduceOnly: closeMode,
    leverage: leverage === undefined ? '' : String(leverage),
  }), [draft, coinQty, closeMode, leverage]);
  const validation = orderFormValidation(form, validationDraft, referencePrice !== undefined && referencePrice > 0 ? { referencePrice } : {});
  const preview = useOrderFormPreview({
    form,
    draft: validationDraft,
    accountId: props.account.accountId,
    ...(referencePrice === undefined ? {} : { referencePrice }),
    ...(props.loadOrderPreview === undefined ? {} : { load: props.loadOrderPreview }),
  });
  const localError = (() => {
    if (draft.qty === '') return undefined;
    if (closeMode && !hasClosePosition) return 'no-close-position';
    if (closeMode && closeQty !== undefined && coinQty !== undefined && coinQty > closeQty + 1e-12) return 'exceeds-position';
    if (unit === 'quote' && coinQty === undefined) return 'quote-needs-price';
    return undefined;
  })();
  const canSubmit = localError === undefined && validation.ok && preview?.ok !== false && (preview?.issues?.length ?? 0) === 0;
  const submitDisabled = props.disabled === true || !canSubmit;
  const errorCode = localError ?? (validation.ok ? undefined : validation.code);
  /* 只点了「最优价」而没填数量时不要弹「数量无效」；有数量才进入校验提示。 */
  const hasAnyInput = draft.qty !== '';

  const primarySide: Side = closeMode
    ? (positionShort ? 'buy' : 'sell')
    : draft.side;
  const closeBuyDisabled = closeMode && !positionShort;
  const closeSellDisabled = closeMode && !positionLong;
  const sliderPercent = maxCoin === undefined || maxCoin <= 0 || coinQty === undefined
    ? 0
    : Math.max(0, Math.min(100, Math.round((coinQty / maxCoin) * 100)));
  const selectedStop = Math.round(sliderPercent / 25) * 25;

  function update(patch: Partial<OrderFormDraft>): void {
    setTouched(true);
    setDraft((current) => ({ ...current, ...patch }));
  }

  function changeUnit(next: 'coin' | 'quote'): void {
    if (next === unit) return;
    const current = numeric(draft.qty);
    if (current === undefined) {
      setUnit(next);
      return;
    }
    if (referencePrice === undefined || referencePrice <= 0) {
      setUnit(next);
      setDraft((entry) => ({ ...entry, qty: '' }));
      return;
    }
    const converted = next === 'coin' ? current / referencePrice : current * referencePrice;
    setUnit(next);
    setDraft((entry) => ({ ...entry, qty: decimalText(converted) }));
  }

  function applyBest(): void {
    // 开仓用中间价：两个按钮同时在场，按买一/卖一填都会把另一边放到会成交的价格。
    // 平仓按要平的方向取对手价。
    const price = closeMode ? (positionShort ? best.ask : best.bid) : best.mid;
    if (price === undefined) return;
    priceEdited.current = true;
    update({ price: decimalText(price, priceDigits(best.ask, best.bid, book.levels)) });
  }

  function applyPercent(percent: number): void {
    if (maxCoin === undefined || referencePrice === undefined || referencePrice <= 0) return;
    const coin = (maxCoin * percent) / 100;
    update({ qty: decimalText(unit === 'coin' ? coin : coin * referencePrice) });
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

  function submit(side: Side): void {
    setTouched(true);
    setDraft((current) => ({ ...current, side }));
    if (submitDisabled) return;
    const result = orderFormCall(
      form,
      { ...validationDraft, side },
      referencePrice !== undefined && referencePrice > 0 ? { referencePrice } : {},
    );
    if (!result.ok) return;
    props.submit(result.call);
  }

  const effectiveLast = premium?.last ?? ticker?.last;
  const effectiveMark = premium?.markPrice ?? mark;
  const effectiveFunding = premium?.fundingRate === undefined
    ? funding
    : { fundingRate: premium.fundingRate, ...(premium.nextFundingTime === undefined ? {} : { nextFundingTime: premium.nextFundingTime }) };
  const changePct = ticker?.changePct;
  const tifVisible = LIMIT_LIKE.has(orderType);
  const errorVisible = touched && hasAnyInput && errorCode !== undefined;
  const maxLabel = closeMode ? copy.maxClose : copy.maxOpen;
  const maxValue = closeMode
    ? (closeQty === undefined ? '—' : `${formatNumber(closeQty, t, 8)} ${coinUnit}`)
    : (maxNotional === undefined ? '—' : `${formatNumber(maxNotional, t, 2)} ${quoteUnit}`);
  const marginValue = orderValue === undefined
    ? `0.00 ${quoteUnit}`
    : margin === undefined ? '—' : `${margin.toFixed(2)} ${quoteUnit}`;

  return (
    <div
      className="dsh-invest-binance-perp"
      data-ticket
      data-ticket-kind={props.action.kind}
      data-book={bookState}
      data-side={draft.side}
      data-executor-ui="binance"
      data-executor-ui-slot="ticket"
      data-binance-perp-ticket
    >
      <div className="dsh-invest-binance-perp-head">
        <div className="dsh-invest-binance-perp-symbol">
          {props.onPickSymbol === undefined ? (
            props.instruments.length === 0 ? (
              <label className="dsh-invest-binance-perp-symbol-main">
                <span className="dsh-invest-binance-perp-mark" aria-hidden="true">B</span>
                <input
                  className="dsh-invest-binance-perp-symbol-input"
                  data-ticket-instrument
                  aria-label={t?.('executor.ticket.symbol') ?? '标的'}
                  value={draft.instrument}
                  placeholder="BTCUSDT"
                  onChange={(event) => update({ instrument: event.target.value })}
                />
                <span className="dsh-invest-binance-perp-badge">{copy.perpBadge}</span>
              </label>
            ) : (
              <label className="dsh-invest-binance-perp-symbol-main">
                <span className="dsh-invest-binance-perp-mark" aria-hidden="true">B</span>
                <select
                  className="dsh-invest-binance-perp-symbol-input"
                  data-ticket-instrument
                  aria-label={t?.('executor.ticket.symbol') ?? '标的'}
                  value={draft.instrument}
                  onChange={(event) => update({ instrument: event.target.value })}
                >
                  {props.instruments.map((entry) => (
                    <option key={entry.symbol} value={entry.symbol}>{entry.label ?? entry.symbol}</option>
                  ))}
                </select>
                <span className="dsh-invest-binance-perp-badge">{copy.perpBadge}</span>
                <svg className="dsh-invest-binance-perp-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
              </label>
            )
          ) : (
            <button
              className="dsh-invest-binance-perp-symbol-main"
              type="button"
              data-ticket-instrument-picker
              aria-haspopup="dialog"
              aria-busy={picking}
              aria-label={draft.instrument === '' ? '选择标的' : `选择标的：${displayInstrument(draft.instrument)}`}
              disabled={picking}
              onClick={() => { void pickSymbol(); }}
            >
              <span className="dsh-invest-binance-perp-mark" aria-hidden="true">B</span>
              <span className="dsh-invest-binance-perp-symbol-name">{draft.instrument === '' ? '选择标的' : displayInstrument(draft.instrument)}</span>
              <span className="dsh-invest-binance-perp-badge">{copy.perpBadge}</span>
              <svg className="dsh-invest-binance-perp-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
            </button>
          )}
          <OpenDetailButton t={t} instrument={draft.instrument} {...(props.onOpenInstrument === undefined ? {} : { onOpen: props.onOpenInstrument })} />
        </div>
        <div className="dsh-invest-binance-perp-sub">
          {changePct === undefined ? null : (
            <span className="dsh-invest-binance-perp-change" data-tone={changePct >= 0 ? 'up' : 'down'}>
              {`${changePct >= 0 ? '+' : ''}${changePct.toFixed(2)}%`} <i>{copy.change24h}</i>
            </span>
          )}
          <span>{t?.('executor.ticket.settlement', { mode: modeLabel(props.executor.mode, t), unit: quoteUnit }) ?? `${modeLabel(props.executor.mode, t)} · ${quoteUnit} 结算`}</span>
        </div>
      </div>

      <div className="dsh-invest-binance-perp-layout">
        <form className="dsh-invest-binance-perp-form" onSubmit={(event) => { event.preventDefault(); }}>
          <div className="dsh-invest-binance-perp-tabs" role="group" aria-label="开仓或平仓">
            <button
              className="dsh-invest-binance-perp-tab"
              type="button"
              data-ticket-mode="open"
              aria-pressed={!closeMode}
              onClick={() => { setTouched(true); setCloseMode(false); }}
            >
              {copy.open}
            </button>
            <button
              className="dsh-invest-binance-perp-tab"
              type="button"
              data-ticket-mode="close"
              data-ticket-reduce-only
              aria-pressed={closeMode}
              aria-checked={closeMode}
              onClick={() => { setTouched(true); setCloseMode(true); }}
            >
              {copy.close}
            </button>
          </div>

          <div className="dsh-invest-binance-perp-chips" role="group">
            <div className="dsh-invest-binance-perp-chip" title={t?.('executor.ticket.marginMode') ?? '保证金模式'}>
              <span>{marginMode === 'isolated' ? copy.isolated : copy.cross}</span>
              <select
                className="dsh-invest-binance-perp-leverage-select"
                data-ticket-margin-select
                aria-label={t?.('executor.ticket.marginMode') ?? '保证金模式'}
                value={marginMode ?? 'cross'}
                onChange={(event) => {
                  const next = event.target.value === 'isolated' ? 'isolated' as const : 'cross' as const;
                  props.submit({ actionName: 'account.setMarginMode', args: { marginMode: next, instrument: draft.instrument } });
                }}
              >
                <option value="cross">{copy.cross}</option>
                <option value="isolated">{copy.isolated}</option>
              </select>
            </div>
            <div className="dsh-invest-binance-perp-chip dsh-invest-binance-perp-chip-leverage" title={t?.('executor.ticket.leverage') ?? '杠杆'}>
              <span>{leverage === undefined ? '—' : `${leverage}x`}</span>
              <select
                className="dsh-invest-binance-perp-leverage-select"
                data-ticket-leverage-select
                aria-label={t?.('executor.ticket.leverage') ?? '杠杆'}
                value={leverage === undefined ? '' : String(leverage)}
                onChange={(event) => {
                  const next = Number(event.target.value);
                  if (Number.isFinite(next) && next > 0) {
                    setLeverage(next);
                    setTouched(true);
                  }
                }}
              >
                {leverage === undefined ? <option value="">—</option> : null}
                {LEVERAGES.map((value) => <option key={value} value={value}>{value}x</option>)}
              </select>
            </div>
            <div className="dsh-invest-binance-perp-chip" title={t?.('executor.ticket.positionMode') ?? '持仓模式'}>
              <span>{positionMode === 'hedge' ? copy.hedge : copy.oneWay}</span>
              <select
                className="dsh-invest-binance-perp-leverage-select"
                data-ticket-position-select
                aria-label={t?.('executor.ticket.positionMode') ?? '持仓模式'}
                value={positionMode ?? 'one-way'}
                onChange={(event) => {
                  const next = event.target.value === 'hedge' ? 'hedge' as const : 'one-way' as const;
                  props.submit({ actionName: 'account.setPositionMode', args: { positionMode: next, instrument: draft.instrument } });
                }}
              >
                <option value="one-way">{copy.oneWay}</option>
                <option value="hedge">{copy.hedge}</option>
              </select>
            </div>
          </div>
          {notice === undefined ? null : <p className="dsh-invest-binance-perp-notice" role="status">{notice}</p>}

          <div className="dsh-invest-binance-perp-select" data-ticket-type={draft.type}>
            <span className="dsh-invest-binance-perp-type-value" aria-hidden="true">{copy.types[orderType] ?? draft.type}</span>
            <select
              className="dsh-invest-binance-perp-type-select"
              data-ticket-type-select
              aria-label={t?.('executor.ticket.orderType') ?? '订单类型'}
              value={draft.type}
              onChange={(event) => update({ type: event.target.value })}
            >
              {entries.map(({ type }) => (
                <option key={type} value={type} data-ticket-type-option={type}>{copy.types[type as OrderType] ?? type}</option>
              ))}
            </select>
            <button
              type="button"
              className="dsh-invest-binance-perp-type-info"
              aria-label={copy.orderTypeInfo}
              aria-expanded={typeHelp}
              onClick={() => setTypeHelp((value) => !value)}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                <circle cx="12" cy="12" r="9" />
                <path d="M12 11v5M12 8h.01" strokeLinecap="round" />
              </svg>
            </button>
            {typeHelp ? <div className="dsh-invest-binance-perp-type-help" role="tooltip">{copy.typeHelp[orderType] ?? copy.orderTypeInfo}</div> : null}
            <i className="dsh-invest-binance-perp-type-divider" aria-hidden="true" />
            <svg className="dsh-invest-binance-perp-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
          </div>

          {LIMIT_LIKE.has(orderType) || (MARKET_LIKE.has(orderType) && orderType !== 'market') ? (
            <div className="dsh-invest-binance-perp-price-row">
              <label className="dsh-invest-binance-perp-price-card">
                <span className="dsh-invest-binance-perp-field-label">
                  {LIMIT_LIKE.has(orderType) ? `${copy.price} (${quoteUnit})` : `${copy.referencePrice} (${quoteUnit})`}
                </span>
                <input
                  className="dsh-invest-binance-perp-price-input"
                  data-ticket-price
                  inputMode="decimal"
                  value={draft.price}
                  aria-label={copy.price}
                  onChange={(event) => { priceEdited.current = true; update({ price: event.target.value }); }}
                />
              </label>
              {LIMIT_LIKE.has(orderType) ? (
                <button
                  className="dsh-invest-binance-perp-best"
                  type="button"
                  data-ticket-best-price
                  disabled={best.mid === undefined}
                  onClick={applyBest}
                >
                  {copy.best}
                </button>
              ) : null}
            </div>
          ) : null}

          {CONDITIONAL.has(orderType) ? (
            <label className="dsh-invest-binance-perp-field">
              <span className="dsh-invest-binance-perp-field-label">{t?.('executor.ticket.triggerPrice') ?? '触发价'} ({quoteUnit})</span>
              <input
                className="dsh-invest-binance-perp-input"
                data-ticket-trigger
                inputMode="decimal"
                value={draft.triggerPrice}
                aria-label={t?.('executor.ticket.triggerPrice') ?? '触发价'}
                onChange={(event) => update({ triggerPrice: event.target.value })}
              />
            </label>
          ) : null}

          {orderType === 'trailing-stop' ? (
            <label className="dsh-invest-binance-perp-field">
              <span className="dsh-invest-binance-perp-field-label">{t?.('executor.ticket.trailingPercent') ?? '追踪比例'}</span>
              <input
                className="dsh-invest-binance-perp-input"
                data-ticket-trailing
                inputMode="decimal"
                value={draft.trailingPercent}
                aria-label={t?.('executor.ticket.trailingPercent') ?? '追踪比例'}
                onChange={(event) => update({ trailingPercent: event.target.value })}
              />
            </label>
          ) : null}

          <label className="dsh-invest-binance-perp-qty-card">
            <input
              className="dsh-invest-binance-perp-qty-input"
              data-ticket-qty
              inputMode="decimal"
              value={draft.qty}
              aria-label={copy.qty}
              placeholder={copy.qty}
              onChange={(event) => update({ qty: event.target.value })}
            />
            <select
              className="dsh-invest-binance-perp-unit"
              data-ticket-unit
              aria-label="数量单位"
              value={unit}
              onChange={(event) => changeUnit(event.target.value === 'quote' ? 'quote' : 'coin')}
            >
              <option value="quote">{quoteUnit}</option>
              <option value="coin">{coinUnit}</option>
            </select>
          </label>

          <div className="dsh-invest-binance-perp-percent" role="group" aria-label="仓位比例">
            <i className="dsh-invest-binance-perp-percent-line" aria-hidden="true" />
            {[0, 25, 50, 75, 100].map((percent) => (
              <button
                key={percent}
                className="dsh-invest-binance-perp-percent-stop"
                type="button"
                data-ticket-percent-stop={percent}
                aria-label={`${String(percent)}%`}
                aria-pressed={selectedStop === percent}
                onClick={() => { applyPercent(percent); }}
              />
            ))}
          </div>

          <div className="dsh-invest-binance-perp-available">
            <span>{props.executor.mode === 'paper' ? copy.available : copy.equity}</span>
            <b data-empty={props.account.equity === null ? '' : undefined}>
              {props.account.equity === null ? copy.unread : `${props.account.equity} ${props.account.currency ?? quoteUnit}`}
            </b>
            <button type="button" className="dsh-invest-binance-perp-plus" title={copy.transfer} aria-label={copy.transfer} onClick={() => setNotice(copy.transferNotice)}>+</button>
          </div>

          <div className="dsh-invest-binance-perp-tif-row">
            {tifVisible ? (
              <label className="dsh-invest-binance-perp-tif">
                <select
                  data-ticket-tif
                  aria-label={t?.('executor.ticket.timeInForce') ?? '生效时间'}
                  value={draft.timeInForce}
                  onChange={(event) => update({ timeInForce: event.target.value as OrderFormDraft['timeInForce'] })}
                >
                  {timeInForces.map((value) => (
                    <option key={value} value={value}>{value}</option>
                  ))}
                </select>
              </label>
            ) : null}
            {orderType === 'limit' && activeEntry?.fields.includes('postOnly') === true ? (
              <label className="dsh-invest-binance-perp-post">
                <input type="checkbox" data-ticket-post-only checked={draft.postOnly} onChange={(event) => update({ postOnly: event.target.checked })} />
                <span>{copy.postOnly}</span>
              </label>
            ) : null}
          </div>

          <div className="dsh-invest-binance-perp-actions-panel">
            <div className="dsh-invest-binance-perp-stats">              <span className="dsh-invest-binance-perp-stat-label" title={maxLabel}>{maxLabel}</span>              <b>{maxValue}</b>              <span className="dsh-invest-binance-perp-stat-label" title={copy.margin}>{copy.margin}</span>              <b>{marginValue}</b>            </div>            <button              className="dsh-invest-binance-perp-action dsh-invest-binance-perp-action-long"              type="button"              data-ticket-side-buy              data-ticket-submit-long              {...(primarySide === 'buy' ? { 'data-ticket-submit': '' } : {})}              aria-label={closeMode ? copy.closeShort : copy.openLong}              disabled={submitDisabled || closeBuyDisabled}              onClick={() => { submit('buy'); }}            >              {closeMode ? copy.closeShort : copy.openLong}              <small>{closeMode ? copy.buy : copy.bullish}</small>            </button>
            <div className="dsh-invest-binance-perp-stats">              <span className="dsh-invest-binance-perp-stat-label" title={maxLabel}>{maxLabel}</span>              <b>{maxValue}</b>              <span className="dsh-invest-binance-perp-stat-label" title={copy.margin}>{copy.margin}</span>              <b>{marginValue}</b>            </div>            <button              className="dsh-invest-binance-perp-action dsh-invest-binance-perp-action-short"              type="button"              data-ticket-side-sell              data-ticket-submit-short              {...(primarySide === 'sell' ? { 'data-ticket-submit': '' } : {})}              aria-label={closeMode ? copy.closeLong : copy.openShort}              disabled={submitDisabled || closeSellDisabled}              onClick={() => { submit('sell'); }}            >              {closeMode ? copy.closeLong : copy.openShort}              <small>{closeMode ? copy.sell : copy.bearish}</small>            </button>
            {errorVisible ? (              <p className="dsh-invest-binance-perp-error" data-ticket-error role="status">{errorText(t, errorCode!)}</p>            ) : null}
          </div>
        </form>

        <div className="dsh-invest-binance-perp-book-col">
          <BinancePerpBook
            t={t}
            levels={book.levels}
            priceUnit={quoteUnit}
            instrument={draft.instrument}
            loading={book.loading}
            {...(effectiveLast === undefined ? {} : { last: effectiveLast })}
            lastTone={lastTone}
            {...(effectiveMark === undefined ? {} : { mark: effectiveMark })}
            {...(effectiveFunding === undefined ? {} : { funding: effectiveFunding })}
          />
        </div>
      </div>
    </div>
  );
}

function limitLike(type: OrderType): boolean {
  return LIMIT_LIKE.has(type);
}

function marketLike(type: OrderType): boolean {
  return MARKET_LIKE.has(type);
}

function priceDigits(ask: number | undefined, bid: number | undefined, levels: readonly { readonly price: string }[]): number {
  let digits = 0;
  for (const value of [ask, bid]) {
    if (value === undefined) continue;
    const fraction = String(value).split('.')[1];
    digits = Math.max(digits, fraction === undefined ? 0 : fraction.length);
  }
  if (digits > 0) return Math.min(8, digits);
  for (const level of levels) {
    const fraction = String(level.price).split('.')[1];
    digits = Math.max(digits, fraction === undefined ? 0 : fraction.length);
  }
  return Math.max(0, Math.min(8, digits));
}
