// free signals: https://194-242-56-10.sslip.io/m/gh
import { kindOfExecutor } from './execution-kind.ts';
import type { ExecutionMode, TradingAccount } from '../../shared/trading/index.ts';
import type { ExecutorFactory as LegacyExecutorFactory, TradingExecutor } from './executors.ts';

export interface ExecutionKindRule {
  readonly pluginId: string;
  readonly marketType?: string;
  readonly kind: string;
}

export interface OpenedExecution {
  readonly trading: TradingExecutor;
  readonly tradingAccount: TradingAccount;
}

export function marketTypeOf(factory: LegacyExecutorFactory): string | undefined {
  return factory.marketType;
}

function pluginOf(factory: LegacyExecutorFactory): string {
  return factory.venue ?? '';
}

function modeOf(factory: LegacyExecutorFactory): ExecutionMode | undefined {
  return factory.mode;
}

export function kindOfExecution(factory: LegacyExecutorFactory, rules: readonly ExecutionKindRule[]): string | undefined {
  const pluginId = pluginOf(factory);
  const market = marketTypeOf(factory);
  const matches = rules.filter((rule) => rule.pluginId === pluginId
    && (rule.marketType === undefined || rule.marketType === market));
  const fromRules = matches.find((rule) => rule.marketType !== undefined)?.kind ?? matches[0]?.kind;
  if (fromRules !== undefined) return fromRules;
  return kindOfExecutor({ marketType: factory.marketType, venue: pluginId });
}

/**
 * 执行器的对外身份（venue + kind）。
 *
 * 注册表里有执行器就用它的显式字段；没有（旧会话、已卸载插件）才拆 id，
 * 两者都拿不到 venue 时返回 undefined —— 调用方据此失败，不要写 `'unknown'`。
 * @param registry - 只读执行器表。
 * @param executorId - 执行器 id。
 * @returns 身份；无法确定时为 undefined。
 */
export function executorIdentityOf(
  registry: { get(id: string): TradingExecutor | undefined },
  executorId: string,
): { readonly venue: string; readonly kind: string } | undefined {
  const executor = registry.get(executorId);
  const venue = executor?.venue ?? '';
  if (venue === '') return undefined;
  return {
    venue,
    kind: kindOfExecutor({ marketType: executor?.marketType, venue }),
  };
}

export function legacyFactoryOf(
  factories: readonly LegacyExecutorFactory[],
  rules: readonly ExecutionKindRule[],
  entry: { readonly executorId?: string; readonly pluginId: string; readonly kind: string; readonly mode: ExecutionMode },
): LegacyExecutorFactory | undefined {
  return factories.find((factory) => factory.id === entry.executorId && modeOf(factory) === entry.mode)
    ?? factories.find((factory) => pluginOf(factory) === entry.pluginId
      && kindOfExecution(factory, rules) === entry.kind
      && modeOf(factory) === entry.mode);
}
