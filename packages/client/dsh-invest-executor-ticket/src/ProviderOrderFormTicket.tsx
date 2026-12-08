import type { AccountView, ActionView, ExecutorView, OrderForm, OrderFormPreview, OrderFormPreviewRequest } from 'dsh-invest-executor-api';
import { useEffect, useState, type ReactElement } from 'react';
import type { Translate } from './i18n.ts';
import type { OrderBookLevel } from './OrderBook.tsx';
import type { TicketTicker } from './MarketRail.tsx';
import { OrderFormTicket, type OrderFormAmend } from './OrderFormTicket.tsx';
import {
  createOrderFormDraft, orderFormEntries, orderFormEntryOf, orderFormReferencePriceOf, type OrderFormDraft,
} from './order-form.ts';
import { useOrderFormPreview } from './useOrderFormPreview.ts';

/** 与 TicketUiProps.seed 同形；provider 组件透传可选种子。 */
export interface ProviderOrderFormTicketSeed {
  readonly instrument: string;
  readonly side: 'buy' | 'sell';
  readonly type: 'limit' | 'market';
  readonly qty: string;
  readonly price?: string;
  readonly reduceOnly?: boolean;
  readonly tpSlOpen?: boolean;
  readonly nonce: number;
}

export interface ProviderOrderFormTicketProps {
  readonly t?: Translate;
  readonly form: OrderForm;
  readonly executor: ExecutorView;
  readonly account: AccountView;
  readonly action: ActionView;
  readonly instruments: readonly { readonly symbol: string; readonly label?: string }[];
  readonly seed?: ProviderOrderFormTicketSeed;
  readonly position?: { readonly instrument: string; readonly qty: string; readonly sellable?: string };
  readonly book?: readonly OrderBookLevel[];
  readonly loadBook?: (venue: string, instrument: string, market: string) => Promise<readonly OrderBookLevel[]>;
  readonly subscribeBook?: (venue: string, instrument: string, market: string, onLevels: (levels: readonly OrderBookLevel[]) => void) => () => void;
  readonly subscribeTicker?: (venue: string, instrument: string, market: string, onTick: (tick: TicketTicker) => void) => () => void;
  readonly disabled?: boolean;
  readonly onPickSymbol?: (current: string) => Promise<string | undefined>;
  readonly onInstrumentChange?: (instrument: string) => void;
  readonly onOpenInstrument?: (instrument: string) => void;
  readonly loadOrderPreview?: (request: OrderFormPreviewRequest) => Promise<OrderFormPreview | null>;
  readonly amend?: OrderFormAmend;
  submit(intent: { readonly actionName: string; readonly args: Readonly<Record<string, unknown>> }): void;
}

function numeric(value: string): number | undefined {
  if (value.trim() === '') return undefined;
  const parsed = Number(value.replaceAll(',', ''));
  return Number.isFinite(parsed) ? parsed : undefined;
}

function bestMid(levels: readonly OrderBookLevel[]): number | undefined {
  let bid: number | undefined;
  let ask: number | undefined;
  for (const level of levels) {
    const price = numeric(level.price);
    if (price === undefined) continue;
    if (level.side === 'bid') bid = bid === undefined ? price : Math.max(bid, price);
    else ask = ask === undefined ? price : Math.min(ask, price);
  }
  return bid !== undefined && ask !== undefined ? (bid + ask) / 2 : bid ?? ask;
}

function useBookFeed(props: ProviderOrderFormTicketProps, instrument: string): readonly OrderBookLevel[] {
  const venue = props.action.pluginId;
  const market = props.executor.marketType;
  const [levels, setLevels] = useState<readonly OrderBookLevel[]>(() => props.book ?? []);
  const loadRef = { current: props.loadBook };
  const subscribeRef = { current: props.subscribeBook };
  loadRef.current = props.loadBook;
  subscribeRef.current = props.subscribeBook;
  useEffect(() => {
    setLevels(props.book ?? []);
    if (instrument === '' || market === undefined || market === '') return undefined;
    let alive = true;
    void loadRef.current?.(venue, instrument, market)
      .then((next) => { if (alive) setLevels(next); })
      .catch(() => undefined);
    const off = subscribeRef.current?.(venue, instrument, market, (next) => {
      if (alive) setLevels(next);
    });
    return () => {
      alive = false;
      off?.();
    };
  }, [venue, instrument, market]);
  return levels;
}

function useTickerFeed(props: ProviderOrderFormTicketProps, instrument: string): TicketTicker | undefined {
  const venue = props.action.pluginId;
  const market = props.executor.marketType;
  const [ticker, setTicker] = useState<TicketTicker | undefined>(undefined);
  const subscribeRef = { current: props.subscribeTicker };
  subscribeRef.current = props.subscribeTicker;
  useEffect(() => {
    setTicker(undefined);
    if (instrument === '' || market === undefined || market === '' || subscribeRef.current === undefined) return undefined;
    let alive = true;
    const off = subscribeRef.current(venue, instrument, market, (next) => {
      if (alive) setTicker(next);
    });
    return () => {
      alive = false;
      off?.();
    };
  }, [venue, instrument, market]);
  return ticker;
}

/**
 * provider 自定义票据的公共壳：草稿仍然由组件自己持有，但字段、校验、提交映射与
 * 默认票据完全共用同一份 `OrderForm`。
 */
export function ProviderOrderFormTicket(props: ProviderOrderFormTicketProps): ReactElement {
  const { form } = props;
  const firstSymbol = props.instruments[0]?.symbol ?? '';
  const [draft, setDraft] = useState<OrderFormDraft>(() => {
    const base = createOrderFormDraft(form);
    const seed = props.seed;
    if (seed === undefined) return { ...base, instrument: firstSymbol };
    const available = orderFormEntries(form).map((entry) => entry.type);
    const type = available.includes(seed.type) ? seed.type : base.type;
    const entry = orderFormEntryOf(form, type);
    const tifs = entry?.timeInForces ?? ['GTC'];
    return {
      ...base,
      instrument: seed.instrument === '' ? firstSymbol : seed.instrument,
      side: seed.side,
      type,
      qty: seed.qty,
      price: seed.price ?? base.price,
      reduceOnly: seed.reduceOnly === true,
      timeInForce: tifs.includes('GTC') ? 'GTC' : tifs[0]!,
    };
  });
  useEffect(() => {
    props.onInstrumentChange?.(draft.instrument);
  }, [draft.instrument]);
  useEffect(() => {
    setDraft((current) => {
      if (orderFormEntryOf(form, current.type) !== undefined) return current;
      const base = createOrderFormDraft(form);
      return { ...current, type: base.type, timeInForce: base.timeInForce };
    });
  }, [form]);

  const levels = useBookFeed(props, draft.instrument);
  const ticker = useTickerFeed(props, draft.instrument);
  const entry = orderFormEntryOf(form, draft.type);
  const bid = ticker?.bid !== undefined && Number.isFinite(ticker.bid) ? ticker.bid : undefined;
  const ask = ticker?.ask !== undefined && Number.isFinite(ticker.ask) ? ticker.ask : undefined;
  const tickerMid = bid !== undefined && ask !== undefined ? (bid + ask) / 2 : bid ?? ask;
  const bookMid = bestMid(levels) ?? tickerMid;
  const last = ticker?.last !== undefined && Number.isFinite(ticker.last) ? ticker.last : tickerMid ?? bookMid;
  const referencePrice = orderFormReferencePriceOf(entry, {
    ...(last === undefined ? {} : { last }),
    ...(bookMid === undefined ? {} : { bookMid }),
  });
  const preview = useOrderFormPreview({
    form,
    draft,
    accountId: props.account.accountId,
    ...(referencePrice === undefined ? {} : { referencePrice }),
    ...(props.loadOrderPreview === undefined ? {} : { load: props.loadOrderPreview }),
  });
  return (
    <OrderFormTicket
      t={props.t}
      form={form}
      draft={draft}
      preview={preview}
      executor={props.executor}
      account={props.account}
      action={props.action}
      instruments={props.instruments}
      book={props.book}
      disabled={props.disabled === true}
      onChange={(next) => { setDraft(next); }}
      submit={props.submit}
      {...(props.position === undefined ? {} : { position: props.position })}
      {...(props.loadBook === undefined ? {} : { loadBook: props.loadBook })}
      {...(props.subscribeBook === undefined ? {} : { subscribeBook: props.subscribeBook })}
      {...(props.subscribeTicker === undefined ? {} : { subscribeTicker: props.subscribeTicker })}
      {...(props.onPickSymbol === undefined ? {} : { onPickSymbol: props.onPickSymbol })}
      {...(props.onOpenInstrument === undefined ? {} : { onOpenInstrument: props.onOpenInstrument })}
      {...(props.amend === undefined ? {} : { amend: props.amend })}
    />
  );
}
