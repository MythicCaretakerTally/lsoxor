// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import type { AccountView, FillView } from 'dsh-invest-executor-api';
import type { Translate } from 'dsh-invest-executor-ticket';
import { memo, type CSSProperties, type ReactElement } from 'react';
import { formatDateText } from './date-format.ts';
import { instrumentTickerOf, sameInstrument } from './instrument-text.ts';
import { ensureFillCardStyles } from './fill-card-frame-styles.ts';
import { formatNumberText, tradeAmountText } from './number-format.ts';

export interface FillCardVenue {
  readonly mark: string;
  readonly accent: string;
  readonly name: string;
}

export interface FillCardFrameProps {
  readonly t?: Translate;
  readonly account: AccountView;
  readonly fill: FillView;
  readonly marketType?: string | undefined;
  readonly provider: string;
  readonly venue: FillCardVenue;
}

interface FillCardCopy {
  readonly fallback: string;
  readonly stamp: string;
  readonly buy: string;
  readonly sell: string;
  readonly sideUnknown: string;
  readonly notional: string;
  readonly fee: string;
  readonly sources: Readonly<Record<string, string>>;
  readonly mode: Readonly<Record<string, string>>;
}
const ZH: FillCardCopy = {
  fallback: '成交', stamp: '成交', buy: '买入', sell: '卖出', sideUnknown: '方向未知',
  notional: '约合', fee: '手续费',
  sources: { external: '外部成交', reconciled: '对账补记' },
  mode: { paper: '模拟', live: '实盘', testnet: '测试网', backtest: '回测' },
};
const EN: FillCardCopy = {
  fallback: 'Fill', stamp: 'Filled', buy: 'Buy', sell: 'Sell', sideUnknown: 'Side n/a',
  notional: 'Notional', fee: 'Fee',
  sources: { external: 'External fill', reconciled: 'Reconciled' },
  mode: { paper: 'Paper', live: 'Live', testnet: 'Testnet', backtest: 'Backtest' },
};
function copyOf(locale: string | undefined): FillCardCopy {
  return locale === 'en' ? EN : ZH;
}

function feeOf(fill: FillCardFrameProps['fill'], account: FillCardFrameProps['account'], locale: string): string | undefined {
  if (fill.fee === undefined || fill.fee === '') return undefined;
  const value = formatNumberText(fill.fee, locale);
  return account.currency === null || account.currency === '' ? value : `${value} ${account.currency}`;
}

function ModeTag({ fill, copy }: { readonly fill: FillCardFrameProps['fill']; readonly copy: FillCardCopy }): ReactElement {
  const label = copy.mode[fill.mode] ?? fill.mode;
  return <span className="dsh-invest-executor-fill-mode" data-mode={fill.mode}>{label}</span>;
}

/** 来源不是本会话时才占用卡面：外部成交与对账补记会让用户误判这笔回报的来路。 */
function SourceTag({ fill, copy }: { readonly fill: FillCardFrameProps['fill']; readonly copy: FillCardCopy }): ReactElement | null {
  if (fill.source === 'session') return null;
  const label = copy.sources[fill.source];
  if (label === undefined) return null;
  return <span className="dsh-invest-executor-fill-source" data-fill-source={fill.source}>{label}</span>;
}

/**
 * 成交历史的共享回单卡。
 *
 * 订单历史在 provider 注册了 `OrderCard` 时画委托回单，否则回退通用紧凑行；
 * 成交没有可提交的后续动作，字段又与场馆无关，所以不需要第四张 provider
 * 注册表：session-ui 直接渲染这张骨架，只把场馆的字母标记与品牌色传进来。
 *
 * 版式与订单历史的紧凑卡同密度：头行是身份/方向/来源/完成印章，身体行是
 * 成交价量与手续费、账户时间与成交号。成交没有「进度」也没有「剩余」，
 * 所以不画订单卡那条成交进度条。
 */
function FillCardFrameComponent({ t, marketType, account, fill, provider, venue }: FillCardFrameProps): ReactElement {
  if (typeof document !== 'undefined') ensureFillCardStyles(document);
  const locale = t?.locale === 'en' ? 'en-US' : 'zh-CN';
  const copy = copyOf(t?.locale);
  const side = fill.side === 'buy' || fill.side === 'sell' ? fill.side : 'unknown';
  const sideText = side === 'buy' ? copy.buy : side === 'sell' ? copy.sell : copy.sideUnknown;
  const qtyText = formatNumberText(fill.qty, locale);
  const priceText = formatNumberText(fill.price, locale);
  const qty = qtyText === '' ? '—' : qtyText;
  const price = priceText === '' ? '—' : priceText;
  const amount = `${qty} @ ${price}`;
  const notional = tradeAmountText(fill, marketType, account.currency, locale);
  const fee = feeOf(fill, account, locale);
  const time = formatDateText(fill.time, locale, 'short');
  const accountLabel = account.label === '' ? account.accountId : account.label;
  // 时间放最前：右侧先被裁掉时，先保住「什么时候成交」。
  const meta = [time, accountLabel].filter((part): part is string => part !== undefined && part !== '').join(' · ');
  return (
    <article
      className="dsh-invest-executor-fill-card"
      data-compact="true"
      data-mode={fill.mode}
      data-executor-ui={provider}
      data-executor-ui-slot="fill"
      data-fill-source={fill.source}
      data-order-side={side}
      style={{ '--dsh-fill-venue': venue.accent } as CSSProperties}
    >
      <header className="dsh-invest-executor-fill-head">
        <span className="dsh-invest-executor-fill-mark" title={venue.name} aria-hidden="true">{venue.mark}</span>
        <b className="dsh-invest-executor-fill-ticker" title={instrumentTickerOf(fill.instrument) ?? copy.fallback}>{instrumentTickerOf(fill.instrument) ?? copy.fallback}</b>
        <span className="dsh-invest-executor-fill-side" data-side={side} style={{ color: side === 'buy' ? 'var(--dsh-invest-up, #f6465d)' : side === 'sell' ? 'var(--dsh-invest-down, #0ecb81)' : undefined }}>{sideText}</span>
        {fill.mode === 'live' || fill.mode === 'testnet' ? <ModeTag fill={fill} copy={copy} /> : null}
        <SourceTag fill={fill} copy={copy} />
        <span className="dsh-invest-executor-fill-stamp">{copy.stamp}</span>
      </header>
      <div className="dsh-invest-executor-fill-body">
        <span className="dsh-invest-executor-fill-left">
          <span className="dsh-invest-executor-fill-amount" title={amount}>{amount}</span>
          {notional === undefined ? null : (
            <span className="dsh-invest-executor-fill-notional" title={copy.notional}>≈ {notional}</span>
          )}
          {fee === undefined ? null : (
            <>
              {notional === undefined ? null : <span className="dsh-invest-executor-fill-sep" aria-hidden="true" />}
              <span className="dsh-invest-executor-fill-fee" title={copy.fee}>{copy.fee} {fee}</span>
            </>
          )}
        </span>
        <span className="dsh-invest-executor-fill-right">
          <span className="dsh-invest-executor-fill-meta" title={meta}>{meta}</span>
          <span className="dsh-invest-executor-fill-id" title={fill.fillId}>{fill.fillId}</span>
        </span>
      </div>
    </article>
  );
}

function sameFill(left: FillCardFrameProps['fill'], right: FillCardFrameProps['fill']): boolean {
  return left.fillId === right.fillId
    && left.orderId === right.orderId
    && left.executorId === right.executorId
    && left.accountId === right.accountId
    && left.mode === right.mode
    && left.qty === right.qty
    && left.price === right.price
    && left.fee === right.fee
    && sameInstrument(left.instrument, right.instrument)
    && left.side === right.side
    && left.source === right.source
    && left.time === right.time;
}

function sameFrame(prev: FillCardFrameProps, next: FillCardFrameProps): boolean {
  return (prev.t?.locale === 'en') === (next.t?.locale === 'en')
    && prev.account.accountId === next.account.accountId
    && prev.account.label === next.account.label
    && prev.marketType === next.marketType
    && prev.account.currency === next.account.currency
    && sameFill(prev.fill, next.fill)
    && prev.provider === next.provider
    && prev.venue.mark === next.venue.mark
    && prev.venue.accent === next.venue.accent
    && prev.venue.name === next.venue.name;
}

export const FillCardFrame = memo(FillCardFrameComponent, sameFrame);
