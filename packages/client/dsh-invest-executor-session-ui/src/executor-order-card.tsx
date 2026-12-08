// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import type { ExecutorSessionView, OrderView } from 'dsh-invest-executor-api';
import { OrderCardFrame, resolveExecutorUi, type OrderCardUiProps, type OrderIntent } from 'dsh-invest-executor-ui';
import type { ReactElement } from 'react';
import { executorName } from './labels.ts';
import { venueColor, venueGlyph } from './venue.ts';
import type { Translate } from './i18n.ts';

export interface ExecutorOrderCardInput {
  readonly t?: Translate;
  readonly view: ExecutorSessionView;
  readonly order: OrderView;
  /** 订单历史用 `history` 的紧凑卡；缺省是 dock / 审批的完整委托回单。 */
  readonly variant?: 'dock' | 'history';
  readonly availableActions?: OrderCardUiProps['availableActions'];
  onAction?(intent: OrderIntent): void;
}

export function isShareMarket(kind: string): boolean {
  return kind === 'stock' || kind === 'etf' || kind === 'ashare' || kind === 'hk';
}

/** 订单历史、审批与挂单使用同一个渲染入口，只有缺少账户或执行器才退回文字。 */
export function executorOrderCard({ t, view, order, variant, availableActions, onAction }: ExecutorOrderCardInput): ReactElement | undefined {
  const executor = view.executors.find((entry) => entry.executorId === order.executorId && entry.accountId === order.accountId);
  const account = view.accounts.find((entry) => entry.accountId === order.accountId && entry.executorId === order.executorId);
  if (executor === undefined || account === undefined) return undefined;
  const { pluginId, kind } = executor;
  const OrderCard = resolveExecutorUi(pluginId, kind).OrderCard;
  const props: OrderCardUiProps = { t, executor, account, order, variant, availableActions, onAction };
  if (OrderCard) return <OrderCard key={order.clientOrderId} {...props} />;
  return (
    <OrderCardFrame
      key={order.clientOrderId}
      {...props}
      provider={pluginId}
      venue={{ mark: venueGlyph(pluginId), accent: venueColor(pluginId), name: executorName(pluginId) }}
      {...(isShareMarket(kind) ? { quantityUnit: 'shares' as const } : {})}
    />
  );
}
