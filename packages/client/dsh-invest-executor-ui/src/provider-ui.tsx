// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 没有专属票据排版的执行器共用的三件套：下单票据、持仓卡、订单卡。
 *
 * 票据优先使用 `createTicketModel` 的通用模型；模型还不认识的品种（例如旧宿主的
 * 外汇）退到最小表单。卡片都走共享骨架，只换场馆标记与配色。
 *
 * @module dsh-invest-executor-ui/provider-ui
 */

import type { CSSProperties, ReactElement } from 'react';
import { ProviderOrderFormTicket } from 'dsh-invest-executor-ticket';
import type { OrderCardUiProps, PositionCardUiProps, TicketUiProps } from './types.ts';
import { OrderCardFrame } from './order-card-frame.tsx';
import { PositionCardFrame } from './position-card-frame.tsx';
import { registerExecutorUi } from './registry.ts';

const row: CSSProperties = { display: 'flex', alignItems: 'baseline', gap: 6, flexWrap: 'wrap', minWidth: 0 };
const strong: CSSProperties = { color: 'var(--dsw-alias-label-primary, #101827)', fontSize: 12, fontWeight: 600 };
const sub: CSSProperties = {
  color: 'var(--dsw-alias-label-tertiary, #8794a6)', fontSize: 9, fontFamily: 'ui-monospace, monospace',
};

export interface ProviderExecutorUiOptions {
  /** 卡片与 `data-executor-ui` 用的场馆短 id。 */
  readonly provider: string;
  readonly mark: string;
  readonly accent: string;
  readonly name: string | ((pluginId: string) => string);
  readonly canProtect?: boolean;
  /** 缺省按市场种类判断：stock / etf / hk / ashare 以「股」计。 */
  readonly quantityUnit?: 'shares' | ((kind: string) => 'shares' | undefined);
}

export interface ProviderExecutorUiRegistration extends ProviderExecutorUiOptions {
  /** 精确 pluginId 或 `xxx.*` 前缀，按注册表规则解析。 */
  readonly patterns: readonly string[];
  readonly effectLabel: string;
}

interface TicketRenderProps extends TicketUiProps {
  readonly options: ProviderExecutorUiOptions;
}

function nameOf(options: ProviderExecutorUiOptions, pluginId: string): string {
  return typeof options.name === 'function' ? options.name(pluginId) : options.name;
}

function sharesOf(options: ProviderExecutorUiOptions, kind: string): boolean {
  if (typeof options.quantityUnit === 'function') return options.quantityUnit(kind) === 'shares';
  if (options.quantityUnit === 'shares') return true;
  return kind === 'stock' || kind === 'etf' || kind === 'hk' || kind === 'ashare';
}

function modeLabelOf(props: TicketUiProps): string {
  const mode = props.executor.mode;
  return props.t?.(`executor.ticket.mode.${mode}`)
    ?? (mode === 'live' ? '实盘' : mode === 'paper' ? '模拟' : mode === 'testnet' ? '测试网' : '回测');
}

function ProviderHeader({ props, options }: { readonly props: TicketUiProps; readonly options: ProviderExecutorUiOptions }): ReactElement {
  const equity = props.account.equity === null
    ? (props.t?.locale === 'en' ? 'Equity not loaded' : '尚未读到权益')
    : `${props.account.equity} ${props.account.currency ?? ''}`;
  return (
    <div style={row} data-executor-ui-header>
      <span
        style={{
          width: 18, height: 18, display: 'grid', placeItems: 'center', borderRadius: 5,
          background: `color-mix(in srgb, ${options.accent} 15%, transparent)`, color: options.accent,
          fontSize: 9, fontWeight: 700,
        }}
        aria-hidden="true"
      >
        {options.mark}
      </span>
      <strong style={strong}>{nameOf(options, props.executor.pluginId)}</strong>
      <span style={sub}>{props.account.label} · {modeLabelOf(props)}</span>
      <span style={{ ...sub, marginLeft: 'auto' }}>{equity}</span>
    </div>
  );
}

function ProviderTicket(props: TicketRenderProps): ReactElement {
  return (
    <div data-executor-ui={props.options.provider} data-executor-ui-slot="ticket" style={{ display: 'grid', gap: 6 }}>
      <ProviderHeader props={props} options={props.options} />
      <ProviderOrderFormTicket {...props} />
    </div>
  );
}

function ProviderPositionCard(props: PositionCardUiProps & { readonly options: ProviderExecutorUiOptions }): ReactElement {
  const { options, ...rest } = props;
  return (
    <PositionCardFrame
      {...rest}
      provider={options.provider}
      canProtect={options.canProtect ?? false}
      venue={{ mark: options.mark, accent: options.accent, name: nameOf(options, props.executor.pluginId) }}
      {...(sharesOf(options, props.executor.kind) ? { quantityUnit: 'shares' as const } : {})}
    />
  );
}

function ProviderOrderCard(props: OrderCardUiProps & { readonly options: ProviderExecutorUiOptions }): ReactElement {
  const { options, ...rest } = props;
  return (
    <OrderCardFrame
      {...rest}
      provider={options.provider}
      venue={{ mark: options.mark, accent: options.accent, name: nameOf(options, props.executor.pluginId) }}
      {...(sharesOf(options, props.executor.kind) ? { quantityUnit: 'shares' as const } : {})}
    />
  );
}

/**
 * 造一组按场馆配置的 Ticket / PositionCard / OrderCard。
 * @param options - 场馆标记、配色与名称。
 * @returns 三个组件。
 */
export function createProviderExecutorUi(options: ProviderExecutorUiOptions): {
  readonly Ticket: (props: TicketUiProps) => ReactElement;
  readonly PositionCard: (props: PositionCardUiProps) => ReactElement;
  readonly OrderCard: (props: OrderCardUiProps) => ReactElement;
} {
  return {
    Ticket: (props) => <ProviderTicket {...props} options={options} />,
    PositionCard: (props) => <ProviderPositionCard {...props} options={options} />,
    OrderCard: (props) => <ProviderOrderCard {...props} options={options} />,
  };
}

/**
 * 注册一个提供方的执行器界面；重复 apply 幂等，dispose 时全部撤销。
 * @param ctx - 只依赖 `effect` 的客户端上下文最小切面。
 * @param options - 解析用的 pluginId 模式与场馆配置。
 */
export function registerProviderExecutorUi(
  ctx: { readonly effect?: (fn: () => () => void, label?: string) => void },
  options: ProviderExecutorUiRegistration,
): void {
  const components = createProviderExecutorUi(options);
  let active: (() => void) | undefined;
  const register = (): (() => void) => {
    if (active !== undefined) return active;
    const disposers: Array<() => void> = [];
    for (const pluginId of options.patterns) {
      disposers.push(registerExecutorUi({
        pluginId,
        Ticket: components.Ticket,
        PositionCard: components.PositionCard,
        OrderCard: components.OrderCard,
      }));
    }
    active = () => {
      active = undefined;
      for (const dispose of disposers.reverse()) dispose();
    };
    return active;
  };
  if (typeof ctx.effect === 'function') {
    ctx.effect(register, options.effectLabel);
    return;
  }
  register();
}
