// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import type {
  CredentialStoreFactory,
  EgressFetch,
  ExecutionFacet,
  ExecutorScope,
  InvestHostCtx,
  ProviderConfigBackend,
  ProviderConfigField,
  TradingAccount,
} from 'dsh-invest';
import { cashPaperExecution } from 'dsh-invest-executor-paper';
import { createAlpacaAuth } from './host/auth.ts';
import { ALPACA_EXECUTOR_IDS, ALPACA_CREDENTIAL_FIELDS, createAlpacaExchange } from './host/exchange.ts';
import { createAlpacaExecutor, type AlpacaFetch } from './host/executor.ts';
import { alpacaCredentialFields, alpacaCredentials } from './host/trading-credentials.ts';
import { KEY_ENV, PLUGIN_NAME, SECRET_ENV, SOURCE_ID } from './shared/descriptor.ts';
import { alpacaSymbolOf } from './host/symbol.ts';
import { alpacaManifests } from './shared/manifest.ts';

export const name = PLUGIN_NAME;
export const inject = ['invest'];

/**
 * 把工作区出站面折成 Alpaca 需要的形状。
 * @param scope - 执行器作用域。
 * @returns 每次按账户连接解析出站面的函数。
 */
function fetchOf(scope: ExecutorScope): (account: TradingAccount) => Promise<AlpacaFetch> {
  return async (account) => {
    const egress: EgressFetch = await scope.egress(account.connectionId);
    return async (url, init) => {
      const response = await egress(url, init);
      return { status: response.status, text: () => response.text() };
    };
  };
}

/**
 * 合并后的 Alpaca 执行切面：本地 paper + 官方 Paper Trading（testnet）+ live。
 *
 * 三种模式共用 `stock` 市场，但端点、凭据与执行器不同；断言只在模式层面区分，
 * 不会因为缺 live 凭据而把 testnet 请求发到 live。
 *
 * 导出给一致性测试：它必须与 `apply()` 注册的是同一份切面。
 * @param credentialStore - 宿主注入的凭据存储工厂。
 * @returns 执行切面。
 */
export function alpacaExecutionFacet(credentialStore?: CredentialStoreFactory): ExecutionFacet {
  const paper = cashPaperExecution(SOURCE_ID, { market: 'stock', currency: 'USD', tickerOf: alpacaSymbolOf });
  return {
    perMarket: true,
    caps: {
      modes: ['paper', 'testnet', 'live'],
      markets: ['stock'],
      methods: ['createOrder', 'cancelOrder', 'fetchBalance', 'fetchPositions', 'fetchOrders'],
    },
    credential: ALPACA_CREDENTIAL_FIELDS,
    adapter: createAlpacaExchange(credentialStore === undefined ? {} : { credentialStore }),
    createIn(mode, market, scope) {
      if (market !== 'stock') throw new Error(`alpaca: 不认识的市场 ${market}`);
      if (mode === 'paper') return paper.createIn!(mode, market, scope);
      const store = scope.credentialStore ?? credentialStore;
      const base = createAlpacaExecutor({
        mode,
        credentials: store ? alpacaCredentials(store) : undefined,
        fetchOf: fetchOf(scope),
        ...(scope.connect === undefined ? {} : { connectOf: scope.connect }),
        now: scope.now,
        ...(scope.warn === undefined ? {} : { warn: scope.warn }),
      });
      return {
        ...base,
        id: `${mode}:${SOURCE_ID}:stock`,
        mode,
        modes: [mode],
        venue: SOURCE_ID,
        marketType: 'stock',
        accountKind: 'cash',
        supportsLeverage: false,
        supportsShort: true,
        credentialFields: alpacaCredentialFields(mode),
        description: mode === 'testnet'
          ? { zh: 'Alpaca 美股 Paper Trading（券商模拟环境）', en: 'Alpaca US equities Paper Trading' }
          : { zh: 'Alpaca 美股（live）', en: 'Alpaca US equities (live)' },
      };
    },
  };
}

/** 本次 apply 的 logger；宿主没提供时退回 console 后备。 */
function logOf(ctx: unknown, loggerName: string): { warn(message: string): void; info(message: string): void } {
  const source = (ctx as { logger?: unknown } | undefined)?.logger;
  let named: { warn?(message: string): void; info?(message: string): void } | undefined;
  if (typeof source === 'function') {
    try {
      named = (source as (n?: string) => { warn?(message: string): void; info?(message: string): void })(loggerName);
    } catch {
      named = undefined;
    }
  }
  return {
    warn: (message) => { if (named?.warn) named.warn(message); else console.warn(`[${loggerName}] ${message}`); },
    info: (message) => { if (named?.info) named.info(message); else console.info(`[${loggerName}] ${message}`); },
  };
}

/** 全局 API Key 的两张配置卡（实盘 / 官方 Paper）。 */
function registerProviderConfigs(ctx: InvestHostCtx, log: ReturnType<typeof logOf>): void {
  if (typeof ctx.invest.provideProviderConfig !== 'function' || ctx.invest.credentials === undefined) return;
  const seam = ctx.invest.credentials;
  const variants = [
    {
      id: 'alpaca',
      label: { zh: 'Alpaca · 实盘', en: 'Alpaca · live' },
      fields: alpacaCredentialFields('live'),
    },
    {
      id: 'alpaca-paper',
      label: { zh: 'Alpaca · Paper', en: 'Alpaca · Paper' },
      fields: alpacaCredentialFields('testnet'),
    },
  ] as const;
  for (const variant of variants) {
    const fields: ProviderConfigField[] = variant.fields.map((field) => ({
      key: field.key,
      label: { zh: field.label, en: field.label },
      kind: field.secret === true ? 'secret' : 'text',
      required: field.required === true,
      ...(field.env === undefined ? {} : { env: field.env }),
    }));
    const backend: ProviderConfigBackend = {
      id: variant.id,
      label: variant.label,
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
      ctx.effect(() => ctx.invest.provideProviderConfig(backend), `alpaca:config:${variant.id}`);
    } catch (error) {
      log.warn(`provider 配置未注册：${String(error)}`);
    }
  }
}

export function apply(ctx: InvestHostCtx): void {
  const log = logOf(ctx, PLUGIN_NAME);
  registerProviderConfigs(ctx, log);
  const auth = createAlpacaAuth({ environment: () => process.env });
  const credentialStore: CredentialStoreFactory | undefined = typeof ctx.invest.credentialStore === 'function'
    ? (options) => ctx.invest.credentialStore!(options)
    : undefined;
  const execution = alpacaExecutionFacet(credentialStore);
  ctx.effect(
    () => ctx.invest.provideVenues(
      alpacaManifests({ auth, execution }).map((manifest) => ({ ...manifest, plugin: PLUGIN_NAME })),
    ),
    'alpaca:venues',
  );
  log.info(`Alpaca 执行器已注册：${ALPACA_EXECUTOR_IDS.join(', ')}；live 凭据变量 ${KEY_ENV}/${SECRET_ENV}`);
}
