// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * Kalshi 的执行切面：同一个切面里同时挂 paper 与 live/testnet。
 *
 * 核心的 manifest 只能有一个 `execution` 切面，而本地模拟盘与真实交易共享同一
 * 份市场声明 `prediction`。这里用 `perMarket: true` + `createIn` 把三种模式合到
 * 一份切面里：paper 仍由核心的 `cashPaperExecution` 提供（成交/估值/挂单语义一点
 * 不改），testnet/live 走原生的 Kalshi executor。
 *
 * @module dsh-invest-provider-kalshi/host/execution
 */

import type {
  CredentialStoreFactory,
  EgressFetch,
  ExecutionFacet,
  ExecutorScope,
  TradingAccount,
} from 'dsh-invest';
import { cashPaperExecution } from 'dsh-invest-executor-paper';
import {
  EXECUTION_MODES,
  MARKET_KEY,
  VENUE_ID,
} from '../shared/descriptor.ts';
import { KALSHI_CREDENTIAL_FIELDS, kalshiCredentialFields, kalshiCredentials } from './credentials.ts';
import { parseTicker } from './ticker.ts';
import { createKalshiExchange } from './exchange.ts';
import { createKalshiExecutor, type KalshiFetch } from './executor.ts';

/** 执行切面真正实现的方法（与核心 TradingExecutor 的四个能力一一对应）。 */
const METHODS = ['createOrder', 'cancelOrder', 'fetchBalance', 'fetchPositions'] as const;

/** 工作区出站面 → Kalshi REST 需要的形状；每次请求都重新取 egress（代理可改）。 */
function fetchOf(scope: ExecutorScope): (account: TradingAccount) => Promise<KalshiFetch> {
  return async (account) => {
    const egress: EgressFetch = await scope.egress(account.connectionId);
    return async (url, init) => {
      const response = await egress(url, init);
      return { status: response.status, text: () => response.text() };
    };
  };
}

/**
 * Kalshi 的合并执行切面。
 *
 * 导出来给一致性测试与 `apply()` 共用一个构造参数：conformance 必须和真实
 * 注册走同一份切面，否则会漏掉 adapter / executor id 的投影缺陷。
 * @param credentialStore - 宿主注入的默认凭据存储工厂；缺席时执行器只读环境变量。
 * @returns 执行切面。
 */
export function kalshiExecutionFacet(credentialStore?: CredentialStoreFactory): ExecutionFacet {
  const origin = process.env['DSH_INVEST_KALSHI_ORIGIN'];
  const paper = cashPaperExecution(VENUE_ID, {
    market: MARKET_KEY,
    currency: 'USD',
    tickerOf: parseTicker,
    maxPrice: 1,
  });

  return {
    perMarket: true,
    caps: {
      modes: [...EXECUTION_MODES],
      markets: [MARKET_KEY],
      methods: [...METHODS],
    },
    credential: KALSHI_CREDENTIAL_FIELDS,
    adapter: createKalshiExchange({
      ...(credentialStore === undefined ? {} : { credentialStore }),
      ...(origin === undefined || origin === '' ? {} : { origin }),
    }),
    createIn(mode, market, scope) {
      if (market !== MARKET_KEY) throw new Error(`kalshi: 不认识的市场 ${market}`);
      if (mode === 'paper') {
        if (paper.createIn === undefined) throw new Error('kalshi: paper 切面缺少 createIn');
        return paper.createIn('paper', market, scope);
      }
      if (mode !== 'live' && mode !== 'testnet') {
        throw new Error(`kalshi: 不支持的执行模式 ${String(mode)}`);
      }
      const credentials = credentialStore === undefined ? undefined : kalshiCredentials(credentialStore);
      const executor = createKalshiExecutor({
        mode,
        fetchOf: fetchOf(scope),
        now: scope.now,
        ...(scope.warn === undefined ? {} : { warn: scope.warn }),
        ...(credentials === undefined ? {} : { credentials }),
        ...(origin === undefined || origin === '' ? {} : { origin }),
      });
      return {
        ...executor,
        id: `${mode}:${VENUE_ID}:${MARKET_KEY}`,
        venue: VENUE_ID,
        marketType: MARKET_KEY,
        mode,
        modes: [mode],
        // 执行器按模式给环境变量提示：testnet 显示 KALSHI_DEMO_*，live 显示 KALSHI_*。
        credentialFields: kalshiCredentialFields(mode),
        description: {
          zh: mode === 'testnet' ? 'Kalshi 预测市场（demo）' : 'Kalshi 预测市场（live）',
          en: mode === 'testnet' ? 'Kalshi prediction markets (demo)' : 'Kalshi prediction markets (live)',
        },
      };
    },
  };
}
