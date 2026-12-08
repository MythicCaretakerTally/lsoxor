/**
 * 东方财富 A 股 / ETF 的 executor UI。
 *
 * venue 是 `eastmoney.sh.etf` / `eastmoney.sz.stock` 这种前缀，kind 是 etf/stock；
 * 两者都不在通用 Ticket 的品种表里，所以表单由 provider 自己拥有。
 *
 * @module dsh-invest-provider-eastmoney/client/executor-ui
 */

import type { CSSProperties, ReactElement } from 'react';
import { OrderCardFrame, PositionCardFrame, registerExecutorUi, type OrderCardUiProps, type PositionCardUiProps, type TicketUiProps } from 'dsh-invest-executor-ui';
import { ProviderOrderFormTicket } from 'dsh-invest-executor-ticket';

const row: CSSProperties = { display: 'flex', alignItems: 'baseline', gap: 6, flexWrap: 'wrap', minWidth: 0 };
const strong: CSSProperties = { color: 'var(--dsw-alias-label-primary, #101827)', fontSize: 12, fontWeight: 600 };
const sub: CSSProperties = { color: 'var(--dsw-alias-label-tertiary, #8794a6)', fontSize: 9, fontFamily: 'ui-monospace, monospace' };

function marketOf(pluginId: string): string {
  if (pluginId.includes('.sh.')) return '沪市';
  if (pluginId.includes('.sz.')) return '深市';
  return 'A 股';
}

function EastmoneyHeader({ props }: { props: TicketUiProps }): ReactElement {
  return (
    <div style={row}>
      <span style={{ width: 18, height: 18, display: 'grid', placeItems: 'center', borderRadius: 5, background: 'color-mix(in srgb, #d95c5c 14%, transparent)', color: '#b03d3d', fontSize: 9, fontWeight: 700 }} aria-hidden="true">东</span>
      <strong style={strong}>{props.account.label}</strong>
      <span style={sub}>{marketOf(props.executor.pluginId)} · {props.executor.kind === 'etf' ? 'ETF' : '股票'} · T+1</span>
      <span style={{ ...sub, marginLeft: 'auto' }}>{props.account.equity === null ? '尚未读到权益' : `${props.account.equity} ${props.account.currency ?? 'CNY'}`}</span>
    </div>
  );
}

function EastmoneyTicket(props: TicketUiProps): ReactElement {
  return (
    <div data-executor-ui="eastmoney" data-executor-ui-slot="ticket" style={{ display: 'grid', gap: 6 }}>
      <EastmoneyHeader props={props} />
      <ProviderOrderFormTicket {...props} />
    </div>
  );
}

function EastmoneyPositionCard(props: PositionCardUiProps): ReactElement {
  return <PositionCardFrame {...props} provider="eastmoney" quantityUnit="shares" canProtect={false} venue={{ mark: '东', accent: '#d95c5c', name: '东方财富' }} />;
}

function EastmoneyOrderCard(props: OrderCardUiProps): ReactElement {
  return <OrderCardFrame {...props} provider="eastmoney" quantityUnit="shares" venue={{ mark: '东', accent: '#d95c5c', name: '东方财富' }} />;
}

let activeRegistration: (() => void) | undefined;

/** 注册 `eastmoney.*` 的 ETF / 股票 executor UI。 */
export function registerEastmoneyExecutorUi(ctx: { effect?: (fn: () => () => void, label?: string) => void }): void {
  const register = (): (() => void) => {
    if (activeRegistration !== undefined) return activeRegistration;
    const dispose = registerExecutorUi({
      pluginId: 'eastmoney.*',
      Ticket: EastmoneyTicket,
      PositionCard: EastmoneyPositionCard,
      OrderCard: EastmoneyOrderCard,
    });
    activeRegistration = () => { activeRegistration = undefined; dispose(); };
    return activeRegistration;
  };
  if (typeof ctx.effect === 'function') { ctx.effect(register, 'eastmoney:executor-ui'); return; }
  register();
}
