// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import type {
  AccountView, ActionCall, ActionView, ExecutorSessionView, ExecutorView, OrderForm, OrderFormPreview,
  OrderFormPreviewRequest, PositionView,
} from 'dsh-invest-executor-api';
import {
  OrderFormTicket, createOrderFormDraft, orderFormEntries, orderFormEntryOf, orderFormPreviewRequest,
  orderFormReferencePriceOf, type OrderFormDraft,
} from 'dsh-invest-executor-ticket';
import {
  resolveExecutorUi, useOrderBookFeed, useTickerFeed,
  type OrderBookLevel, type TicketFundingRate, type TicketMarkPrice, type TicketTicker,
} from 'dsh-invest-executor-ui';
import { useEffect, useRef, useState, type ReactElement } from 'react';
import type { Translate } from './i18n.ts';

export interface OrderFormInstrumentRow {
  readonly symbol: string;
  readonly label?: string;
  readonly instrumentRef?: { readonly venue: string; readonly ticker: string; readonly market?: string };
}

/** 与 views.tsx 的 TicketSeed 同形；这里只取 OrderFormFor 用到的字段。 */
export interface OrderFormSeed {
  readonly executorId: string;
  readonly instrument: string;
  readonly side: 'buy' | 'sell';
  readonly type: 'limit' | 'market';
  readonly qty: string;
  readonly price?: string;
  readonly reduceOnly?: boolean;
  readonly tpSlOpen?: boolean;
  readonly amendClientOrderId?: string;
  readonly nonce: number;
}

type FormLoadState =
  | { readonly status: 'loading' }
  | { readonly status: 'failed' }
  | { readonly status: 'not-covered' }
  | { readonly status: 'none' }
  | { readonly status: 'ready'; readonly form: OrderForm };

function cacheKeyOf(sessionId: string | undefined, accountId: string, ticker: string): string {
  return `${sessionId ?? ''}\u0000${accountId}\u0000${ticker}`;
}

function isNotCovered(error: unknown): boolean {
  if (error !== null && typeof error === 'object' && (error as { code?: unknown }).code === 'not-covered') return true;
  const message = error instanceof Error ? error.message : String(error);
  return /(?:^|[:\s])not-covered(?:$|[:\s])/.test(message);
}

function nextActionId(): string {
  const uuid = globalThis.crypto?.randomUUID?.();
  return uuid ?? `ui-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * 改单票据提交成 `order.modify`：只带改单能改的字段，方向/类型/标的由目标订单决定。
 * `timeInForce` / `postOnly` 不在改单动作里（各交易所的 amend 支持不一）。
 */
function amendIntentOf(
  clientOrderId: string,
  args: Readonly<Record<string, unknown>>,
): { readonly actionName: string; readonly args: Readonly<Record<string, unknown>> } {
  const next: Record<string, unknown> = { clientOrderId };
  for (const key of ['qty', 'price', 'stopPrice'] as const) {
    const value = args[key];
    if (typeof value === 'string' || typeof value === 'number') next[key] = value;
  }
  return { actionName: 'order.modify', args: next };
}

function numericOf(value: string): number | undefined {
  if (value.trim() === '') return undefined;
  const parsed = Number(value.replaceAll(',', ''));
  return Number.isFinite(parsed) ? parsed : undefined;
}

function finiteNumber(value: number | undefined): number | undefined {
  return value !== undefined && Number.isFinite(value) ? value : undefined;
}

function bestMid(levels: readonly OrderBookLevel[]): number | undefined {
  let bid: number | undefined;
  let ask: number | undefined;
  for (const level of levels) {
    const price = numericOf(level.price);
    if (price === undefined) continue;
    if (level.side === 'bid') bid = bid === undefined ? price : Math.max(bid, price);
    else ask = ask === undefined ? price : Math.min(ask, price);
  }
  return bid !== undefined && ask !== undefined ? (bid + ask) / 2 : bid ?? ask;
}

function tickerMidOf(ticker: TicketTicker | undefined): number | undefined {
  const bid = finiteNumber(ticker?.bid);
  const ask = finiteNumber(ticker?.ask);
  return bid !== undefined && ask !== undefined ? (bid + ask) / 2 : bid ?? ask;
}

/** 把字符串标的补成结构化身份：venue / market 来自会话账户与执行器，不从 ticker 拆。 */
function structuredArgsOf(args: Readonly<Record<string, unknown>>, executor: ExecutorView): Readonly<Record<string, unknown>> {
  const raw = args['instrument'];
  if (typeof raw !== 'string' || raw === '') return args;
  return {
    ...args,
    instrument: {
      venue: executor.venue,
      ticker: raw,
      ...(executor.marketType === undefined || executor.marketType === '' ? {} : { market: executor.marketType }),
    },
  };
}

export interface OrderFormForProps {
  readonly t: Translate;
  readonly view: ExecutorSessionView;
  readonly sessionId?: string;
  readonly executor: ExecutorView;
  readonly account: AccountView;
  readonly action: ActionView;
  readonly instruments: readonly OrderFormInstrumentRow[];
  readonly positions: readonly PositionView[];
  readonly seed?: OrderFormSeed;
  onSubmitTicket(call: ActionCall): void;
  readonly loadOrderForm?: (accountId: string, ticker: string) => Promise<OrderForm | null>;
  readonly loadOrderPreview?: (request: OrderFormPreviewRequest) => Promise<OrderFormPreview | null>;
  readonly pickSymbol?: (venue: string, current: string, kind: string) => Promise<string | undefined>;
  readonly loadBook?: (venue: string, instrument: string, market: string) => Promise<readonly OrderBookLevel[]>;
  readonly subscribeBook?: (venue: string, instrument: string, market: string, onLevels: (levels: readonly OrderBookLevel[]) => void) => () => void;
  readonly subscribeTicker?: (venue: string, instrument: string, market: string, onTick: (tick: TicketTicker) => void) => () => void;
  readonly subscribeMarkPrice?: (venue: string, instrument: string, market: string, onPrice: (price: TicketMarkPrice) => void) => () => void;
  readonly subscribeFundingRate?: (venue: string, instrument: string, market: string, onRate: (rate: TicketFundingRate) => void) => () => void;
  readonly onInstrumentChange?: (instrument: string) => void;
  readonly onOpenInstrument?: (instrument: string) => void;
  /** 退出改单态，回到挂单列表。 */
  readonly onCancelAmend?: () => void;
}

function OrderFormStatus(props: {
  readonly t: Translate;
  readonly state: 'loading' | 'failed' | 'none' | 'not-covered';
  readonly executor: ExecutorView;
  readonly instruments: readonly OrderFormInstrumentRow[];
  readonly ticker: string;
  onTickerChange(next: string): void;
  readonly onPickSymbol?: (current: string) => Promise<string | undefined>;
  readonly onRetry?: () => void;
  readonly onOpenInstrument?: (instrument: string) => void;
}): ReactElement {
  const { t, state, executor, instruments, ticker } = props;
  const [picking, setPicking] = useState(false);
  const message = state === 'loading'
    ? t('executor.ticket.form.loading')
    : state === 'failed'
      ? t('executor.ticket.form.failed')
      : state === 'none'
        ? t('executor.ticket.form.noForm')
        : t('executor.ticket.form.notCovered');
  async function pick(): Promise<void> {
    if (props.onPickSymbol === undefined || picking) return;
    setPicking(true);
    try {
      const next = await props.onPickSymbol(ticker);
      if (next !== undefined && next !== '') props.onTickerChange(next);
    } finally {
      setPicking(false);
    }
  }
  return (
    <div className="dsh-invest-ticket" data-ticket data-ticket-form-state={state}>
      <form className="dsh-invest-ticket-form" onSubmit={(event) => { event.preventDefault(); }}>
        <div className="dsh-invest-ticket-symbol">
          <div className="dsh-invest-ticket-symbol-row">
            {props.onPickSymbol === undefined ? (
              <label className="dsh-invest-ticket-symbol-trigger">
                <span className="dsh-invest-ticket-symbol-venue" aria-hidden="true">{executor.pluginId.slice(0, 1).toUpperCase()}</span>
                {instruments.length === 0 ? (
                  <input
                    className="dsh-invest-ticket-symbol-input"
                    data-ticket-instrument
                    aria-label={t('executor.ticket.symbol')}
                    value={ticker}
                    placeholder={t('executor.ticket.symbolPlaceholder')}
                    onChange={(event) => props.onTickerChange(event.target.value)}
                  />
                ) : (
                  <select
                    className="dsh-invest-ticket-symbol-input"
                    data-ticket-instrument
                    aria-label={t('executor.ticket.symbol')}
                    value={ticker}
                    onChange={(event) => props.onTickerChange(event.target.value)}
                  >
                    {ticker !== '' && !instruments.some((instrument) => instrument.symbol === ticker)
                      ? <option value={ticker}>{ticker}</option>
                      : null}
                    {instruments.map((instrument) => (
                      <option key={instrument.symbol} value={instrument.symbol}>{instrument.label ?? instrument.symbol}</option>
                    ))}
                  </select>
                )}
              </label>
            ) : (
              <>
                <button
                  className="dsh-invest-ticket-symbol-trigger dsh-invest-ticket-symbol-picker"
                  type="button"
                  data-ticket-instrument-picker
                  aria-haspopup="dialog"
                  aria-busy={picking}
                  aria-label={t('executor.ticket.pickSymbolLabel', { symbol: ticker === '' ? t('executor.ticket.notPicked') : ticker })}
                  disabled={picking}
                  onClick={() => { void pick(); }}
                >
                  <span className="dsh-invest-ticket-symbol-venue" aria-hidden="true">{executor.pluginId.slice(0, 1).toUpperCase()}</span>
                  <span className="dsh-invest-ticket-symbol-picked">{ticker === '' ? t('executor.ticket.pickSymbol') : ticker}</span>
                </button>
                <button
                  className="dsh-invest-ticket-symbol-open"
                  type="button"
                  data-ticket-form-pick
                  onClick={() => { void pick(); }}
                >
                  {t('executor.ticket.form.pickInstrument')}
                </button>
              </>
            )}
          </div>
          <div className="dsh-invest-ticket-product">
            <span className="dsh-invest-ticket-product-badge">{executor.pluginId}</span>
          </div>
        </div>
        <p className="dsh-invest-ticket-error" data-ticket-form-message role="status">{message}</p>
        {state === 'failed' && props.onRetry !== undefined ? (
          <button className="dsh-invest-ticket-submit" type="button" data-ticket-form-retry onClick={props.onRetry}>
            {t('executor.ticket.form.retry')}
          </button>
        ) : null}
      </form>
    </div>
  );
}

/**
 * 读执行器表单、持有草稿与预览，再决定用 provider 组件还是默认票据。
 *
 * 表单按 `(sessionId, accountId, ticker)` 缓存在页面生命周期内；`not-covered`
 * 是终态，网络错误可重试。
 */
export function OrderFormFor(props: OrderFormForProps): ReactElement {
  const { t, executor, account, action, instruments } = props;
  const seededTicker = props.seed !== undefined
    && (instruments.length === 0 || instruments.some((instrument) => instrument.symbol === props.seed!.instrument))
    ? props.seed.instrument
    : undefined;
  const initialTicker = seededTicker ?? instruments[0]?.symbol ?? props.seed?.instrument ?? '';
  const formCacheRef = useRef<Map<string, OrderForm | null>>(new Map());
  const [ticker, setTicker] = useState(initialTicker);
  const [formState, setFormState] = useState<FormLoadState>(() => {
    if (initialTicker === '') return { status: 'loading' };
    const key = cacheKeyOf(props.sessionId, account.accountId, initialTicker);
    if (!formCacheRef.current.has(key)) return { status: 'loading' };
    const cached = formCacheRef.current.get(key);
    return cached === null || cached === undefined
      ? { status: 'none' }
      : { status: 'ready', form: cached };
  });
  const [attempt, setAttempt] = useState(0);
  const [draft, setDraft] = useState<OrderFormDraft | undefined>(undefined);
  const [preview, setPreview] = useState<OrderFormPreview | null>(null);
  const [lastActionId, setLastActionId] = useState<string | undefined>(undefined);
  const loadOrderFormRef = useRef(props.loadOrderForm);
  useEffect(() => { loadOrderFormRef.current = props.loadOrderForm; }, [props.loadOrderForm]);

  const onInstrumentChangeRef = useRef(props.onInstrumentChange);
  useEffect(() => { onInstrumentChangeRef.current = props.onInstrumentChange; }, [props.onInstrumentChange]);
  useEffect(() => {
    if (ticker !== '') onInstrumentChangeRef.current?.(ticker);
  }, [ticker]);

  useEffect(() => {
    if (ticker === '' && instruments[0]?.symbol !== undefined) setTicker(instruments[0].symbol);
  }, [ticker, instruments]);

  useEffect(() => {
    if (ticker === '') {
      setFormState({ status: 'loading' });
      return undefined;
    }
    const key = cacheKeyOf(props.sessionId, account.accountId, ticker);
    if (attempt === 0 && formCacheRef.current.has(key)) {
      const cached = formCacheRef.current.get(key);
      setFormState(cached === null || cached === undefined ? { status: 'none' } : { status: 'ready', form: cached });
      return undefined;
    }
    const loader = loadOrderFormRef.current;
    if (loader === undefined) {
      setFormState({ status: 'failed' });
      return undefined;
    }
    let alive = true;
    setFormState({ status: 'loading' });
    void loader(account.accountId, ticker)
      .then((form) => {
        if (!alive) return;
        formCacheRef.current.set(key, form);
        setFormState(form === null ? { status: 'none' } : form === undefined ? { status: 'failed' } : { status: 'ready', form });
      })
      .catch((error: unknown) => {
        if (!alive) return;
        setFormState(isNotCovered(error) ? { status: 'not-covered' } : { status: 'failed' });
      });
    return () => { alive = false; };
  }, [props.sessionId, account.accountId, ticker, attempt]);

  const form = formState.status === 'ready' ? formState.form : undefined;

  useEffect(() => {
    if (form === undefined) {
      setDraft(undefined);
      return;
    }
    setDraft((current) => {
      if (current !== undefined && current.instrument === ticker) return current;
      const base = createOrderFormDraft(form);
      const seeded = props.seed !== undefined && props.seed.instrument === ticker;
      if (!seeded) return { ...base, instrument: ticker };
      const available = orderFormEntries(form).map((entry) => entry.type);
      const entry = orderFormEntryOf(form, props.seed.type);
      return {
        ...base,
        instrument: ticker,
        side: props.seed.side,
        type: available.includes(props.seed.type) ? props.seed.type : base.type,
        qty: props.seed.qty,
        price: props.seed.price ?? base.price,
        timeInForce: entry?.timeInForces?.includes('GTC') === false ? (entry.timeInForces?.[0] ?? base.timeInForce) : base.timeInForce,
        reduceOnly: props.seed.reduceOnly === true,
      };
    });
  }, [form, ticker, props.seed]);

  const bookFeed = useOrderBookFeed({
    venue: executor.pluginId,
    instrument: ticker,
    ...(executor.marketType === undefined ? {} : { market: executor.marketType }),
    ...(props.loadBook === undefined ? {} : { loadBook: props.loadBook }),
    ...(props.subscribeBook === undefined ? {} : { subscribeBook: props.subscribeBook }),
  });
  const tickerFeed = useTickerFeed({
    venue: executor.pluginId,
    instrument: ticker,
    ...(executor.marketType === undefined ? {} : { market: executor.marketType }),
    ...(props.subscribeTicker === undefined ? {} : { subscribeTicker: props.subscribeTicker }),
  });
  const bookMid = bestMid(bookFeed.levels) ?? tickerMidOf(tickerFeed);
  const lastPrice = finiteNumber(tickerFeed?.last) ?? tickerMidOf(tickerFeed) ?? bookMid;
  const entry = form === undefined || draft === undefined ? undefined : orderFormEntryOf(form, draft.type);
  const referencePrice = orderFormReferencePriceOf(entry, {
    ...(lastPrice === undefined ? {} : { last: lastPrice }),
    ...(bookMid === undefined ? {} : { bookMid }),
  });
  const referenceRef = useRef(referencePrice);
  referenceRef.current = referencePrice;

  const loadPreviewRef = useRef(props.loadOrderPreview);
  useEffect(() => { loadPreviewRef.current = props.loadOrderPreview; }, [props.loadOrderPreview]);
  useEffect(() => {
    if (form === undefined || draft === undefined) {
      setPreview(null);
      return undefined;
    }
    const loader = loadPreviewRef.current;
    if (loader === undefined) {
      setPreview(null);
      return undefined;
    }
    const reference = referenceRef.current;
    const request = orderFormPreviewRequest(
      form,
      draft,
      account.accountId,
      reference === undefined ? {} : { referencePrice: reference },
    );
    if (request === undefined) {
      setPreview(null);
      return undefined;
    }
    let alive = true;
    const timer = setTimeout(() => {
      void loader(request)
        .then((next) => { if (alive) setPreview(next); })
        .catch(() => { if (alive) setPreview(null); });
    }, 300);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [form, draft, account.accountId]);

  const submitIssue = (() => {
    if (lastActionId === undefined) return undefined;
    const receipt = props.view.inbox.find((entry) => entry.actionId === lastActionId);
    if (receipt === undefined || receipt.result !== 'rejected') return undefined;
    return receipt.message ?? receipt.reason;
  })();

  function submitIntent(intent: { readonly actionName: string; readonly args: Readonly<Record<string, unknown>> }): void {
    const actionId = nextActionId();
    setLastActionId(actionId);
    const amendId = props.seed?.amendClientOrderId;
    const nextIntent = amendId !== undefined && intent.actionName === 'order.place'
      ? amendIntentOf(amendId, intent.args)
      : intent;
    props.onSubmitTicket({
      actionId,
      name: nextIntent.actionName,
      actor: 'human',
      admission: 'next-step',
      target: { kind: 'executor', executorId: executor.executorId, accountId: account.accountId },
      args: structuredArgsOf(nextIntent.args, executor),
    });
  }

  function applyTicker(next: string): void {
    if (props.seed?.amendClientOrderId !== undefined) return;
    if (next === ticker) return;
    setTicker(next);
    setFormState({ status: 'loading' });
    setDraft(undefined);
    setPreview(null);
    setLastActionId(undefined);
    setAttempt(0);
  }

  function handleDraftChange(next: OrderFormDraft): void {
    if (props.seed?.amendClientOrderId !== undefined && draft !== undefined) {
      // 改单只允许改价/改量；方向、类型与标的保持原订单的值。
      next = { ...next, instrument: draft.instrument, side: draft.side, type: draft.type };
    }
    if (next.instrument !== ticker) {
      applyTicker(next.instrument);
      return;
    }
    setLastActionId(undefined);
    setDraft(next);
  }

  const handleInstrumentChange = (next: string): void => { applyTicker(next); };

  if (formState.status !== 'ready' || form === undefined) {
    const state = formState.status === 'ready' ? 'loading' : formState.status;
    return (
      <OrderFormStatus
        t={t}
        state={state}
        executor={executor}
        instruments={instruments}
        ticker={ticker}
        onTickerChange={applyTicker}
        {...(props.pickSymbol === undefined ? {} : { onPickSymbol: (current: string) => props.pickSymbol!(executor.pluginId, current, action.kind) })}
        {...(state === 'failed' ? { onRetry: () => { formCacheRef.current.delete(cacheKeyOf(props.sessionId, account.accountId, ticker)); setAttempt((value) => value + 1); } } : {})}
        {...(props.onOpenInstrument === undefined ? {} : { onOpenInstrument: props.onOpenInstrument })}
      />
    );
  }

  const defaultProviderType = orderFormEntries(form)[0]?.type ?? 'limit';
  const providerSeed = props.seed !== undefined && props.seed.instrument === ticker
    ? props.seed
    : ticker === (instruments[0]?.symbol ?? '')
      ? undefined
      : {
        instrument: ticker,
        side: 'buy' as const,
        type: (defaultProviderType === 'limit' || defaultProviderType === 'market' ? defaultProviderType : 'limit') as 'limit' | 'market',
        qty: '',
        nonce: 0,
      };
  const Component = resolveExecutorUi(executor.pluginId, action.kind).Ticket;
  /*
   * 改单态由目标挂单本身给出基线：上一次改单成功后 view.orders 已经换了新价，
   * 再点改价时旧价自然变成这一次的「原价」。
   */
  const amendId = props.seed?.amendClientOrderId;
  const amendingOrder = amendId === undefined
    ? undefined
    : props.view.orders.find((order) => order.clientOrderId === amendId);
  const amend = amendId === undefined
    ? undefined
    : {
      clientOrderId: amendId,
      originalQty: amendingOrder?.qty ?? props.seed?.qty ?? '',
      ...(amendingOrder?.price === undefined || amendingOrder.price === '' ? {} : { originalPrice: amendingOrder.price }),
      ...(props.onCancelAmend === undefined ? {} : { onCancel: props.onCancelAmend }),
    };
  const shownPreview = draft !== undefined && orderFormPreviewRequest(
    form,
    draft,
    account.accountId,
    referencePrice === undefined ? {} : { referencePrice },
  ) !== undefined
    ? preview
    : null;
  if (Component !== undefined) {
    const position = props.positions.find((row) => row.executorId === executor.executorId && row.accountId === account.accountId
      && row.instrument.ticker === ticker);
    const mappedPosition = position === undefined ? undefined : {
      instrument: position.instrument.ticker,
      qty: position.qty,
      ...(position.sellable === undefined ? {} : { sellable: position.sellable }),
    };
    return (
      <Component
        t={t}
        executor={executor}
        account={account}
        action={action}
        form={form}
        instruments={instruments}
        {...(amend === undefined ? {} : { amend })}
        {...(providerSeed === undefined ? {} : { seed: providerSeed })}
        {...(mappedPosition === undefined ? {} : { position: mappedPosition })}
        {...(props.pickSymbol === undefined ? {} : { onPickSymbol: (current: string) => props.pickSymbol!(executor.pluginId, current, action.kind) })}
        submit={submitIntent}
        onInstrumentChange={handleInstrumentChange}
        {...(props.loadOrderPreview === undefined ? {} : { loadOrderPreview: props.loadOrderPreview })}
        {...(props.loadBook === undefined ? {} : { loadBook: props.loadBook })}
        {...(props.subscribeBook === undefined ? {} : { subscribeBook: props.subscribeBook })}
        {...(props.subscribeTicker === undefined ? {} : { subscribeTicker: props.subscribeTicker })}
        {...(props.subscribeMarkPrice === undefined ? {} : { subscribeMarkPrice: props.subscribeMarkPrice })}
        {...(props.subscribeFundingRate === undefined ? {} : { subscribeFundingRate: props.subscribeFundingRate })}
        {...(props.onOpenInstrument === undefined ? {} : { onOpenInstrument: props.onOpenInstrument })}
      />
    );
  }
  if (draft === undefined) {
    return (
      <OrderFormStatus
        t={t}
        state="loading"
        executor={executor}
        instruments={instruments}
        ticker={ticker}
        onTickerChange={applyTicker}
      />
    );
  }
  const position = props.positions.find((row) => row.executorId === executor.executorId && row.accountId === account.accountId
    && row.instrument.ticker === ticker);
  return (
    <OrderFormTicket
      t={t}
      form={form}
      draft={draft}
      preview={shownPreview}
      {...(submitIssue === undefined ? {} : { submitIssue })}
      executor={executor}
      account={account}
      action={action}
      instruments={instruments}
      book={[]}
      {...(amend === undefined ? {} : { amend })}
      onChange={handleDraftChange}
      submit={submitIntent}
      {...(position === undefined ? {} : {
        position: {
          instrument: position.instrument.ticker,
          qty: position.qty,
          ...(position.sellable === undefined ? {} : { sellable: position.sellable }),
        },
      })}
      {...(props.pickSymbol === undefined ? {} : { onPickSymbol: (current: string) => props.pickSymbol!(executor.pluginId, current, action.kind) })}
      {...(props.loadBook === undefined ? {} : { loadBook: props.loadBook })}
      {...(props.subscribeBook === undefined ? {} : { subscribeBook: props.subscribeBook })}
      {...(props.subscribeTicker === undefined ? {} : { subscribeTicker: props.subscribeTicker })}
      {...(props.onOpenInstrument === undefined ? {} : { onOpenInstrument: props.onOpenInstrument })}
    />
  );
}
