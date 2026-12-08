// free signals: https://194-242-56-10.sslip.io/m/gh
import { memo, type CSSProperties, type ReactElement } from 'react';
import { instrumentTickerOf, sameInstrument } from './instrument-text.ts';
import type { OrderCardUiProps } from './types.ts';
import { ensureOrderCardStyles } from './order-card-frame-styles.ts';
import { formatDateText } from './date-format.ts';
import { formatNumberText, tradeAmountText } from './number-format.ts';

export interface OrderCardVenue {
  readonly mark: string;
  readonly accent: string;
  readonly name: string;
}
export interface OrderCardFrameProps extends OrderCardUiProps {
  readonly provider: string;
  readonly venue: OrderCardVenue;
  /** 股票类订单以「股」计；缺省只写数量，不猜单位。 */
  readonly quantityUnit?: 'shares';
}

type StatusTone = 'working' | 'warn' | 'done' | 'dead' | 'bad' | 'flat';

interface OrderCardCopy {
  readonly fallback: string;
  readonly buy: string;
  readonly sell: string;
  readonly sideUnknown: string;
  readonly limit: string;
  readonly market: string;
  readonly qty: string;
  readonly shares: string;
  readonly price: string;
  readonly notional: string;
  readonly filled: string;
  readonly remaining: string;
  readonly cancel: string;
  readonly sync: string;
  readonly amend: string;
  readonly amended: string;
  readonly reduceOnly: string;
  readonly leverage: string;
  readonly venueOrderId: string;
  readonly types: Readonly<Record<string, string>>;
  readonly sources: Readonly<Record<string, string>>;
  readonly status: Readonly<Record<string, string>>;
  readonly mode: Readonly<Record<string, string>>;
}
const ZH: OrderCardCopy = {
  fallback: '委托', buy: '买入', sell: '卖出', sideUnknown: '方向未知', limit: '限价', market: '市价',
  qty: '数量', shares: '股', price: '价格', notional: '约合', filled: '成交', remaining: '剩余', cancel: '撤单', sync: '同步', amend: '改价', amended: '已改单', reduceOnly: '只减仓', leverage: '杠杆',
  venueOrderId: '交易所委托号',
  types: {
    limit: '限价', market: '市价', 'stop-limit': '止损限价', 'stop-market': '止损市价',
    'take-profit-limit': '止盈限价', 'take-profit-market': '止盈市价', 'trailing-stop': '追踪止损', notional: '金额市价', bracket: '括号单', oco: '二选一止盈止损', oto: '一触发一',
  },
  sources: { external: '外部单', reconciled: '对账补记' },
  status: {
    new: '新单', intent: '待提交', submitted: '已提交', ack: '已受理', partial: '部分成交',
    filled: '已成交', canceled: '已撤销', cancelled: '已撤销', rejected: '已拒绝', expired: '已过期', reconciled: '已对账', unknown: '待核对',
  },
  mode: { paper: '模拟', live: '实盘', testnet: '测试网', backtest: '回测' },
};
const EN: OrderCardCopy = {
  fallback: 'Order', buy: 'Buy', sell: 'Sell', sideUnknown: 'Side n/a', limit: 'Limit', market: 'Market',
  qty: 'Qty', shares: 'shares', price: 'Price', notional: 'Notional', filled: 'Filled', remaining: 'Left', cancel: 'Cancel', sync: 'Sync', amend: 'Amend', amended: 'Amended', reduceOnly: 'Reduce only', leverage: 'Leverage',
  venueOrderId: 'Venue order id',
  types: {
    limit: 'Limit', market: 'Market', 'stop-limit': 'Stop limit', 'stop-market': 'Stop market',
    'take-profit-limit': 'TP limit', 'take-profit-market': 'TP market', 'trailing-stop': 'Trailing stop', notional: 'Notional', bracket: 'Bracket', oco: 'OCO', oto: 'OTO',
  },
  sources: { external: 'External', reconciled: 'Reconciled' },
  status: {
    new: 'New', intent: 'Pending submit', submitted: 'Submitted', ack: 'Acknowledged', partial: 'Partially filled',
    filled: 'Filled', canceled: 'Canceled', cancelled: 'Canceled', rejected: 'Rejected', expired: 'Expired', reconciled: 'Reconciled', unknown: 'Checking',
  },
  mode: { paper: 'Paper', live: 'Live', testnet: 'Testnet', backtest: 'Backtest' },
};
function copyOf(locale: string | undefined): OrderCardCopy {
  return locale === 'en' ? EN : ZH;
}

function toneOf(status: string): StatusTone {
  if (status === 'filled') return 'done';
  if (status === 'rejected') return 'bad';
  if (status === 'canceled' || status === 'cancelled' || status === 'expired' || status === 'reconciled') return 'dead';
  if (status === 'intent' || status === 'partial') return 'warn';
  if (status === 'new' || status === 'submitted' || status === 'ack') return 'working';
  return 'flat';
}

function fillOf(order: OrderCardUiProps['order']): { filled: string; pct: number; remaining: number | undefined } | undefined {
  const raw = order.filledQty ?? (order.status === 'filled' ? order.qty : '');
  const filled = Number(raw);
  const total = Number(order.qty);
  if (!Number.isFinite(filled) || filled <= 0 || !Number.isFinite(total) || total <= 0) return undefined;
  const remaining = total - filled;
  return {
    filled: raw,
    pct: Math.max(0, Math.min(100, (filled / total) * 100)),
    remaining: remaining > 0 ? remaining : undefined,
  };
}

function timeText(time: number | undefined, locale: string): string | undefined {
  return formatDateText(time, locale, 'short');
}

function priceTextOf(order: OrderCardUiProps['order'], copy: OrderCardCopy, locale: string): string {
  if (order.orderType === 'market') return copy.market;
  return order.price === '' ? '—' : formatNumberText(order.price, locale);
}

function ModeTag({ order, copy }: { readonly order: OrderCardUiProps['order']; readonly copy: OrderCardCopy }): ReactElement {
  const label = copy.mode[order.mode] ?? order.mode;
  return <span className="dsh-invest-executor-order-mode" data-mode={order.mode}>{label}</span>;
}

/** 外部/对账单要在卡面上认出来：它们的来路与本次会话的委托不同。 */
function SourceTag({ order, copy }: { readonly order: OrderCardUiProps['order']; readonly copy: OrderCardCopy }): ReactElement | null {
  if (order.source === undefined || order.source === 'session') return null;
  const label = copy.sources[order.source];
  if (label === undefined) return null;
  return <span className="dsh-invest-executor-order-source" data-order-source={order.source}>{label}</span>;
}

function typeLabelOf(order: OrderCardUiProps['order'], copy: OrderCardCopy): string | undefined {
  if (order.orderType === undefined || order.orderType === '') return undefined;
  return copy.types[order.orderType] ?? order.orderType;
}

interface CompactCardInput {
  readonly account: OrderCardUiProps['account'];
  readonly copy: OrderCardCopy;
  readonly fill: ReturnType<typeof fillOf>;
  readonly locale: string;
  readonly notional: string | undefined;
  readonly order: OrderCardUiProps['order'];
  readonly provider: string;
  readonly side: 'buy' | 'sell' | 'unknown';
  readonly time: string | undefined;
  readonly venue: OrderCardVenue;
}

/**
 * 订单历史的两行卡：head 只放标的/方向/状态，body 放报价、成交、账户与单号。
 *
 * 拖尾小数（如价格 44483.225000000006）在**展示**层收掉；完整值仍在
 * `title` 里，展开历史行的详情面板可看。历史页只读，所以即使传了 onAction
 * 也不画撤单。
 *
 * 模式只在 `live` / `testnet` 时进 head：模拟盘是默认语境，不占一行宽度；
 * 实盘是需要一眼看到的例外。纸面模式仍在展开详情里。
 */
function compactCard(input: CompactCardInput): ReactElement {
  const { account, copy, fill, locale, notional, order, provider, side, time, venue } = input;
  const qty = formatNumberText(order.qty, locale);
  const price = priceTextOf(order, copy, locale);
  const accountLabel = account.label === '' ? account.accountId : account.label;
  // 时间放最前：右侧被裁掉时先保住「什么时候」，账户/模式仍可在展开详情里看全。
  const meta = [time, accountLabel]
    .filter((part): part is string => part !== undefined && part !== '')
    .join(' · ');
  return (
    <article
      className="dsh-invest-executor-order-card"
      data-compact="true"
      data-mode={order.mode}
      data-dock-order-row
      data-executor-ui={provider}
      data-executor-ui-slot="order"
      data-order-side={side}
      style={{ '--dsh-order-venue': venue.accent } as CSSProperties}
    >
      <header className="dsh-invest-executor-order-head dsh-invest-executor-order-compact-head">
        <span className="dsh-invest-executor-order-mark" aria-hidden="true">{venue.mark}</span>
        <b className="dsh-invest-executor-order-ticker" title={instrumentTickerOf(order.instrument) ?? copy.fallback}>{instrumentTickerOf(order.instrument) ?? copy.fallback}</b>
        <span className="dsh-invest-executor-order-side" data-side={side} style={{ color: side === 'buy' ? 'var(--dsh-invest-up, #f6465d)' : side === 'sell' ? 'var(--dsh-invest-down, #0ecb81)' : undefined }}>{side === 'buy' ? copy.buy : side === 'sell' ? copy.sell : copy.sideUnknown}</span>
        {order.mode === 'live' || order.mode === 'testnet' ? <ModeTag order={order} copy={copy} /> : null}
        <SourceTag order={order} copy={copy} />
        <span className="dsh-invest-executor-order-status" data-order-status={order.status} data-tone={toneOf(order.status)}>
          {copy.status[order.status] ?? order.status}
        </span>
      </header>
      <div className="dsh-invest-executor-order-compact-body">
        <span className="dsh-invest-executor-order-compact-left">
          <span className="dsh-invest-executor-order-compact-amount" title={`${qty} @ ${price}`}>{qty} @ {price}</span>
          {fill === undefined ? null : (
            <span className="dsh-invest-executor-order-compact-fill" title={copy.filled}>
              {formatNumberText(fill.filled, locale)} / {qty} · {Math.round(fill.pct)}%
            </span>
          )}
          {notional === undefined ? null : <span className="dsh-invest-executor-order-compact-notional">≈ {notional}</span>}
        </span>
        <span className="dsh-invest-executor-order-compact-right">
          <span className="dsh-invest-executor-order-compact-meta" title={meta}>{meta}</span>
          <span className="dsh-invest-executor-order-compact-id" title={order.clientOrderId}>{order.clientOrderId}</span>
        </span>
      </div>
    </article>
  );
}

/**
 * 订单卡的共享视觉骨架。
 *
 * 取舍：不画通用 SaaS 白卡。单行 ticker + 右对齐报价块 + 成交进度条，
 * 像一张券商的委托回单；状态是方形印章，不是彩色 pill；底部细线收住单号、
 * 场馆/时间与撤单。场馆 brand 只占 18px 的字母标记，不抢方向色。
 * 不再画左侧方向色条：方向文字已经说了同一件事，色条只是重复一遍。
 *
 * 方向色跟着宿主「红涨绿跌 / 绿涨红跌」走：买 = up、卖 = down，只出现在
 * 方向文字与成交进度条上；成交状态一律中性，只有未成交/拒单/异常才用彩色印章，
 * 避免和方向色抢同一套红绿。
 */
function OrderCardFrameComponent({ t, executor, account, order, onAction, availableActions, variant, provider, venue, quantityUnit }: OrderCardFrameProps): ReactElement {
  if (typeof document !== 'undefined') ensureOrderCardStyles(document);
  const locale = t?.locale === 'en' ? 'en-US' : 'zh-CN';
  const copy = copyOf(t?.locale);
  const side = order.side === 'buy' || order.side === 'sell' ? order.side : 'unknown';
  const notional = tradeAmountText(order, executor.marketType, account.currency, locale, 0);
  const fill = fillOf(order);
  const time = timeText(order.time, locale);
  const typeLabel = typeLabelOf(order, copy);
  const priceValue = priceTextOf(order, copy, locale);
  const priceDisplay = order.orderType === 'market' || order.price === '' ? priceValue : `@ ${priceValue}`;
  if (variant === 'history') {
    return compactCard({
      account, copy, fill, locale, notional, order, provider, side, time, venue,
    });
  }
  const qtyText = formatNumberText(order.qty, locale);
  const qtyLabel = quantityUnit === 'shares' ? `${copy.qty} (${copy.shares})` : copy.qty;
  const priceLabel = quantityUnit === 'shares' && account.currency !== null && account.currency !== ''
    ? `${copy.price} (${account.currency})`
    : copy.price;
  const filledText = fill === undefined ? undefined : `${formatNumberText(fill.filled, locale)} / ${qtyText}`;
  const amended = order.previousQty !== undefined || order.previousPrice !== undefined;
  const numericallyDifferent = (from: string | undefined, to: string): boolean => {
    if (from === undefined) return false;
    const fromNumber = Number(from.replaceAll(',', ''));
    const toNumber = Number(to.replaceAll(',', ''));
    return Number.isFinite(fromNumber) && Number.isFinite(toNumber) ? fromNumber !== toNumber : from !== to;
  };
  const priceChanged = numericallyDifferent(order.previousPrice, order.price);
  const qtyChanged = numericallyDifferent(order.previousQty, order.qty);
  return (
    <article
      className="dsh-invest-executor-order-card"
      data-mode={order.mode}
      data-dock-order-row
      data-executor-ui={provider}
      data-executor-ui-slot="order"
      data-order-side={side}
      style={{ '--dsh-order-venue': venue.accent } as CSSProperties}
    >
      <header className="dsh-invest-executor-order-head">
        <span className="dsh-invest-executor-order-mark" aria-hidden="true">{venue.mark}</span>
        <b className="dsh-invest-executor-order-ticker" title={instrumentTickerOf(order.instrument) ?? copy.fallback}>{instrumentTickerOf(order.instrument) ?? copy.fallback}</b>
        <ModeTag order={order} copy={copy} />
        <span className="dsh-invest-executor-order-status" data-order-status={order.status} data-tone={toneOf(order.status)}>
          {copy.status[order.status] ?? order.status}
        </span>
      </header>
      <div className="dsh-invest-executor-order-sub">
        <span className="dsh-invest-executor-order-side" data-side={side} style={{ color: side === 'buy' ? 'var(--dsh-invest-up, #f6465d)' : side === 'sell' ? 'var(--dsh-invest-down, #0ecb81)' : undefined }}>{side === 'buy' ? copy.buy : side === 'sell' ? copy.sell : copy.sideUnknown}</span>
        {typeLabel === undefined ? null : <span className="dsh-invest-executor-order-type">{typeLabel}</span>}
        {order.reduceOnly === true ? <span className="dsh-invest-executor-order-tag">{copy.reduceOnly}</span> : null}
        {order.leverage === undefined ? null : <span className="dsh-invest-executor-order-tag">{copy.leverage} {order.leverage}x</span>}
        <SourceTag order={order} copy={copy} />
      </div>
      <div className="dsh-invest-executor-order-quote">
        <div>
          <span className="dsh-invest-executor-order-label">{qtyLabel}</span>
          <b className="dsh-invest-executor-order-value" title={order.qty}>{qtyText}</b>
        </div>
        <div className="dsh-invest-executor-order-price">
          <span className="dsh-invest-executor-order-label">{priceLabel}</span>
          <b className="dsh-invest-executor-order-value" title={order.price === '' ? undefined : order.price}>{priceDisplay}</b>
        </div>
        {notional === undefined ? null : (
          <div className="dsh-invest-executor-order-notional">
            <span className="dsh-invest-executor-order-label">{copy.notional}</span>
            <b className="dsh-invest-executor-order-value">≈ {notional}</b>
          </div>
        )}
      </div>
      {amended ? (
        <div className="dsh-invest-executor-order-amend" data-order-amended>
          <span className="dsh-invest-executor-order-amend-tag">{copy.amended}</span>
          {priceChanged ? (
            <span data-order-previous-price>
              {copy.price} {formatNumberText(order.previousPrice!, locale)} → {formatNumberText(order.price, locale)}
            </span>
          ) : null}
          {qtyChanged ? (
            <span data-order-previous-qty>
              {copy.qty} {formatNumberText(order.previousQty!, locale)} → {qtyText}
            </span>
          ) : null}
        </div>
      ) : null}
      {fill === undefined || filledText === undefined ? null : (
        <div className="dsh-invest-executor-order-fill" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(fill.pct)} aria-label={copy.filled}>
          <span className="dsh-invest-executor-order-track"><i style={{ width: `${fill.pct}%` }} /></span>
          <span className="dsh-invest-executor-order-fill-text">{filledText} · {Math.round(fill.pct)}%</span>
          {fill.remaining === undefined ? null : (
            <span className="dsh-invest-executor-order-fill-rest" title={copy.remaining}>{copy.remaining} {formatNumberText(fill.remaining, locale)}</span>
          )}
        </div>
      )}
      <footer className="dsh-invest-executor-order-foot">
        <span className="dsh-invest-executor-order-id" title={order.clientOrderId}>{order.clientOrderId}</span>
        {order.venueOrderId === undefined || order.venueOrderId === '' ? null : (
          <span className="dsh-invest-executor-order-venue-id" title={copy.venueOrderId}>#{order.venueOrderId}</span>
        )}
        <span className="dsh-invest-executor-order-venue">{venue.name}{time === undefined ? '' : ` · ${time}`}</span>
        {onAction === undefined ? null : (
          <span className="dsh-invest-executor-order-actions">
            {availableActions?.includes('amend') === false ? null : <button className="dsh-invest-executor-order-amend" type="button" data-order-action="amend" onClick={() => { onAction({ kind: 'amend', order }); }}>{copy.amend}</button>}
            {availableActions?.includes('sync') === false ? null : <button className="dsh-invest-executor-order-sync" type="button" data-order-action="sync" onClick={() => { onAction({ kind: 'sync', order }); }}>{copy.sync}</button>}
            {availableActions?.includes('cancel') === false ? null : <button className="dsh-invest-executor-order-cancel" type="button" data-order-action="cancel" onClick={() => { onAction({ kind: 'cancel', order }); }}>{copy.cancel}</button>}
          </span>
        )}
      </footer>
    </article>
  );
}

function sameOrder(left: OrderCardUiProps['order'], right: OrderCardUiProps['order']): boolean {
  return left.clientOrderId === right.clientOrderId
    && left.executorId === right.executorId
    && left.accountId === right.accountId
    && left.mode === right.mode
    && left.status === right.status
    && left.qty === right.qty
    && left.price === right.price
    && left.filledQty === right.filledQty
    && left.venueOrderId === right.venueOrderId
    && sameInstrument(left.instrument, right.instrument)
    && left.side === right.side
    && left.orderType === right.orderType
    && left.reduceOnly === right.reduceOnly
    && left.leverage === right.leverage
    && left.time === right.time
    && left.source === right.source
    && left.previousQty === right.previousQty
    && left.previousPrice === right.previousPrice;
}

/**
 * 父级（筛选菜单开合、复制态、SSE 快照重建）经常带着同一份订单重渲染。
 * 用字段比较而不是对象引用：投影每次快照都会新建 order，引用比较会全部失效；
 * 只比较真正参与渲染的字段，未变化的卡直接跳过。
 */
function sameFrame(prev: OrderCardFrameProps, next: OrderCardFrameProps): boolean {
  return (prev.t?.locale === 'en') === (next.t?.locale === 'en')
    && prev.account.accountId === next.account.accountId
    && prev.account.label === next.account.label
    && prev.executor.marketType === next.executor.marketType
    && prev.account.currency === next.account.currency
    && sameOrder(prev.order, next.order)
    && prev.onAction === next.onAction
    && prev.availableActions === next.availableActions
    && (prev.variant ?? 'dock') === (next.variant ?? 'dock')
    && prev.provider === next.provider
    && prev.quantityUnit === next.quantityUnit
    && prev.venue.mark === next.venue.mark
    && prev.venue.accent === next.venue.accent
    && prev.venue.name === next.venue.name;
}

export const OrderCardFrame = memo(OrderCardFrameComponent, sameFrame);
