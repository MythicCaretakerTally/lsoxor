/**
 * paper 的账户级只读数据：费率档位、杠杆档位、维持保证金档位。
 *
 * 这些接口需要签名（`/fapi/v1/commissionRate`、`/fapi/v1/leverageBracket`、
 * `/dapi/v1/leverageBracket`、现货 `/api/v3/account`）。paper 只在**只读**场景
 * 使用它们，绝不下单；没有配置只读 Key 时返回 undefined，让执行器回落到显式
 * preset。
 *
 * @module dsh-invest-provider-binance/host/binance-paper-account
 */

import type {
  EgressFetch,
  PaperAccountData,
  PaperAccountFees,
  PaperLeverageBracket,
  TradingAccount,
} from 'dsh-invest';
import { createBinanceRest, fieldNumber, type BinanceCredentials } from './binance-rest.ts';

export type BinancePaperAccountKind = 'spot' | 'usdm' | 'coinm';

const BASES: Readonly<Record<BinancePaperAccountKind, string>> = {
  spot: 'https://api.binance.com',
  usdm: 'https://fapi.binance.com',
  coinm: 'https://dapi.binance.com',
};

/** 一个不需要真实账户的合成账户：REST 只用它选 origin。 */
const PAPER_ACCOUNT: TradingAccount = {
  id: 'binance-paper-account-data',
  label: 'Binance paper account data',
  executorId: 'paper:binance:account-data',
  mode: 'paper',
  defaultRiskRuleId: 'full-access',
  createdAt: 0,
  updatedAt: 0,
};

/** 构造参数。 */
export interface BinancePaperAccountOptions {
  readonly egress: () => Promise<EgressFetch>;
  readonly kind: BinancePaperAccountKind;
  /** 读只读凭据；没有配置时 undefined。 */
  readonly credentials?: () => Promise<{ readonly apiKey: string; readonly apiSecret: string } | undefined>;
  readonly warn?: (message: string) => void;
}

/** 响应里的数组/对象统一取第一条。 */
function firstRecord(value: unknown): Record<string, unknown> | undefined {
  if (Array.isArray(value)) {
    return value.find((row): row is Record<string, unknown> => typeof row === 'object' && row !== null);
  }
  return typeof value === 'object' && value !== null ? value as Record<string, unknown> : undefined;
}

/** 分数字段（`0.0002`）→ 基点；现货的 `makerCommission` 本身就是基点。 */
function bpsOfRate(value: unknown): number | undefined {
  const rate = value === undefined ? undefined : Number(value);
  return rate !== undefined && Number.isFinite(rate) ? rate * 10_000 : undefined;
}

/**
 * 造一个只读的账户数据面。
 * @param options - 出站面、市场、凭据读取器与诊断出口。
 * @returns `PaperAccountData`；没有凭据/接口失败时各方法返回 undefined。
 */
export function createBinancePaperAccountData(options: BinancePaperAccountOptions): PaperAccountData {
  const rest = createBinanceRest({
    fetchOf: async () => await options.egress(),
    baseUrlOf: () => BASES[options.kind],
    credentialPrefixOf: () => '',
    now: () => Date.now(),
  });
  let warnedFees = false;
  let warnedBracket = false;

  async function credentialsOf(): Promise<BinanceCredentials | undefined> {
    const value = await options.credentials?.().catch(() => undefined);
    if (value === undefined || value.apiKey === '' || value.apiSecret === '') return undefined;
    return { key: value.apiKey, secret: value.apiSecret };
  }

  return {
    source: 'live',

    async fees(symbol): Promise<PaperAccountFees | undefined> {
      const credentials = await credentialsOf();
      if (credentials === undefined) return undefined;
      try {
        if (options.kind === 'spot') {
          const body = await rest.request(PAPER_ACCOUNT, 'GET', '/api/v3/account', {}, credentials);
          const record = typeof body === 'object' && body !== null ? body as Record<string, unknown> : {};
          const makerBps = fieldNumber(record, 'makerCommission');
          const takerBps = fieldNumber(record, 'takerCommission');
          return makerBps === undefined || takerBps === undefined ? undefined : { makerBps, takerBps };
        }
        const path = options.kind === 'usdm' ? '/fapi/v1/commissionRate' : '/dapi/v1/commissionRate';
        const body = await rest.request(PAPER_ACCOUNT, 'GET', path, { symbol }, credentials);
        const record = typeof body === 'object' && body !== null ? body as Record<string, unknown> : {};
        const makerBps = bpsOfRate(record['makerCommissionRate']);
        const takerBps = bpsOfRate(record['takerCommissionRate']);
        return makerBps === undefined || takerBps === undefined ? undefined : { makerBps, takerBps };
      } catch (error) {
        if (!warnedFees) {
          warnedFees = true;
          options.warn?.(`[binance-paper] 读取账户费率失败，暂用 preset：${error instanceof Error ? error.message : String(error)}`);
        }
        return undefined;
      }
    },

    async leverageBracket(symbol): Promise<PaperLeverageBracket | undefined> {
      if (options.kind === 'spot') return undefined;
      const credentials = await credentialsOf();
      if (credentials === undefined) return undefined;
      try {
        const path = options.kind === 'usdm' ? '/fapi/v1/leverageBracket' : '/dapi/v1/leverageBracket';
        const body = await rest.request(PAPER_ACCOUNT, 'GET', path, { symbol }, credentials);
        const record = firstRecord(body);
        const brackets = Array.isArray(record?.['brackets']) ? record!['brackets'] : [];
        const first = brackets.find((row): row is Record<string, unknown> => typeof row === 'object' && row !== null);
        if (first === undefined) return undefined;
        const maxLeverage = fieldNumber(first, 'initialLeverage') ?? fieldNumber(first, 'maxLeverage');
        const maintenanceRatio = fieldNumber(first, 'maintMarginRatio');
        const maintenanceMarginBps = maintenanceRatio === undefined ? undefined : maintenanceRatio * 10_000;
        return {
          ...(maxLeverage === undefined || !(maxLeverage > 0) ? {} : { maxLeverage }),
          ...(maintenanceMarginBps === undefined || !(maintenanceMarginBps > 0) ? {} : { maintenanceMarginBps }),
        };
      } catch (error) {
        if (!warnedBracket) {
          warnedBracket = true;
          options.warn?.(`[binance-paper] 读取杠杆档位失败，暂用 preset：${error instanceof Error ? error.message : String(error)}`);
        }
        return undefined;
      }
    },
  };
}
