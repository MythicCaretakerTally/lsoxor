/**
 * 从策略派生「创建执行会话」的默认事实：标的清单与风控策略。
 *
 * 客户端建会话时通常已经把这两项一起发上来（`policies.risk` 带 limits、
 * accounts 带 instruments）；这个模块只负责**缺省值**：agent 通过
 * `executor.create` 建会话时常常只给 `strategyId`，如果不回读策略，会话会变成
 * 一条 `mode: full-access`、没有 limits、没有标的清单的空壳。
 *
 * `mode` 沿用客户端既有口径：它是**选中的风控规则 id**（`human-approval` 会被
 * 会话风控特判），真正拦单的是 `limits`。不另加 `ruleId`，避免同一个选择出现
 * 两份字段。
 *
 * @module dsh-invest/host/trading/executor-session-create
 */

import type { SessionInstrument, SessionPolicy } from 'dsh-invest-executor-session-format';
import { paperRiskLimitsOf, type OrderInstrumentRef, type RiskLimits, type Strategy } from '../../shared/trading/index.ts';

/** 派生输入。 */
export interface StrategySessionDefaultsInput {
  /** 策略（只读创建所需的两个字段）；缺省表示不是策略会话。 */
  readonly strategy: Pick<Strategy, 'riskRuleId' | 'riskRuleConfig'> | undefined;
  /** 调用方显式给的标的清单；`undefined` 才回落到策略 allowlist。 */
  readonly accountInstruments: readonly SessionInstrument[] | undefined;
  /**
   * 这个账户的 venue；回落到策略 allowlist 时只取同 venue 的项。
   * 缺省表示不过滤（调用方没有账户上下文）。
   */
  readonly accountVenue?: string;
  /** 调用方显式给的风险规则 id；优先级最高。 */
  readonly riskMode: string | undefined;
  /** 调用方显式给的 policies；其中的 risk 用来补/覆盖默认值。 */
  readonly providedPolicies: Readonly<Record<string, SessionPolicy>> | undefined;
}

/** 派生结果。 */
export interface StrategySessionDefaults {
  readonly instruments: readonly SessionInstrument[];
  readonly risk: SessionPolicy;
}

function plainRecord(value: unknown): Record<string, unknown> | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null
    ? value as Record<string, unknown>
    : undefined;
}

/**
 * 策略白名单 → 账户的标的。
 * @param allowlist - 结构化白名单。
 * @param venue - 账户的 venue；空串或缺省时取全部。
 * @returns header 里的结构化标的。
 */
function sessionInstrumentsOf(
  allowlist: readonly OrderInstrumentRef[] | undefined,
  venue: string | undefined,
): readonly SessionInstrument[] {
  if (allowlist === undefined) return [];
  const wanted = venue?.trim().toLowerCase() ?? '';
  return allowlist
    .filter((instrument) => wanted === '' || instrument.venue.toLowerCase() === wanted)
    .map((instrument) => ({
      venue: instrument.venue,
      ticker: instrument.ticker,
      ...(instrument.market === undefined ? {} : { market: instrument.market }),
    }));
}

/**
 * 算出这条会话的 instruments 与 risk policy。
 *
 * 优先级：调用方显式值 > 策略声明 > 缺省（`human-approval` / 空清单）。
 * @param input - 策略、账户与调用方覆盖。
 * @returns 账户 instruments 与可写进 header 的 risk policy。
 */
export function strategySessionDefaults(input: StrategySessionDefaultsInput): StrategySessionDefaults {
  const limits = input.strategy?.riskRuleConfig?.limits;
  const provided = input.providedPolicies?.['risk'];
  const providedValue = plainRecord(provided?.value);
  const providedMode = typeof providedValue?.['mode'] === 'string' ? providedValue['mode'] : undefined;
  const providedLimits = providedValue?.['limits'];
  const riskLimits = providedLimits === undefined ? limits : providedLimits;
  return {
    instruments: input.accountInstruments ?? sessionInstrumentsOf(limits?.symbolAllowlist, input.accountVenue),
    risk: {
      version: provided?.version ?? 1,
      value: {
        ...(providedValue ?? {}),
        mode: input.riskMode ?? providedMode ?? input.strategy?.riskRuleId ?? 'human-approval',
        ...(riskLimits === undefined ? {} : { limits: riskLimits }),
      },
    },
  };
}


/** 推导 paper 默认上限的输入。 */
export interface PaperSessionDefaultsInput {
  readonly accounts: readonly { readonly mode: string; readonly initialCash?: number }[];
  /** 策略上冻结的上限；有它就由策略决定。 */
  readonly strategyLimits: unknown;
  /** 调用方显式给的风险上限；有它就不再推导。 */
  readonly providedRiskLimits: unknown;
}

/**
 * 没有策略、也没有显式风险策略的 paper 会话，按起始现金给一组能交易的上限。
 *
 * 只对全部账户都是 paper 的会话生效；testnet/live 仍走保守默认值。
 * @param input - 账户、策略上限与显式上限。
 * @returns 要冻结的上限；不该推导时 undefined。
 */
export function defaultPaperRiskLimits(input: PaperSessionDefaultsInput): RiskLimits | undefined {
  if (input.accounts.length === 0 || !input.accounts.every((account) => account.mode === 'paper')) return undefined;
  if (input.strategyLimits !== undefined || input.providedRiskLimits !== undefined) return undefined;
  const cash = input.accounts.reduce((max, account) => Math.max(max, account.initialCash ?? 0), 0);
  return paperRiskLimitsOf(cash);
}
