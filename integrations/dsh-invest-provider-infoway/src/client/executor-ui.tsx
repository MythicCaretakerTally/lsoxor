// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Infoway 多市场 executor UI：一个前缀覆盖九个 venue。
 *
 * 市场跨美股/港股/A 股/日股/印股/韩股/台股/加密/外汇，通用 Ticket 的品种表
 * 只认识其中一部分，所以这里用 action.capabilities 画一份最小表单。
 *
 * @module dsh-invest-provider-infoway/client/executor-ui
 */

import type { CSSProperties, ReactElement } from 'react';
import { OrderCardFrame, PositionCardFrame, registerExecutorUi, type OrderCardUiProps, type PositionCardUiProps, type TicketUiProps } from 'dsh-invest-executor-ui';
import { ProviderOrderFormTicket } from 'dsh-invest-executor-ticket';

const row: CSSProperties = { display: 'flex', alignItems: 'baseline', gap: 6, flexWrap: 'wrap', minWidth: 0 };
const strong: CSSProperties = { color: 'var(--dsw-alias-label-primary, #101827)', fontSize: 12, fontWeight: 600 };
const sub: CSSProperties = { color: 'var(--dsw-alias-label-tertiary, #8794a6)', fontSize: 9, fontFamily: 'ui-monospace, monospace' };

function marketOf(pluginId: string): string {
  return pluginId.startsWith('infoway.') ? pluginId.slice(8) : pluginId;
}

function InfowayHeader({ props }: { props: TicketUiProps }): ReactElement {
  return (
    <div style={row}>
      <span style={{ width: 18, height: 18, display: 'grid', placeItems: 'center', borderRadius: 5, background: 'color-mix(in srgb, #5b9dff 15%, transparent)', color: '#2f6fce', fontSize: 9, fontWeight: 700 }} aria-hidden="true">I</span>
      <strong style={strong}>{props.account.label}</strong>
      <span style={sub}>{marketOf(props.executor.pluginId)} · {props.executor.kind}</span>
      <span style={{ ...sub, marginLeft: 'auto' }}>{props.account.equity === null ? '尚未读到权益' : `${props.account.equity} ${props.account.currency ?? ''}`}</span>
    </div>
  );
}

function InfowayTicket(props: TicketUiProps): ReactElement {
  return (
    <div data-executor-ui="infoway" data-executor-ui-slot="ticket" style={{ display: 'grid', gap: 6 }}>
      <InfowayHeader props={props} />
      <ProviderOrderFormTicket {...props} />
    </div>
  );
}

function InfowayPositionCard(props: PositionCardUiProps): ReactElement {
  return <PositionCardFrame {...props} provider="infoway" quantityUnit="shares" canProtect={false} venue={{ mark: 'I', accent: '#5b9dff', name: 'Infoway' }} />;
}

function InfowayOrderCard(props: OrderCardUiProps): ReactElement {
  return <OrderCardFrame {...props} provider="infoway" quantityUnit="shares" venue={{ mark: 'I', accent: '#5b9dff', name: 'Infoway' }} />;
}

let activeRegistration: (() => void) | undefined;

/** 注册 `infoway.*` 的多市场 executor UI。 */
export function registerInfowayExecutorUI(ctx: { effect?: (fn: () => () => void, label?: string) => void }): void {
  const register = (): (() => void) => {
    if (activeRegistration !== undefined) return activeRegistration;
    const dispose = registerExecutorUi({
      pluginId: 'infoway.*',
      Ticket: InfowayTicket,
      PositionCard: InfowayPositionCard,
      OrderCard: InfowayOrderCard,
    });
    activeRegistration = () => { activeRegistration = undefined; dispose(); };
    return activeRegistration;
  };
  if (typeof ctx.effect === 'function') { ctx.effect(register, 'infoway:executor-ui'); return; }
  register();
}
