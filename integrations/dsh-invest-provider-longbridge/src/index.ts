// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主半入口:把长桥的四个面注册进 dsh-invest 的微内核。
 *
 * 核心不认识 `700.HK`、`x-api-signature` 或 `stock_info`;它只提供空的注册表。
 * 缺了这个包,图表里没有 `LONGBRIDGE`,交易账户页没有长桥连接,策略也
 * 找不到 `longbridge` 执行器,标的详情的三个 tab 全是 `not-covered`。
 *
 * 本模块**不** value-import 核心,也不被核心 import —— 两侧只共享类型契约。
 *
 * @module dsh-invest-provider-longbridge
 */

import type {
  CredentialStoreFactory,
  DetailFacet,
  ProviderConfigBackend,
  ProviderConfigField,
  DetailPorts,
  EgressFetch,
  ExecutorScope,
  ExecutionFacet,
  InvestHostCtx,
  TradingAccount,
} from 'dsh-invest';
import { longbridgeDetailProvider } from './host/detail.ts';
import { createLongbridgeExchange, LONGBRIDGE_CREDENTIAL_FIELDS } from './host/exchange.ts';
import { longbridgeCredentials } from './host/credentials.ts';
import { createLongbridgeExecutor } from './host/executor.ts';
import type { LongbridgeFetch } from './host/rest.ts';
import { PLUGIN_NAME, SOURCE_ID } from './shared/descriptor.ts';
import { longbridgeManifests } from './shared/manifest.ts';
import { createLongbridgeQuoteContext, createLongbridgeStream } from './host/stream.ts';
import { createLongbridgePrivateStream, createLongbridgeTradeContext } from './host/private-stream.ts';
import type { CtxLike } from './shared/context.ts';

/** 本次 apply 的 logger;宿主没提供时退回 console 后备。 */
function logOf(ctx: unknown, name: string): { warn(message: string): void; info(message: string): void } {
  const source = (ctx as { logger?: unknown } | undefined)?.logger;
  let named: { warn?(message: string): void; info?(message: string): void } | undefined;
  if (typeof source === 'function') {
    try {
      named = (source as (n?: string) => { warn?(message: string): void; info?(message: string): void })(name);
    } catch {
      named = undefined;
    }
  }
  return {
    warn: (message) => { if (named?.warn) named.warn(message); else console.warn(`[${name}] ${message}`); },
    info: (message) => { if (named?.info) named.info(message); else console.info(`[${name}] ${message}`); },
  };
}

/**
 * 在 `ctx.effect` 里注册；effect 在回调之后抛错时显式撤销，避免注册活过插件生命周期。
 * @param ctx - 宿主 context（只需要 effect）。
 * @param label - effect 的诊断名。
 * @param register - 实际注册；返回值就是它的 disposer。
 */
function registerVenueEffect(
  ctx: { effect(callback: () => (() => void) | void, label: string): unknown },
  label: string,
  register: () => (() => void) | undefined,
): void {
  let dispose: (() => void) | undefined;
  try {
    ctx.effect(() => {
      dispose = register();
      return dispose;
    }, label);
  } catch (error) {
    if (typeof dispose === 'function') dispose();
    throw error;
  }
}

/** 插件名(宿主 loader 诊断用)。 */
export const name = PLUGIN_NAME;

/** 行情/执行/详情都由 `ctx.invest` 注册；缺席任何一个服务不应把宿主启动链拖下去。 */
export const inject = ['invest'];

/**
 * 把执行器的工作区出站面折成长桥需要的形状。
 *
 * 每次请求都重新取一次 `egress`:代理是用户随时会改的设置。
 * @param scope - 工作区作用域。
 * @returns `fetchOf`。
 */
function fetchOf(scope: ExecutorScope): (account: TradingAccount) => Promise<LongbridgeFetch> {
  return async (account) => {
    const egress: EgressFetch = await scope.egress(account.connectionId);
    return async (url, init) => {
      const response = await egress(url, init);
      return { status: response.status, text: () => response.text() };
    };
  };
}

/**
 * 插件入口。
 *
 * 三个面各自动态注入、各自告警:任何一个服务缺席都不该把宿主启动链拖下去。
 * @param ctx - 宿主插件 context。
 */
export function apply(ctx: InvestHostCtx & CtxLike): void {
  const log = logOf(ctx, 'dsh-invest-provider-longbridge');
  registerProviderConfigs(ctx, log);
  if (typeof ctx.effect !== 'function' || ctx.invest === undefined) {
    log.warn('ctx.invest 不可用,行情源未注册');
  } else {
    registerVenueEffect(
      ctx,
      'longbridge:venues',
      () => {
        const credentialStore: CredentialStoreFactory | undefined = typeof ctx.invest.credentialStore === 'function'
          ? (options) => ctx.invest.credentialStore(options)
          : undefined;
        return ctx.invest.provideVenues(
          (() => {
            const quoteContext = createLongbridgeQuoteContext({
              credentials: () => ctx.invest.credentials,
              env: process.env,
            });
            const privateStream = credentialStore === undefined
              ? undefined
              : createLongbridgePrivateStream({
                context: createLongbridgeTradeContext({
                  credentials: longbridgeCredentials(credentialStore),
                }),
                warn: (message) => log.warn(message),
              });
            return longbridgeManifests(
              { credentials: () => ctx.invest.credentials },
              longbridgeExecutionFacet(credentialStore),
              longbridgeDetailFacet(() => ctx.invest.credentials, log),
              createLongbridgeStream({
                context: quoteContext,
                warn: (message) => log.warn(message),
              }),
              privateStream,
            );
          })().map((manifest) => ({ ...manifest, plugin: PLUGIN_NAME })),
        );
      },
    );
  }
}

/**
 * 全局 OpenAPI 凭据的 provider 配置。
 * @param ctx - 宿主 context。
 */
function registerProviderConfigs(ctx: InvestHostCtx & CtxLike, log: ReturnType<typeof logOf>): void {
  if (ctx.invest === undefined || typeof ctx.invest.provideProviderConfig !== 'function'
    || ctx.invest.credentials === undefined) return;
  const seam = ctx.invest.credentials;
  const fields: ProviderConfigField[] = LONGBRIDGE_CREDENTIAL_FIELDS.map((field) => ({
    key: field.key,
    label: { zh: field.label, en: field.label },
    kind: 'secret',
    required: field.required,
    ...(field.env === undefined ? {} : { env: field.env }),
  }));
  const backend: ProviderConfigBackend = {
    id: 'longbridge',
    label: { zh: '长桥 OpenAPI', en: 'Longbridge OpenAPI' },
    plugin: PLUGIN_NAME,
    fields,
    async read(workspaceRoot) {
      const values: Record<string, string> = {};
      for (const field of fields) {
        if (field.env === undefined) continue;
        const resolved = await seam.resolve(field.env, workspaceRoot);
        values[field.key] = resolved?.value ?? '';
      }
      return values;
    },
    async write(values, workspaceRoot) {
      for (const field of fields) {
        const value = values[field.key];
        if (typeof value !== 'string' || value.trim() === '' || field.env === undefined) continue;
        await seam.set(field.env, value.trim());
      }
      const result: Record<string, string> = {};
      for (const field of fields) {
        if (field.env === undefined) continue;
        const resolved = await seam.resolve(field.env, workspaceRoot);
        result[field.key] = resolved?.value ?? '';
      }
      return result;
    },
  };
  try {
    ctx.effect(() => ctx.invest.provideProviderConfig(backend), 'longbridge:config');
  } catch (error) {
    log.warn(`provider 配置未注册:${String(error)}`);
  }
}

/**
 * 长桥的执行切面。
 *
 * `caps.methods` 只列**执行器真的实现**的方法：
 *
 * - `createOrder` ↔ `place`；
 * - `cancelOrder` ↔ `cancel`；
 * - `fetchBalance` / `fetchPositions` ↔ `snapshot`（余额与持仓在同一个账户快照里）。
 *
 * 执行器没有 `fetchMyTrades`（成交回报只随下单/查单回来的成交额），`openOrders`
 * 也不是核心语义里的「历史委托」—— 所以两者都不声明。声明一个没实现的方法，
 * UI 会给出一个点下去必然失败的入口。
 *
 * 导出给一致性测试：conformance 必须用与 `apply()` 相同的参数，空构造会放过
 * adapter/executor 的投影缺陷。
 * @returns 执行切面。
 */
export function longbridgeExecutionFacet(
  credentialStore?: CredentialStoreFactory,
): ExecutionFacet {
  return {
    caps: {
      modes: ['testnet', 'live'],
      markets: ['stock'],
      methods: ['createOrder', 'cancelOrder', 'fetchBalance', 'fetchPositions'],
    },
    credential: LONGBRIDGE_CREDENTIAL_FIELDS,
    adapter: createLongbridgeExchange(credentialStore === undefined ? {} : { credentialStore }),
    create(mode, scope) {
      return {
        ...createLongbridgeExecutor({
          mode,
          fetchOf: fetchOf(scope),
          now: scope.now,
          ...(credentialStore === undefined
            ? {}
            : { credentials: longbridgeCredentials(credentialStore) }),
        }),
        id: `${mode}:${SOURCE_ID}:stock`,
        venue: SOURCE_ID,
        marketType: 'stock',
        accountKind: 'cash',
        supportsLeverage: false,
        supportsShort: false,
        description: { zh: '长桥港美股（testnet/live）', en: 'Longbridge HK/US stocks (testnet/live)' },
        mode,
        modes: [mode],
      };
    },
  };
}

/**
 * 长桥的详情切面。
 *
 * 切面只承诺出站面,而 provider 还要 `now` / `warn` / `credentials`:用展开而不是
 * 逐字段重抄,工作区凭据(与行情同一组)才能一路到签名。丢掉 `credentials` 会让
 * 详情静默退回环境变量。
 * @returns 详情切面。
 */
export function longbridgeDetailFacet(
  credentials?: () => import('dsh-invest').CredentialSeam | undefined,
  log?: ReturnType<typeof logOf>,
): DetailFacet {
  const out = log ?? logOf(undefined, 'dsh-invest-provider-longbridge');
  const provider = longbridgeDetailProvider(credentials === undefined ? {} : { credentials });
  const shim = (port: DetailPorts) => ({
    ...port,
    now: Date.now,
    warn: (message: string) => out.warn(message),
  });
  return {
    caps: { sections: ['news', 'profile'], planes: ['stock:intl'] },
    priority: provider.priority ?? 100,
    accepts: (ref) => provider.accepts({ venue: ref.venue, ticker: ref.symbol }),
    news: (q, port) => provider.news!(q, shim(port)),
    profile: (q, port) => provider.profile!(q, shim(port)),
  };
}


