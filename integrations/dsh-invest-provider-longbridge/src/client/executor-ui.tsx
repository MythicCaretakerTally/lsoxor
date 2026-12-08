// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 长桥的 executor UI 实现（港股）。
 *
 * 与 Binance 不同，长桥的执行器 kind 是 `stock`，通用 Ticket 的
 * `createTicketModel` 没有这个品种；正好用插件契约自己的 model/表单。
 * 表单只产出 `order.place` 的 intent，提交仍由 session-ui 统一完成。
 *
 * @module dsh-invest-provider-longbridge/client/executor-ui
 */

import type { CSSProperties, ReactElement } from 'react';
import {
  OrderCardFrame,
  PositionCardFrame,
  registerExecutorUi,
  type OrderCardUiProps,
  type PositionCardUiProps,
  type TicketUiProps,
} from 'dsh-invest-executor-ui';
import { ProviderOrderFormTicket } from 'dsh-invest-executor-ticket';

const PLUGIN_ID = 'longbridge';

const row: CSSProperties = { display: 'flex', alignItems: 'baseline', gap: 6, flexWrap: 'wrap', minWidth: 0 };
const strong: CSSProperties = { color: 'var(--dsw-alias-label-primary, #101827)', fontSize: 12, fontWeight: 600 };
const sub: CSSProperties = { color: 'var(--dsw-alias-label-tertiary, #8794a6)', fontSize: 9, fontFamily: 'ui-monospace, monospace' };

function LongbridgeHeader({ account }: { account: TicketUiProps['account'] }): ReactElement {
  return (
    <div style={row}>
      <span style={{ width: 18, height: 18, display: 'grid', placeItems: 'center', borderRadius: 5, background: 'color-mix(in srgb, #e08a3c 14%, transparent)', color: '#a45f1f', fontSize: 9, fontWeight: 700 }} aria-hidden="true">L</span>
      <strong style={strong}>{account.label}</strong>
      <span style={sub}>港股 · T+0</span>
      <span style={{ ...sub, marginLeft: 'auto' }}>{account.equity === null ? '尚未读到权益' : `${account.equity} ${account.currency ?? 'HKD'}`}</span>
    </div>
  );
}

function LongbridgeTicket(props: TicketUiProps): ReactElement {
  return (
    <div data-executor-ui="longbridge" data-executor-ui-slot="ticket" style={{ display: 'grid', gap: 6 }}>
      <LongbridgeHeader account={props.account} />
      <ProviderOrderFormTicket {...props} />
    </div>
  );
}

function LongbridgePositionCard(props: PositionCardUiProps): ReactElement {
  return <PositionCardFrame {...props} provider="longbridge" quantityUnit="shares" venue={{ mark: 'L', accent: '#e08a3c', name: '长桥' }} />;
}

function LongbridgeOrderCard(props: OrderCardUiProps): ReactElement {
  return <OrderCardFrame {...props} provider="longbridge" venue={{ mark: 'L', accent: '#e08a3c', name: '长桥' }} />;
}

/** 注册长桥的 stock（以及界面上常用的 hk 别名）三件套。 */
let activeRegistration: (() => void) | undefined;

export function registerLongbridgeExecutorUi(ctx: { effect?: (fn: () => () => void, label?: string) => void }): void {
  const register = (): (() => void) => {
    if (activeRegistration !== undefined) return activeRegistration;
    const disposers = ['stock', 'hk'].map((kind) => registerExecutorUi({
      pluginId: PLUGIN_ID, kind,
      Ticket: LongbridgeTicket,
      PositionCard: LongbridgePositionCard,
      OrderCard: LongbridgeOrderCard,
    }));
    activeRegistration = () => {
      activeRegistration = undefined;
      for (const dispose of disposers) dispose();
    };
    return activeRegistration;
  };
  if (typeof ctx.effect === 'function') {
    ctx.effect(register, 'longbridge:executor-ui');
    return;
  }
  register();
}
