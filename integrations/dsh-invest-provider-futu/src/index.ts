// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主半入口：注册 Futu 行情 venue（四个市场）、原生交易执行器与对应的账户适配器。
 *
 * 原生执行器走本机 FutuOpenD 的 WebSocket：`testnet` = 仿真账户、`live` = 真实账户。
 * 本地 paper 模拟盘仍按四个行情 venue 各挂一份，与原来一致。
 */

import type {
  CredentialStoreFactory,
  ExecutionFacet,
  ExecutorScope,
  InvestHostCtx,
  TradingExecutor,
  VenueManifest,
} from 'dsh-invest';
import { PLUGIN_NAME, SOURCE_ID, FUTU_CREDENTIAL_FIELDS } from './shared/descriptor.ts';
import { futuManifests, futuPaperExecution, futuTradingVenue } from './shared/manifest.ts';
import { createFutuExecutor } from './host/trade.ts';
import { createFutuExchange } from './host/exchange.ts';
import { futuCredentials } from './host/credentials.ts';
import {
  defaultFutuOpenWebSocket,
  scopeSocketOpener,
  type FutuOpenWebSocket,
} from './host/socket.ts';

export const name = PLUGIN_NAME;
export const inject = ['invest'];

export interface FutuExecutionFacetOptions {
  readonly openWebSocket?: FutuOpenWebSocket;
  readonly url?: string;
  readonly now?: () => number;
  readonly requestTimeoutMs?: number;
  readonly watchBackoff?: { readonly baseMs?: number; readonly maxMs?: number };
}

/**
 * 原生交易切面：`paper` 仍是本地的现金模拟盘（挂 futu.hk 的行情），
 * `testnet` / `live` 用 OpenD 的 Simulate / Real 账户。执行器 id 固定为
 * `paper:futu.hk:stock` / `testnet:futu:stock` / `live:futu:stock`。
 *
 * 导出的目的是让一致性测试用与 `apply()` **同一份**参数构造切面。
 */
export function futuExecutionFacet(
  credentialStore?: CredentialStoreFactory,
  options: FutuExecutionFacetOptions = {},
): ExecutionFacet {
  const credentials = credentialStore === undefined ? undefined : futuCredentials(credentialStore);
  const paper = futuPaperExecution('futu.hk', 'HK');
  const adapter = createFutuExchange({
    ...(credentialStore === undefined ? {} : { credentialStore }),
    ...(options.openWebSocket === undefined ? {} : { openWebSocket: options.openWebSocket }),
    ...(options.url === undefined ? {} : { url: options.url }),
    ...(options.now === undefined ? {} : { now: options.now }),
  });

  return {
    caps: {
      modes: ['paper', 'testnet', 'live'],
      markets: ['stock'],
      methods: ['createOrder', 'cancelOrder', 'fetchBalance', 'fetchPositions', 'fetchOrders'],
    },
    credential: FUTU_CREDENTIAL_FIELDS,
    adapter,
    executorId: (mode) => mode === 'paper' ? 'paper:futu.hk:stock' : `${mode}:futu:stock`,
    create(mode, scope: ExecutorScope): TradingExecutor {
      if (mode === 'paper') {
        return paper.createIn!('paper', 'stock', scope);
      }
      return createFutuExecutor({
        id: `${mode}:futu:stock`,
        mode,
        venue: SOURCE_ID,
        ...(credentials === undefined ? {} : { credentials }),
        openWebSocket: options.openWebSocket
          ?? (typeof scope.connect === 'function' ? scopeSocketOpener(scope.connect.bind(scope)) : defaultFutuOpenWebSocket),
        ...(options.url === undefined ? {} : { url: options.url }),
        ...(options.requestTimeoutMs === undefined ? {} : { requestTimeoutMs: options.requestTimeoutMs }),
        ...(options.watchBackoff === undefined ? {} : { watchBackoff: options.watchBackoff }),
        now: options.now ?? scope.now,
        env: process.env,
      });
    },
  };
}

function withPlugin(manifest: VenueManifest): VenueManifest {
  return { ...manifest, plugin: PLUGIN_NAME };
}

export function apply(ctx: InvestHostCtx): void {
  const credentialStore: CredentialStoreFactory | undefined = typeof ctx.invest.credentialStore === 'function'
    ? (options) => ctx.invest.credentialStore(options)
    : undefined;
  const execution = futuExecutionFacet(credentialStore);
  ctx.effect(() => {
    const disposers: (() => void)[] = [];
    try {
      disposers.push(ctx.invest.provideVenues(futuManifests({ execution }).map(withPlugin)));
      // 原生执行器的 venue 是聚合 `futu`；这个数据面让图表/选标的能按它匹配。
      disposers.push(ctx.invest.provideVenues([withPlugin(futuTradingVenue())]));
    } catch (error) {
      for (const dispose of [...disposers].reverse()) dispose();
      throw error;
    }
    return () => {
      for (const dispose of [...disposers].reverse()) dispose();
    };
  }, 'futu:venues');
}
