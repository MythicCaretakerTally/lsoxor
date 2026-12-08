// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * `ctx.execution 切面` 的注册表与适配器契约。
 *
 * 核心不内置任何交易所;实现由应用层插件注册(`integrations/dsh-invest-provider-*`)。
 * 注册表是**唯一**知道「怎么探针、
 * 怎么派生卡片、怎么把数据源变成 venue」的地方 —— 设置页看到的目录与 host 取数看到
 * 的 venue 都从同一份适配器投影出来,插件卸载后旧连接仍然画得出来(目录字段跟着
 * 连接落盘)。
 *
 * 与 `ctx.invest` 的分工:数据源注册表管「public venue」;这里管「由 API Key
 * 派生的、与账户绑定的那一层」。适配器自己决定用哪个 venue 工厂。
 *
 * @module dsh-invest/host/trading/exchange-registry
 */

import type { AccountState, ExecutionMode } from '../../shared/trading/index.ts';
import type {
  ExchangeCapabilityDescriptor,
  ExchangeCredentialField,
  ExchangeDescriptor,
} from '../../shared/exchanges.ts';
import type { ExchangeCapabilitySettings, ExchangeSourceSettings } from '../../shared/settings.ts';
import type { EgressFetch } from '../feed/egress.ts';
import type { Venue } from '../feed/venues.ts';
import type { ProviderCredentials } from './credentials.ts';

/** 一项能力的探针结论(适配器只回这里;目录字段由注册表补)。 */
export interface ExchangeProbeCapability {
  readonly id: string;
  readonly available: boolean;
  readonly state?: ExchangeCapabilitySettings['state'];
  readonly message?: string;
}

/** 探针输入。 */
export interface ExchangeProbeInput {
  readonly mode: 'live' | 'testnet';
  readonly credentials: Readonly<Record<string, string>>;
  /** 已按连接/全局代理选好的出站面。适配器自己签名与拼 URL。 */
  readonly fetch: EgressFetch;
  readonly proxy: Readonly<{ enabled: boolean; url: string }>;
  readonly now: () => number;
}

/** 探针结果;`meta` 只交给同一个适配器的 `cards()`,不落盘。 */
export interface ExchangeProbeResult {
  readonly capabilities: readonly ExchangeProbeCapability[];
  readonly meta?: unknown;
}

/** 一张派生账户卡。 */
export interface ExchangeAccountSpec {
  /** 稳定市场标识(`spot` / `perp` / 插件自己的)。 */
  readonly market: string;
  readonly label: string;
  readonly executorId: string;
  readonly state?: ExchangeCapabilitySettings['state'];
}

/** 一张派生数据源卡。 */
export interface ExchangeSourceSpec {
  readonly market: string;
  readonly label: string;
  readonly baseUrl: string;
}

/** `cards()` 的输入:能力结果 + 探针 meta。 */
export interface ExchangeCardsInput {
  readonly connectionId: string;
  readonly label: string;
  readonly mode: 'live' | 'testnet';
  readonly capabilities: readonly ExchangeCapabilitySettings[];
  readonly probeMeta?: unknown;
}

/**
 * 一个交易所适配器。
 *
 * 三条方法是**同一份事实的三种投影**:`probe` 问能力,`cards` 把能力折成卡片,
 * `venue` 把数据源卡折成 HostFeed 的 venue。适配器作者不需要知道设置文件或 HTTP 面。
 */
export interface ExchangeAdapter {
  /** 注册 id;连接与派生源都用它指回这里。 */
  readonly id: string;
  readonly label: string;
  readonly modes: readonly ('live' | 'testnet')[];
  /** 这个交易所会创建哪些执行器;交易账户页据此隐藏「手工连接」。 */
  readonly executorIds: readonly string[];
  readonly credentialFields: readonly ExchangeCredentialField[];
  /**
   * 这个适配器对应哪张全局 provider 配置卡（按模式）。
   *
   * 连接表单据此在「探针成功、默认 Key 还没配」时给一条建议；没有全局卡片的
   * provider 不填，提示就不出现。
   */
  readonly dataProviderIds?: Readonly<Partial<Record<'live' | 'testnet', string>>>;
  /**
   * 适配器自己的凭据读写面。
   *
   * 连接创建时核心把用户填的值交给它，刷新/删除时也由它读/删；核心不再保存
   * 任何交易所密钥。没有它 = 这家交易所不需要 Key（公开行情），或由适配器
   * 自己从环境解析。
   */
  readonly credentials?: ProviderCredentials;
  /** 能力目录;即使探针失败,界面也要能按目录逐项显示。 */
  readonly capabilities: readonly ExchangeCapabilityDescriptor[];
  /** 探一次能力。失败折进 capability,不要抛网络错误。 */
  probe(input: ExchangeProbeInput): Promise<ExchangeProbeResult>;
  /** 从能力结果派生账户/数据源卡(纯函数)。 */
  cards(input: ExchangeCardsInput): { readonly accounts: readonly ExchangeAccountSpec[]; readonly sources: readonly ExchangeSourceSpec[] };
  /** 把一条派生数据源设置变成 HostFeed 的 venue;不认识的源返回 undefined。 */
  venue(source: ExchangeSourceSettings): Venue | undefined;
}

/** 注册表面;插件通过 `ctx.execution 切面` 拿到它。 */
export interface InvestExchanges {
  register(adapter: ExchangeAdapter): () => void;
  get(id: string): ExchangeAdapter | undefined;
  list(): readonly ExchangeAdapter[];
  /** 可过 wire 的目录投影(设置页用)。 */
  descriptors(): readonly ExchangeDescriptor[];
  /** 一条派生数据源的 venue;适配器缺席时 undefined(该源不可取数)。 */
  venueFor(source: ExchangeSourceSettings): Venue | undefined;
  /** 注册表版本;HostFeed 的缓存签名读它。 */
  signature(): string;
}

/** 适配器 id 的形状。 */
const ADAPTER_ID = /^[a-z][a-z0-9_-]{0,31}$/;
/** 能力 id 的形状。 */
const CAPABILITY_ID = /^[a-z][a-z0-9-]{0,31}$/;
/** 市场标识:账户卡后缀与数据源 id 的一段,不允许连字符。 */
const MARKET_ID = /^[a-z][a-z0-9]{0,15}$/;

/** 描述一项目录能力;不合法时抛一句可读的话。 */
function checkCapability(capability: ExchangeCapabilityDescriptor): void {
  if (!CAPABILITY_ID.test(capability.id)) throw new Error(`exchange capability id is invalid: ${capability.id}`);
  if (!MARKET_ID.test(capability.market)) throw new Error(`exchange capability market is invalid: ${capability.market}`);
  if (capability.kind !== 'data' && capability.kind !== 'account') {
    throw new Error(`exchange capability '${capability.id}' must be data or account`);
  }
  if (capability.label.trim() === '') throw new Error(`exchange capability '${capability.id}' label is empty`);
}

/** 校验一个适配器;注册时一次说清哪里不对。 */
function checkAdapter(adapter: ExchangeAdapter): void {
  if (!ADAPTER_ID.test(adapter.id)) throw new Error(`exchange adapter id is invalid: ${adapter.id}`);
  if (adapter.label.trim() === '') throw new Error(`exchange adapter '${adapter.id}' label is empty`);
  if (adapter.modes.length === 0) throw new Error(`exchange adapter '${adapter.id}' declares no mode`);
  for (const mode of adapter.modes) {
    if (mode !== 'live' && mode !== 'testnet') throw new Error(`exchange adapter '${adapter.id}' has invalid mode: ${mode}`);
  }
  if (adapter.executorIds.length === 0) throw new Error(`exchange adapter '${adapter.id}' declares no executor`);
  const executorIds = new Set<string>();
  for (const executorId of adapter.executorIds) {
    if (executorId.trim() === '') throw new Error(`exchange adapter '${adapter.id}' has an empty executor id`);
    if (executorIds.has(executorId)) throw new Error(`exchange adapter '${adapter.id}' duplicate executor: ${executorId}`);
    executorIds.add(executorId);
  }
  const credentialKeys = new Set<string>();
  for (const field of adapter.credentialFields) {
    if (field.key.trim() === '') throw new Error(`exchange adapter '${adapter.id}' has an empty credential key`);
    if (credentialKeys.has(field.key)) throw new Error(`exchange adapter '${adapter.id}' duplicate credential: ${field.key}`);
    credentialKeys.add(field.key);
  }
  const capabilityIds = new Set<string>();
  for (const capability of adapter.capabilities) {
    checkCapability(capability);
    if (capabilityIds.has(capability.id)) throw new Error(`exchange adapter '${adapter.id}' duplicate capability: ${capability.id}`);
    capabilityIds.add(capability.id);
  }
}

/** 投影成可过 wire 的目录。 */
function descriptorOf(adapter: ExchangeAdapter): ExchangeDescriptor {
  return {
    id: adapter.id,
    label: adapter.label,
    modes: [...adapter.modes],
    executorIds: [...adapter.executorIds],
    credentialFields: adapter.credentialFields.map((field) => ({ ...field })),
    capabilities: adapter.capabilities.map((capability) => ({ ...capability })),
    ...(adapter.dataProviderIds === undefined ? {} : { dataProviderIds: { ...adapter.dataProviderIds } }),
  };
}

/**
 * 造一个交易所注册表。
 * @returns 空表。
 */
export function createExchangeRegistry(): InvestExchanges {
  const entries = new Map<string, ExchangeAdapter>();
  /** 单调递增;适配器增删都可能改变 venue 工厂,缓存签名必须跟着变。 */
  let revision = 0;

  return {
    register(adapter) {
      checkAdapter(adapter);
      if (entries.has(adapter.id)) throw new Error(`exchange adapter '${adapter.id}' already registered`);
      entries.set(adapter.id, adapter);
      revision += 1;
      return () => {
        if (entries.get(adapter.id) !== adapter) return;
        entries.delete(adapter.id);
        revision += 1;
      };
    },

    get: (id) => entries.get(id),

    list: () => [...entries.values()],

    descriptors: () => [...entries.values()].map(descriptorOf),

    venueFor(source) {
      const adapter = entries.get(source.exchangeId);
      return adapter === undefined ? undefined : adapter.venue(source);
    },

    signature: () => String(revision),
  };
}

/** 把目录能力与探针结果合并;结果里缺的目录字段由目录补上。 */
export function mergeCapabilities(
  catalog: readonly ExchangeCapabilityDescriptor[],
  result: readonly ExchangeProbeCapability[],
): ExchangeCapabilitySettings[] {
  const byId = new Map(catalog.map((capability) => [capability.id, capability]));
  return result.map((capability) => {
    const descriptor = byId.get(capability.id);
    return {
      id: capability.id,
      ...(descriptor === undefined ? {} : { label: descriptor.label, kind: descriptor.kind, market: descriptor.market }),
      available: capability.available,
      ...(capability.state === undefined ? {} : { state: capability.state }),
      ...(capability.message === undefined ? {} : { message: capability.message }),
    };
  });
}

/** 一个账户状态是不是「可用的账户能力」的结论。 */
export function usableAccountState(state: AccountState | undefined): boolean {
  return state === 'connected' || state === 'read-only';
}

/** 交易所模式是否在适配器支持范围内。 */
export function modeSupported(adapter: ExchangeAdapter, mode: ExecutionMode): mode is 'live' | 'testnet' {
  return (mode === 'live' || mode === 'testnet') && adapter.modes.includes(mode);
}
