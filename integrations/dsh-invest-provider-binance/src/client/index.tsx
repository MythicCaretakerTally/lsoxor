// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Binance 的 executor UI 实现（其他 provider 按此模板）。
 *
 * 这里只做两件事：
 * 1. 把 Binance 的 ticket / 持仓卡 / 挂单卡注册进 `dsh-invest-executor-ui`；
 * 2. 组件只产出 action intent，不下单、不撤单、不碰凭据。
 *
 * 现货与币本位反向合约仍走通用 ticket；USDT 本位永续换成币安下单页形状的
 * 专属表单（开仓/平仓、杠杆、可用保证金、最优价、开多/开空）。
 *
 * @module dsh-invest-provider-binance/client
 */

import type { CSSProperties, ReactElement } from 'react';
import { ProviderOrderFormTicket } from 'dsh-invest-executor-ticket';
import { BinancePerpTicket } from './perp-ticket.tsx';
import { installPremiumData, premiumDataOf } from './premium-data.ts';
import {
  OrderCardFrame,
  PositionCardFrame,
  registerExecutorUi,
  type OrderCardUiProps,
  type PositionCardUiProps,
  type TicketUiProps,
} from 'dsh-invest-executor-ui';

/** 插件名（宿主 loader 诊断用，必须与包名一致）。 */
export const name = 'dsh-invest-provider-binance';

const row: CSSProperties = { display: 'flex', alignItems: 'baseline', gap: 6, flexWrap: 'wrap', minWidth: 0 };
const strong: CSSProperties = { color: 'var(--dsw-alias-label-primary, #101827)', fontSize: 12, fontWeight: 600 };
const sub: CSSProperties = { color: 'var(--dsw-alias-label-tertiary, #8794a6)', fontSize: 9, fontFamily: 'ui-monospace, monospace' };

/*
 * provider 自己的文案：不依赖核心字典（provider 不该知道核心的 key），只按
 * 调用方给的 `t.locale` 选一份。没有语言面时退回中文——与本文件的历史文案一致。
 */
interface BinanceCopy {
  readonly perp: string;
  readonly spot: string;
  readonly unreadEquity: string;
  readonly liquidation: string;
}

const ZH_COPY: BinanceCopy = {
  perp: 'U 本位 · 永续', spot: '现货', unreadEquity: '尚未读到权益', liquidation: '强平',
};

const EN_COPY: BinanceCopy = {
  perp: 'USDⓈ-M · Perp', spot: 'Spot', unreadEquity: 'Equity not loaded', liquidation: 'Liquidation',
};

function copyOf(locale: string | undefined): BinanceCopy {
  return locale === 'en' ? EN_COPY : ZH_COPY;
}

function BinanceHeader({ label, kind, equity, currency, copy }: { label: string; kind: string; equity: string | null; currency: string | null; copy: BinanceCopy }): ReactElement {
  return (
    <div style={row} data-binance-account>
      <span style={{ width: 18, height: 18, display: 'grid', placeItems: 'center', borderRadius: 5, background: 'color-mix(in srgb, #f0b90b 14%, transparent)', color: '#b17d00', fontSize: 9, fontWeight: 700 }} aria-hidden="true">B</span>
      <strong style={strong}>{label}</strong>
      <span style={sub}>{kind === 'perp' ? copy.perp : copy.spot}</span>
      <span style={{ ...sub, marginLeft: 'auto' }}>{equity === null ? copy.unreadEquity : `${equity} ${currency ?? ''}`}</span>
    </div>
  );
}

function BinanceGenericTicket(props: TicketUiProps): ReactElement {
  return (
    <div data-executor-ui="binance" data-executor-ui-slot="ticket" style={{ display: 'grid', gap: 6, minWidth: 0 }}>
      <BinanceHeader label={props.account.label} kind={props.executor.kind} equity={props.account.equity} currency={props.account.currency} copy={copyOf(props.t?.locale)} />
      <ProviderOrderFormTicket {...props} />
    </div>
  );
}

/**
 * 按市场分派：USDT 本位永续走专属表单；现货与币本位反向永续沿用通用 Ticket。
 *
 * 条件渲染只发生在这一层：两个子组件各自持自己的 hooks，不会出现
 * 「marketType 变了，hook 数量跟着变」。
 */
function BinanceTicket(props: TicketUiProps): ReactElement {
  const inverse = (props.executor.marketType ?? '').startsWith('inverse');
  return props.executor.kind === 'perp' && !inverse
    ? <BinancePerpTicket {...props} />
    : <BinanceGenericTicket {...props} />;
}

function BinancePositionCard(props: PositionCardUiProps): ReactElement {
  return <PositionCardFrame {...props} provider="binance" venue={{ mark: 'B', accent: '#f0b90b', name: 'Binance' }} />;
}

function BinanceOrderCard(props: OrderCardUiProps): ReactElement {
  const copy = copyOf(props.t?.locale);
  return (
    <>
      {props.order.kind === 'liquidation' ? (
        <div
          data-order-liquidation
          style={{
            display: 'inline-flex', alignItems: 'center', padding: '1px 7px', borderRadius: 999,
            background: 'color-mix(in srgb, #f0b90b 18%, transparent)', color: '#8a5b00',
            fontSize: 10, fontWeight: 700, marginBottom: 4,
          }}
        >
          {copy.liquidation}
        </div>
      ) : null}
      <OrderCardFrame {...props} provider="binance" venue={{ mark: 'B', accent: '#f0b90b', name: 'Binance' }} />
    </>
  );
}

/** 浏览器半入口：注册 Binance 的三种 executor UI。 */
let activeRegistration: (() => void) | undefined;

export function apply(ctx: {
  effect?: (fn: () => () => void, label?: string) => void;
  inject?: (deps: readonly string[], fn: (injected: { get(name: string): unknown }) => (() => void) | void) => (() => void) | void;
  invest?: unknown;
}): void {
  /*
   * `ctx.invest` 不是静态注入的服务：直接读属性会在 Cordis 上报
   * “cannot get property without inject” 并让整个 client apply 失败（表现是票退回
   * 通用 Ticket）。和 eastmoney 一样走动态 inject。
   */
  const install = (value: unknown): void => { installPremiumData(premiumDataOf(value)); };
  if (typeof ctx.inject === 'function') {
    ctx.inject(['invest'], (injected) => {
      install(injected.get('invest'));
      return () => { installPremiumData(undefined); };
    });
  } else {
    install(ctx.invest);
  }
  const register = (): (() => void) => {
    if (activeRegistration !== undefined) return activeRegistration;
    const dispose = [
      registerExecutorUi({ pluginId: 'binance', kind: 'perp', Ticket: BinanceTicket, PositionCard: BinancePositionCard, OrderCard: BinanceOrderCard }),
      registerExecutorUi({ pluginId: 'binance', kind: 'spot', Ticket: BinanceTicket, PositionCard: BinancePositionCard, OrderCard: BinanceOrderCard }),
    ];
    activeRegistration = () => {
      activeRegistration = undefined;
      for (const entry of dispose) entry();
    };
    return activeRegistration;
  };
  if (typeof ctx.effect === 'function') {
    ctx.effect(register, 'binance:executor-ui');
    return;
  }
  register();
}
