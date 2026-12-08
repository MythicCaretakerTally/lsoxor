// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 交易所 Key → 账户卡 + 数据源卡(与具体交易所无关)。
 *
 * 具体协议在 `ExchangeAdapter` 里(见 `exchange-registry.ts`;实现由应用层插件提供,
 * 例如 `integrations/dsh-invest-provider-binance`)。这一层只负责**通用生命周期**:
 *
 *   Key → adapter.probe 能力 → adapter.cards 派生卡片 → 落盘/补偿/刷新/移除
 *
 * 因此设置里存的是适配器 id + 能力目录投影,插件卸载后旧连接仍然画得出来,只是
 * 「重新探测」会明确报适配器不可用。
 *
 * @module dsh-invest/host/trading/exchanges
 */

import { randomUUID } from 'node:crypto';
import {
  isHttpUrl,
  providerProxyOf,
  type ExchangeCapabilitySettings,
  type ExchangeConnectionSettings,
  type ExchangeSourceSettings,
  type InvestSettings,
  type ProviderProxySettings,
} from '../../shared/settings.ts';
import type { ExchangeDescriptor } from '../../shared/exchanges.ts';
import type { SettingsStore } from '../settings/store.ts';
import { createEgressFetch, type EgressFetch } from '../feed/egress.ts';
import { parseAccount, type TradingAccount } from '../../shared/trading/index.ts';
import type { TradingRuntime } from './runtime.ts';
import {
  mergeCapabilities,
  type ExchangeAccountSpec,
  type ExchangeAdapter,
  type InvestExchanges,
} from './exchange-registry.ts';

/** 交易所运行时的错误:带可序列化的细节(探针失败时 UI 要逐项显示)。 */
export class ExchangeError extends Error {
  readonly code: string;
  readonly details?: unknown;

  constructor(code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ExchangeError';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

/** 建连接的输入(HTTP body 已收窄过)。 */
export interface CreateExchangeInput {
  /** 适配器 id(`ctx.execution 切面` 注册的 id)。 */
  readonly exchange: string;
  readonly mode: 'live' | 'testnet';
  readonly label?: string;
  /** 适配器声明的凭据字段;只写不读。 */
  readonly credentials: Readonly<Record<string, string>>;
  readonly proxy?: ProviderProxySettings;
}

/** 服务面。 */
export interface ExchangeService {
  list(): Promise<{
    connections: readonly ExchangeConnectionSettings[];
    settings: InvestSettings;
    exchanges: readonly ExchangeDescriptor[];
  }>;
  create(input: CreateExchangeInput): Promise<ExchangeConnectionSettings>;
  refresh(connectionId: string): Promise<ExchangeConnectionSettings>;
  remove(connectionId: string): Promise<{ removed: true }>;
}

/** 构造参数。 */
export interface ExchangeServiceOptions {
  readonly runtime: TradingRuntime;
  readonly settings: () => Promise<SettingsStore>;
  /** 适配器注册表(`ctx.execution 切面` 的同一份事实)。 */
  readonly exchanges: InvestExchanges;
  readonly now?: () => number;
  /** 出站面工厂(测试注入);缺省按代理设置造。 */
  readonly egress?: (proxy: ProviderProxySettings, settings: InvestSettings) => Promise<EgressFetch>;
  readonly warn?: (message: string) => void;
}

/** 从设置里取一个连接的代理。 */
function proxyOf(settings: InvestSettings, proxy: ProviderProxySettings): { enabled: boolean; url: string } {
  return providerProxyOf(settings, { proxy });
}

/** 连接 id:适配器 id 只保留安全字符。 */
function connectionIdOf(adapterId: string, mode: 'live' | 'testnet'): string {
  const safe = adapterId.replace(/[^a-z0-9]/g, '');
  return `${safe}-${mode}-${randomUUID().replace(/-/g, '').slice(0, 8)}`;
}

/** 账户 id:连接 id + 市场(市场由适配器保证 `[a-z][a-z0-9]*`)。 */
function accountIdOf(connectionId: string, market: string): string {
  return `${connectionId}-${market}`;
}

/** 数据源 id:Vela 的 provider 段只认 `[A-Za-z0-9_.]`,所以下划线拼接。 */
function sourceIdOf(adapterId: string, market: string, connectionId: string): string {
  const safeAdapter = adapterId.replace(/[^a-z0-9]/g, '');
  const safeMarket = market.replace(/[^a-z0-9]/g, '');
  const safeConnection = connectionId.replace(/[^a-z0-9]/g, '');
  return `${safeAdapter}_${safeMarket}_${safeConnection}`.slice(0, 48);
}

/** 校验建连接输入;返回收窄后的值。 */
function validate(
  adapter: ExchangeAdapter,
  input: CreateExchangeInput,
): { mode: 'live' | 'testnet'; label: string; credentials: Record<string, string>; proxy: ProviderProxySettings } {
  if (input.mode !== 'live' && input.mode !== 'testnet') throw new ExchangeError('bad-args', 'mode must be live or testnet');
  if (!adapter.modes.includes(input.mode)) {
    throw new ExchangeError('bad-args', `${adapter.id} does not support ${input.mode}`);
  }
  const credentials: Record<string, string> = {};
  for (const [key, value] of Object.entries(input.credentials)) {
    if (typeof value === 'string' && value.trim() !== '') credentials[key] = value.trim();
  }
  const label = (input.label ?? '').trim();
  const proxy = input.proxy ?? { mode: 'global' as const, url: '' };
  if (proxy.mode === 'custom' && !isHttpUrl(proxy.url.trim())) {
    throw new ExchangeError('bad-args', 'proxy url is not http(s)');
  }
  return {
    mode: input.mode,
    label: label === '' ? `${adapter.label} ${input.mode}` : label,
    credentials,
    proxy: { mode: proxy.mode, url: proxy.mode === 'custom' ? proxy.url.trim() : '' },
  };
}

/** 从凭据里取一个末四位提示;不编造,没有值就缺省。 */
function credentialHintOf(adapter: ExchangeAdapter, credentials: Readonly<Record<string, string>>): string | undefined {
  for (const field of adapter.credentialFields) {
    const value = credentials[field.key];
    if (value !== undefined && value !== '') return value.slice(-4);
  }
  return undefined;
}

/** 造一个交易所连接服务。 */
export function createExchangeService(options: ExchangeServiceOptions): ExchangeService {
  const now = options.now ?? (() => Date.now());
  const egressFor = async (proxy: ProviderProxySettings, settings: InvestSettings): Promise<EgressFetch> => {
    if (options.egress !== undefined) return await options.egress(proxy, settings);
    return createEgressFetch(proxyOf(settings, proxy), { ...(options.warn === undefined ? {} : { warn: options.warn }) });
  };

  async function readSettings(): Promise<{ store: SettingsStore; settings: InvestSettings }> {
    const store = await options.settings();
    return { store, settings: await store.read() };
  }

  /** 写设置:只替换 exchanges/exchangeSources,其余字段原样保留。 */
  async function writeCards(
    store: SettingsStore,
    settings: InvestSettings,
    connections: readonly ExchangeConnectionSettings[],
    sources: readonly ExchangeSourceSettings[],
  ): Promise<InvestSettings> {
    return await store.write({ ...settings, exchanges: connections, exchangeSources: sources });
  }

  /** 建一张受管账户卡。 */
  async function createManagedAccount(
    connection: ExchangeConnectionSettings,
    spec: ExchangeAccountSpec,
    credentials: Readonly<Record<string, string>>,
    revision: number,
  ): Promise<{ id: string; revision: number }> {
    const parsed = parseAccount({
      id: accountIdOf(connection.id, spec.market),
      label: spec.label,
      executorId: spec.executorId,
      mode: connection.mode,
      defaultRiskRuleId: connection.mode === 'live' ? 'human-approval' : 'full-access',
      connectionId: connection.id,
      market: spec.market,
      ...(spec.state === undefined || spec.state === 'unauthorized' || spec.state === 'unreachable' ? {} : { state: spec.state }),
      createdAt: now(),
      updatedAt: now(),
    });
    if (!parsed.ok) throw new ExchangeError('bad-args', parsed.message);
    const created = await options.runtime.createAccount(parsed.value, revision, credentials);
    return { id: created.value.id, revision: created.revision };
  }

  return {
    async list() {
      const { settings } = await readSettings();
      return { connections: settings.exchanges, settings, exchanges: options.exchanges.descriptors() };
    },

    async create(raw) {
      const adapter = options.exchanges.get(raw.exchange);
      if (adapter === undefined) {
        throw new ExchangeError('exchange-unknown', `exchange '${raw.exchange}' is not registered`);
      }
      const input = validate(adapter, raw);
      /*
       * 环境变量是默认值：用户可以不填 Key 直接连接（启动环境 / `.env` 里已有），
       * 表单里填的值优先。探针、落盘、派生账户都用合并后的这一份。
       */
      const ambient = await adapter.credentials?.read({ id: `probe-${input.mode}`, mode: input.mode })
        .catch(() => undefined);
      const credentials: Record<string, string> = { ...(ambient ?? {}), ...input.credentials };
      for (const field of adapter.credentialFields) {
        if (field.required === true && (credentials[field.key] ?? '') === '') {
          throw new ExchangeError('bad-args', `${adapter.id} requires ${field.key}`);
        }
      }
      const { store, settings } = await readSettings();
      const proxy = proxyOf(settings, input.proxy);
      const fetch = await egressFor(input.proxy, settings);
      const probe = await adapter.probe({ mode: input.mode, credentials, fetch, proxy, now });
      const capabilities = mergeCapabilities(adapter.capabilities, probe.capabilities);
      /*
       * 只看行情的 Key 是合法用法:行情端点是公开的,不需要账户权限。所以只要**任意
       * 一项能力**可用就落连接 —— 只有全部不可用时才算失败。
       */
      if (!capabilities.some((capability) => capability.available)) {
        throw new ExchangeError(
          'exchange-probe-failed',
          '这把 Key 的行情与账户端点都不可用。',
          { capabilities },
        );
      }

      const id = connectionIdOf(adapter.id, input.mode);
      const hint = credentialHintOf(adapter, credentials);
      const cards = adapter.cards({
        connectionId: id,
        label: input.label,
        mode: input.mode,
        capabilities,
        ...(probe.meta === undefined ? {} : { probeMeta: probe.meta }),
      });
      const sources: ExchangeSourceSettings[] = cards.sources.map((spec) => ({
        id: sourceIdOf(adapter.id, spec.market, id),
        label: spec.label,
        baseUrl: spec.baseUrl,
        enabled: true,
        proxy: input.proxy,
        connectionId: id,
        exchangeId: adapter.id,
        market: spec.market,
      }));
      const connection: ExchangeConnectionSettings = {
        id,
        exchangeId: adapter.id,
        exchangeLabel: adapter.label,
        mode: input.mode,
        label: input.label,
        createdAt: now(),
        updatedAt: now(),
        ...(hint === undefined ? {} : { credentialHint: hint }),
        proxy: input.proxy,
        capabilities,
        accountIds: cards.accounts.map((spec) => accountIdOf(id, spec.market)),
        sourceIds: sources.map((source) => source.id),
      };

      // 先建账户卡:设置写失败时它们能被补偿删除;反过来先写设置会留下一张指向
      // 不存在账户的卡。
      const created: string[] = [];
      let revision = (await options.runtime.accounts.read()).revision;
      try {
        await adapter.credentials?.write({ id, mode: input.mode }, credentials);
        for (const spec of cards.accounts) {
          const result = await createManagedAccount(connection, spec, credentials, revision);
          revision = result.revision;
          created.push(result.id);
        }
        await writeCards(store, settings, [...settings.exchanges, connection], [...settings.exchangeSources, ...sources]);
        return connection;
      } catch (error) {
        for (const accountId of created) {
          await options.runtime.removeAccount(accountId).catch(() => undefined);
        }
        if (adapter.credentials !== undefined) {
          await adapter.credentials.remove({ id, mode: input.mode }).catch(() => undefined);
        }
        throw error;
      }
    },

    async refresh(connectionId) {
      const { store, settings } = await readSettings();
      const connection = settings.exchanges.find((item) => item.id === connectionId);
      if (connection === undefined) throw new ExchangeError('exchange-not-found', 'exchange connection not found');
      const adapter = options.exchanges.get(connection.exchangeId);
      if (adapter === undefined) {
        throw new ExchangeError('exchange-unavailable', `exchange adapter '${connection.exchangeId}' is not registered`);
      }
      const requiresCredentials = adapter.credentialFields.some((field) => field.required === true);
      const secret = await adapter.credentials?.read({ id: connection.id, mode: connection.mode });
      const missingRequired = requiresCredentials
        && adapter.credentialFields.some((field) => field.required === true && (secret?.[field.key] ?? '').trim() === '');
      if (missingRequired) {
        throw new ExchangeError('exchange-secret-missing', 'connection credentials are missing');
      }
      // 不需要 Key 的交易所没有 secret；探针照样要能跑（空对象 = 没有可用的字段）。
      const credentials = secret ?? {};
      const fetch = await egressFor(connection.proxy, settings);
      const probe = await adapter.probe({
        mode: connection.mode,
        credentials,
        fetch,
        proxy: proxyOf(settings, connection.proxy),
        now,
      });
      const capabilities = mergeCapabilities(adapter.capabilities, probe.capabilities);
      const updated: ExchangeConnectionSettings = { ...connection, updatedAt: now(), capabilities };
      const cards = adapter.cards({
        connectionId: connection.id,
        label: connection.label,
        mode: connection.mode,
        capabilities,
        ...(probe.meta === undefined ? {} : { probeMeta: probe.meta }),
      });
      const accounts = await options.runtime.accounts.read();
      const nextConnections = settings.exchanges.map((item) => item.id === connection.id ? updated : item);
      const nextSources = [...settings.exchangeSources];
      let revision = accounts.revision;

      // 账户:可用的能力补齐卡片,已有卡同步状态与执行器 id。
      for (const spec of cards.accounts) {
        const accountId = accountIdOf(connection.id, spec.market);
        const existing = accounts.items.find((account) => account.id === accountId);
        if (existing === undefined) {
          const result = await createManagedAccount(updated, spec, credentials, revision);
          revision = result.revision;
          if (!updated.accountIds.includes(result.id)) {
            const index = nextConnections.findIndex((item) => item.id === connection.id);
            if (index !== -1) nextConnections[index] = { ...updated, accountIds: [...updated.accountIds, result.id] };
          }
        } else {
          /*
           * 执行器 id 也归适配器派生：provider 改名后，账户卡不重探测就会永远指向一个
           * 不再注册的 id（组合页只看到 executor-missing）。状态与 id 都变了只写一次。
           */
          const patch: Partial<TradingAccount> = {
            ...(spec.state === undefined || existing.state === spec.state ? {} : { state: spec.state }),
            ...(existing.executorId === spec.executorId ? {} : { executorId: spec.executorId }),
          };
          if (Object.keys(patch).length > 0) {
            const result = await options.runtime.updateAccount(accountId, patch);
            revision = result.revision;
          }
        }
      }

      // 数据源:可用的能力补齐卡片,已有卡同步 baseUrl/代理(配置仍不可手改)。
      const wanted: ExchangeSourceSettings[] = cards.sources.map((spec) => ({
        id: sourceIdOf(adapter.id, spec.market, connection.id),
        label: spec.label,
        baseUrl: spec.baseUrl,
        enabled: true,
        proxy: updated.proxy,
        connectionId: connection.id,
        exchangeId: adapter.id,
        market: spec.market,
      }));
      for (const source of wanted) {
        const index = nextSources.findIndex((item) => item.id === source.id);
        if (index === -1) nextSources.push(source);
        else nextSources[index] = {
          ...nextSources[index]!,
          baseUrl: source.baseUrl,
          proxy: source.proxy,
          label: source.label,
        };
      }
      const merged: ExchangeConnectionSettings = {
        ...(nextConnections.find((item) => item.id === connection.id) ?? updated),
        sourceIds: [...new Set([...updated.sourceIds, ...wanted.map((source) => source.id)])],
      };
      const finalConnections = nextConnections.map((item) => item.id === connection.id ? merged : item);
      await writeCards(store, settings, finalConnections, nextSources);
      return merged;
    },

    async remove(connectionId) {
      const { store, settings } = await readSettings();
      const connection = settings.exchanges.find((item) => item.id === connectionId);
      if (connection === undefined) throw new ExchangeError('exchange-not-found', 'exchange connection not found');
      const accounts = await options.runtime.accounts.read();
      for (const accountId of connection.accountIds) {
        if (!accounts.items.some((account) => account.id === accountId)) continue;
        // 有运行中的 Executor Session/持仓时 removeAccount 会抛;连接与卡都不动,用户先处理仓位。
        await options.runtime.removeAccount(accountId);
      }
      const adapter = options.exchanges.get(connection.exchangeId);
      if (adapter?.credentials !== undefined) {
        await adapter.credentials.remove({ id: connection.id, mode: connection.mode }).catch(() => undefined);
      }
      const nextConnections = settings.exchanges.filter((item) => item.id !== connection.id);
      const nextSources = settings.exchangeSources.filter((source) => source.connectionId !== connection.id);
      await writeCards(store, settings, nextConnections, nextSources);
      return { removed: true };
    },
  };
}

/** 一个账户状态是不是可用;UI 与测试共用。 */
export function accountStateUsable(state: TradingAccount['state']): boolean {
  return state === 'connected' || state === 'read-only';
}
