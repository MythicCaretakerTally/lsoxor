/**
 * CCXT 的通用 executor UI。
 *
 * CCXT 的 venue id 是 `ccxt.<exchange>`，执行器还会按市场分成 spot/perp/
 * prediction/fx 等 kind；逐个交易所注册不现实，所以用契约的 provider 前缀
 * `ccxt.*` 一次覆盖 curated 与运行时发现的长尾。
 *
 * @module dsh-invest-provider-ccxt/client/executor-ui
 */

import type { CSSProperties, ReactElement } from 'react';
import { OrderCardFrame, PositionCardFrame, registerExecutorUi, type OrderCardUiProps, type PositionCardUiProps, type TicketUiProps } from 'dsh-invest-executor-ui';
import { ProviderOrderFormTicket } from 'dsh-invest-executor-ticket';
import { exchangeIdOfVenue } from '../shared/descriptor.ts';

const row: CSSProperties = { display: 'flex', alignItems: 'baseline', gap: 6, flexWrap: 'wrap', minWidth: 0 };
const strong: CSSProperties = { color: 'var(--dsw-alias-label-primary, #101827)', fontSize: 12, fontWeight: 600 };
const sub: CSSProperties = { color: 'var(--dsw-alias-label-tertiary, #8794a6)', fontSize: 9, fontFamily: 'ui-monospace, monospace' };

function exchangeOf(pluginId: string): string {
  return exchangeIdOfVenue(pluginId) ?? pluginId;
}

/** 市场键 → 账户条上的名字（`linear-usdt` → `USDT 永续`）。 */
function marketLabelOf(market: string | undefined): string {
  if (market === undefined) return '';
  if (market === 'spot') return '现货';
  if (market === 'prediction') return '预测';
  if (market === 'fx') return '外汇';
  const perp = /^(?:linear|inverse)-([a-z0-9]+)$/i.exec(market);
  return perp === null ? market : `${(perp[1] ?? '').toUpperCase()} 永续`;
}

function CcxtHeader({ props, market }: { props: TicketUiProps; market: string | undefined }): ReactElement {
  const exchange = exchangeOf(props.executor.pluginId);
  return (
    <div style={row}>
      <span style={{ width: 18, height: 18, display: 'grid', placeItems: 'center', borderRadius: 5, background: 'color-mix(in srgb, #5b9dff 15%, transparent)', color: '#2f6fce', fontSize: 9, fontWeight: 700 }} aria-hidden="true">C</span>
      <strong style={strong}>{exchange}</strong>
      <span style={sub}>{[marketLabelOf(market), props.executor.mode === 'live' ? '实盘' : '模拟'].filter((part) => part !== '').join(' · ')}</span>
      <span style={{ ...sub, marginLeft: 'auto' }}>{props.account.equity === null ? '尚未读到权益' : `${props.account.equity} ${props.account.currency ?? ''}`}</span>
    </div>
  );
}

function CcxtTicket(props: TicketUiProps): ReactElement {
  const market = props.executor.marketType;
  return (
    <div data-executor-ui="ccxt" data-executor-ui-slot="ticket" style={{ display: 'grid', gap: 6 }}>
      <CcxtHeader props={props} market={market} />
      <ProviderOrderFormTicket {...props} />
    </div>
  );
}

function CcxtPositionCard(props: PositionCardUiProps): ReactElement {
  return <PositionCardFrame {...props} provider="ccxt" venue={{ mark: 'C', accent: '#5b9dff', name: exchangeOf(props.executor.pluginId) }} />;
}

function CcxtOrderCard(props: OrderCardUiProps): ReactElement {
  return <OrderCardFrame {...props} provider="ccxt" venue={{ mark: 'C', accent: '#5b9dff', name: exchangeOf(props.executor.pluginId) }} />;
}

let activeRegistration: (() => void) | undefined;

/** 注册 `ccxt.*` 的全部 venue；kind 由组件按 executor.kind 分派。 */
export function registerCcxtExecutorUi(ctx: { effect?: (fn: () => () => void, label?: string) => void }): void {
  const register = (): (() => void) => {
    if (activeRegistration !== undefined) return activeRegistration;
    const dispose = registerExecutorUi({
      pluginId: 'ccxt.*',
      Ticket: CcxtTicket,
      PositionCard: CcxtPositionCard,
      OrderCard: CcxtOrderCard,
    });
    activeRegistration = () => { activeRegistration = undefined; dispose(); };
    return activeRegistration;
  };
  if (typeof ctx.effect === 'function') { ctx.effect(register, 'ccxt:executor-ui'); return; }
  register();
}
