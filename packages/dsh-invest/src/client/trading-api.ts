// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 交易页面的浏览器侧 HTTP 客户端。
 *
 * 与设置/文档客户端同一条纪律：会话头在调用时读，响应先证形状再使用，失败折成
 * 一句可读的 Error。这里不复制宿主的校验规则——账户/组合/Executor Session 的合法性由 host
 * 的 `parseAccount`/`parseStrategy`/`parseExecutorSession` 决定，客户端只负责把结果带回来。
 *
 * @module dsh-invest/client/trading-api
 */

import type { BacktestBar, BacktestCostEstimate, BacktestEngineInfo, BacktestExecutorSessionInput, BacktestExecutorSessionResult } from '../shared/backtest/engines.ts';
import type { SessionInstrument } from 'dsh-invest-executor-session-format';
import type { ExecutorSessionSummaryView } from 'dsh-invest-executor-api';
import type { CredentialField, ExecutionMode, OrderEntryType, OrderType, TimeInForce, CreateExecutorSessionExecution, Strategy, RiskRuleConfig, ReconcilePolicyConfig, StrategyFileEntry, StrategyFiles, TradingAccount, ExecutorSession } from '../shared/trading/index.ts';
import { normalizeSettings, type ExchangeCapabilitySettings, type ExchangeConnectionSettings, type InvestSettings, type ProviderProxySettings } from '../shared/settings.ts';
import { velaTimeframe } from '../shared/invest/timeframe.ts';
import type { ExchangeDescriptor } from '../shared/exchanges.ts';
import { withSessionHeader } from './session.ts';
import type { FetchInitLike, FetchLike, FetchResponseLike } from './shell.ts';

/** `/trading/state` 的形状。 */
export interface TradingState {
  readonly accounts: { readonly items: readonly TradingAccount[]; readonly revision: number };
  /**
   * per-Executor Session paper 账户（内部账）。它们不进入 `accounts`（账户列表），但 Executor Session 页面
   * 需要按 `execution.accountId` 找到它们来显示执行器/打开手动下单。
   */
  readonly paperAccounts?: readonly TradingAccount[];
  readonly strategies: { readonly items: readonly Strategy[]; readonly revision: number };
  /**
   * 每条策略的执行会话摘要（`strategy.executorSessionIds` 里那些 id 的行）。
   *
   * 策略列表用它折出会话行与状态；旧 host 不下发时页面退回 dataset 推送的列表。
   */
  readonly sessionSummaries?: readonly ExecutorSessionSummaryView[];
  /** 旧 runtime 的执行会话；只剩图表下单面板过渡期在用。 */
  readonly executorSessions: readonly ExecutorSession[];
}

/** 交易所 Key 探针失败时附带的四项能力(界面逐项显示)。 */
export interface ExchangeProbeDetails {
  readonly capabilities: readonly ExchangeCapabilitySettings[];
  readonly keyInfo?: {
    readonly ipRestrict?: boolean;
    readonly withdrawals?: boolean;
    readonly spotTrading?: boolean;
    readonly futuresTrading?: boolean;
  };
}

/** 建交易所连接的入参。 */
export interface CreateExchangeInput {
  /** 适配器 id(`ctx.execution 切面` 注册的 id)。 */
  readonly exchange: string;
  readonly mode: 'live' | 'testnet';
  readonly label?: string;
  /** 适配器声明的凭据字段;只写不读。 */
  readonly credentials: Readonly<Record<string, string>>;
  readonly proxy?: ProviderProxySettings;
}

/** 交易所目录 + 已连接快照。 */
export interface ExchangeList {
  readonly connections: readonly ExchangeConnectionSettings[];
  readonly exchanges: readonly ExchangeDescriptor[];
}

/** 宿主当前出口 IP 的探测结果。IPv4 与 IPv6 分开给：交易所的白名单按族填。 */
export interface EgressIp {
  /** 主地址：优先 IPv4；只有 IPv6 出口时就是它。 */
  readonly ip: string;
  readonly ipv4?: string;
  readonly ipv6?: string;
  readonly source?: string;
  readonly at?: number;
}

/** 探测出口 IP 时按哪条出站路径；缺省跟随全局代理。 */
export interface EgressIpQuery {
  readonly mode: 'global' | 'none' | 'custom';
  /** 仅 `mode === 'custom'`：这次连接会走的专用代理地址。 */
  readonly url?: string;
}

/** 创建账户的入参（与 host 的 parseAccount 对齐）。 */
export interface CreateAccountInput {
  readonly id: string;
  readonly label: string;
  readonly executorId: string;
  readonly mode: TutorialAccountMode;
  readonly balance?: number;
  readonly defaultRiskRuleId?: string;
  readonly leverage?: number;
  readonly marginMode?: 'cross' | 'isolated';
  /** 提供商协议声明的密钥；只写不读。 */
  readonly credentials?: Record<string, string>;
  readonly baseRevision?: number;
}

/** 账户模式。 */
export type TutorialAccountMode = 'paper' | 'testnet' | 'live';

/** 创建 Strategy 的入参。 */
export interface UpdateAccountInput {
  readonly label: string;
  readonly mode?: TradingAccount['mode'];
  readonly executorId?: string;
  readonly credentialRef?: TradingAccount['credentialRef'];
  readonly defaultRiskRuleId?: string;
  readonly leverage?: number;
  readonly marginMode?: 'cross' | 'isolated';
  /** 留空表示保持不变。 */
  readonly credentials?: Record<string, string>;
  readonly baseRevision: number;
}

/** 风控策略的可读快照；`label` 缺省时界面退回 id。 */
export interface RiskRuleInfo {
  readonly id: string;
  readonly version?: string;
  readonly label?: string;
  readonly description?: string;
  readonly builtin?: boolean;
  readonly requiresHuman?: boolean;
}

/** 目录搜索的一行:只取启动器需要的字段。 */
export interface SymbolSearchRow {
  readonly ticker: string;
  readonly venue: string;
  readonly name?: string;
  readonly market?: string;
  readonly assetClass?: string;
  readonly type?: string;
}

/** 目录搜索的入参;`venues` 就是所选执行器的行情场馆。 */
export interface SymbolSearchQuery {
  readonly venues: readonly string[];
  readonly q?: string;
  readonly cursor?: string;
  readonly limit?: number;
}

/** 一页目录搜索结果。 */
export interface SymbolSearchPage {
  readonly rows: readonly SymbolSearchRow[];
  readonly total: number;
  readonly nextCursor?: string;
}

/** 对账解决策略（与 risk rule 同形状；少了 requiresHuman）。 */
export interface ReconcilePolicyInfo {
  readonly id: string;
  readonly label?: string;
  readonly description?: string;
  readonly builtin?: boolean;
}

/** 创建 Strategy 的入参(description/tags/sourceIds 由 Task 5 的 schema 落盘)。 */
export interface CreateStrategyInput {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly description?: string;
  readonly tags?: readonly string[];
  readonly sourceIds?: readonly string[];
  /** 单选的风控规则 id;由创建向导的第 4 步写入。 */
  readonly riskRuleId?: string;
  readonly riskRuleConfig?: RiskRuleConfig;
  /** 单选的对账策略 id;缺省 `record`。 */
  readonly reconcilePolicyId?: string;
  readonly reconcilePolicyConfig?: ReconcilePolicyConfig;
  readonly baseRevision?: number;
}

/** 创建 Executor Session 的入参：执行目标是 tagged union，回测没有账户。 */
export interface CreateExecutorSessionInput {
  readonly strategyId: string;
  readonly name: string;
  readonly execution: CreateExecutorSessionExecution;
  readonly slug?: string;
  readonly riskRuleId?: string;
  /** 策略级硬上限;缺省时读策略声明。 */
  readonly riskRuleConfig?: RiskRuleConfig;
  readonly sourceId?: string;
  readonly sessionId?: string;
}

/** 执行器与它支持的模式。 */
export interface ExecutorInfo {
  readonly id: string;
  /** 新执行会话的 kind；旧 host 可能没有，调用方按 id 兜底。 */
  readonly kind?: string;
  readonly modes: readonly ExecutionMode[];
  /** 执行器声明的订单类型；旧 host 可能没有，消费方按 ['limit'] 兜底。 */
  readonly orderTypes?: readonly OrderType[];
  /** 人读下单类型；旧 host 回落到 orderTypes。 */
  readonly orderEntryTypes?: readonly OrderEntryType[];
  readonly timeInForces?: readonly TimeInForce[];
  readonly postOnly?: boolean;
  readonly credentialFields?: readonly CredentialField[];
  /** 现货还是衍生品；旧 host 没有这个字段时按现货处理。 */
  readonly market?: 'spot' | 'perp';
  /** 执行模式；paper 执行器用于给 Executor Session 选后端，不是可新建的账户。 */
  readonly mode?: ExecutionMode;
  /** 行情 venue（完整 id，例如 `eastmoney.sz.etf`）；旧 host 可能没有。 */
  readonly venue?: string;
  /** 湖的市场键（`spot`/`linear-usdt`/`inverse-btc`/`stock`…）；执行器自带，不是从 id 推的。 */
  readonly marketType?: string;
  /** 只读的数据周期（日线变体是 `1d`）。 */
  readonly timeframe?: string;
  /** 记账币（`USDT` / `BTC` / `CNY` / `HKD` / `USD`…）。 */
  readonly settleCurrency?: string;
  /** 账户性质；缺省按 `market` 推断。 */
  readonly accountKind?: 'cash' | 'margin' | 'derivative';
  /** 是否支持杠杆；缺省按 `market === 'perp'` 兜底。 */
  readonly supportsLeverage?: boolean;
  readonly maxLeverage?: number;
  readonly supportsShort?: boolean;
  readonly fees?: { readonly makerBps?: number; readonly takerBps?: number };
  readonly lotSize?: number;
  /** 结算周期（`0`=T+0 / `1`=T+1 / `2`=T+2）。 */
  readonly settlementDays?: number;
  /** 人读说明（双语）。 */
  readonly description?: { readonly zh: string; readonly en: string };
  /** 展示名（双语）；host 能解析时给出。 */
  readonly label?: { readonly zh: string; readonly en: string };
  /** 注册它的插件包名；与 `/sources` 的 `plugin` 对齐。 */
  readonly source?: string;
  /** 资产类别（etf/equity/…）。 */
  readonly assetClass?: string;
  /** 数据切面能提供的数据类型。 */
  readonly dataKinds?: readonly string[];
  /** 数据切面能提供的周期。 */
  readonly timeframes?: readonly string[];
  /** 标的规模。 */
  readonly symbols?: number;
  /** 数据覆盖率（0-100）。 */
  readonly coveragePct?: number;
}

/**
 * `/trading/executors` 的游标分页请求。
 *
 * `cursor` 是上一页最后一条执行器的 id（不透明字符串）；服务端返回 `hasNext` 与
 * `nextCursor`。不带 `limit` 时服务端仍返回全量（旧调用方兼容）。
 */
export interface ExecutorPageOptions {
  readonly cursor?: string;
  readonly limit?: number;
  readonly mode?: string;
  readonly venue?: string;
  readonly marketType?: string;
  readonly q?: string;
}

/** 一页执行器；`hasNext` 为 false 时 `nextCursor` 缺席。 */
export interface ExecutorPageInfo {
  readonly executors: readonly ExecutorInfo[];
  readonly hasNext: boolean;
  readonly nextCursor?: string;
}

/** 加触发器入参。 */

/** 策略信号脚本的读取结果:`configured:false` 是「还没有 signal.pine」,不是失败。 */
export type StrategySignalView =
  | { readonly configured: false }
  | {
    readonly configured: true;
    readonly path: string;
    readonly script: string;
    readonly config: { readonly timeframe: string; readonly plot: string };
  };

/** 交易客户端。 */
export interface TradingApi {
  readState(): Promise<TradingState>;
  listBacktestEngines?(): Promise<readonly BacktestEngineInfo[]>;
  /** 把一次回测落成执行会话；旧 host 没有这条路由时消费方回退到只读结果。 */
  createExecutorBacktest?(input: {
    readonly name: string;
    readonly strategyId?: string;
    readonly engineId: string;
    readonly initialCash: number;
    readonly finalEquity: number;
    readonly pnl: number;
    readonly pnlPct: number;
    readonly maxDrawdownPct: number;
    readonly instrument?: SessionInstrument;
    readonly trades?: readonly {
      readonly side: 'buy' | 'sell'; readonly time: number;
      readonly price: number; readonly qty: number; readonly fee: number;
    }[];
  }): Promise<{ readonly executorSessionId: string }>;
  /** 旧 host 没有这条估算路由;消费方要判 undefined(界面画 `—`,不要填 0)。 */
  estimateBacktest?(input: { sources: string[] }): Promise<BacktestCostEstimate>;
  runBacktest?(input: BacktestExecutorSessionInput): Promise<BacktestExecutorSessionResult>;
  /** 回测并落成 Executor Session;旧 host 没有这条路由时消费方退回 `runBacktest` 的临时结果。 */
  readBars?(input: { venue: string; ticker: string; timeframe: string; limit: number; from?: number; to?: number }): Promise<BacktestExecutorSessionInput['bars']>;
  readStrategyDocument?(strategyId: string): Promise<{ path: string; markdown: string }>;
  writeStrategyDocument?(strategyId: string, markdown: string): Promise<{ path: string; markdown: string }>;
  /**
   * 策略目录的真实清单;旧 host 没有这条路由时消费方退回已知两项。
   *
   * `strategyId` 就是策略 id(与 `readStrategyDocument` 同一个入参)。
   */
  readStrategyFiles?(strategyId: string): Promise<StrategyFiles>;
  /**
   * 策略的 Pine 信号脚本(`strategies/<slug>/signal.pine`)。
   *
   * 旧 host 没有这条路由时返回 undefined 的能力本身缺席,详情页据此说「当前宿主
   * 没有读取信号脚本的接口」,而不是画一份空脚本。
   */
  readStrategySignal?(strategyId: string): Promise<StrategySignalView>;
  /** 交易所 Key 连接(旧 host 没有这组方法;界面按 undefined 降级)。 */
  listExchanges?(): Promise<ExchangeList>;
  /**
   * 宿主当前出口 IP；申请交易所 API Key 时要填进 IP 白名单。
   *
   * 带上 `query` 就按这次连接的出站路径探测（不使用代理 / 专用代理），不带就是
   * 全局代理。旧 host 没有这条方法；消费方必须按 undefined 降级。
   */
  egressIp?(query?: EgressIpQuery): Promise<EgressIp>;
  /** 探针并建连接;失败时 Error 上带 `details.capabilities`。 */
  createExchange?(input: CreateExchangeInput): Promise<{ readonly connection: ExchangeConnectionSettings; readonly settings: InvestSettings; readonly exchanges: readonly ExchangeDescriptor[] }>;
  refreshExchange?(connectionId: string): Promise<{ readonly connection: ExchangeConnectionSettings; readonly settings: InvestSettings; readonly exchanges: readonly ExchangeDescriptor[] }>;
  removeExchange?(connectionId: string): Promise<{ readonly removed: boolean; readonly settings: InvestSettings; readonly exchanges: readonly ExchangeDescriptor[] }>;
  listRiskRules(): Promise<readonly RiskRuleInfo[]>;
  /**
   * 宿主目录的按需搜索（执行会话启动器在选标的时用）。
   *
   * 旧 host 没有这条路由时缺席:启动器据此说明「无法搜索标的」,不自己造一份目录。
   */
  searchSymbols?(query: SymbolSearchQuery): Promise<SymbolSearchPage>;
  listReconcilePolicies(): Promise<readonly ReconcilePolicyInfo[]>;
  createStrategy(input: CreateStrategyInput): Promise<unknown>;
  /** 删除一个还没有 Executor Session 的 Strategy;创建向导的回滚入口。旧 host 没有这条路由。 */
  deleteStrategy?(strategyId: string, baseRevision: number): Promise<unknown>;
  attachStrategy(strategyId: string, sessionId: string): Promise<unknown>;
  detachStrategy(strategyId: string): Promise<unknown>;
  listExecutors(): Promise<readonly ExecutorInfo[]>;
  /** 游标分页；旧 host 没有它时调用方退回 `listExecutors()`。 */
  listExecutorsPage?(options?: ExecutorPageOptions): Promise<ExecutorPageInfo>;
}

/** 构造参数。 */
export interface TradingApiOptions {
  /** 注入的 transport；缺省用全局 fetch。 */
  readonly fetchImpl?: FetchLike;
  /** 单次请求时限。 */
  readonly timeoutMs?: number;
}

/** JSON 对象收窄。 */
function recordOf(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

/** 从响应里读 JSON；非 JSON 回 null。 */
async function jsonOf(response: FetchResponseLike): Promise<Record<string, unknown> | null> {
  try {
    return recordOf(await response.json());
  } catch {
    return null;
  }
}

/** 响应里的错误句。 */
function messageOf(body: Record<string, unknown> | null): string | undefined {
  return typeof body?.['message'] === 'string' ? body['message'] : undefined;
}

/** 交易所写回设置后,从响应里取宿主规整过的那一份。 */
function settingsOf(body: Record<string, unknown>): InvestSettings {
  const settings = body['settings'];
  if (typeof settings !== 'object' || settings === null || Array.isArray(settings)) {
    throw new Error('交易所响应形状不符:缺 settings 对象。');
  }
  return normalizeSettings(settings);
}

/** 证一项能力;缺 id/available 的项直接丢掉。 */
function capabilityOf(value: unknown): ExchangeCapabilitySettings | undefined {
  const item = recordOf(value);
  if (item === null || typeof item['id'] !== 'string' || typeof item['available'] !== 'boolean') return undefined;
  return {
    id: item['id'],
    ...(typeof item['label'] === 'string' ? { label: item['label'] } : {}),
    ...(item['kind'] === 'data' || item['kind'] === 'account' ? { kind: item['kind'] } : {}),
    ...(typeof item['market'] === 'string' ? { market: item['market'] } : {}),
    available: item['available'],
    ...(typeof item['state'] === 'string' ? { state: item['state'] as ExchangeCapabilitySettings['state'] } : {}),
    ...(typeof item['message'] === 'string' ? { message: item['message'] } : {}),
  };
}

/** 证一个交易所连接形状。缺关键字段时抛形状错误,不猜。 */
function exchangeOf(value: unknown): ExchangeConnectionSettings {
  const entry = recordOf(value);
  if (entry === null || typeof entry['id'] !== 'string' || typeof entry['label'] !== 'string'
    || (entry['mode'] !== 'live' && entry['mode'] !== 'testnet')
    || !Array.isArray(entry['capabilities'])
    || !Array.isArray(entry['accountIds']) || !Array.isArray(entry['sourceIds'])) {
    throw new Error('交易所连接响应形状不符。');
  }
  const exchangeId = typeof entry['exchangeId'] === 'string'
    ? entry['exchangeId']
    : typeof entry['exchange'] === 'string' ? entry['exchange'] : '';
  if (exchangeId === '') throw new Error('交易所连接响应缺 exchangeId。');
  const proxy = recordOf(entry['proxy']);
  const capabilities = entry['capabilities']
    .map(capabilityOf)
    .filter((capability): capability is ExchangeCapabilitySettings => capability !== undefined);
  return {
    id: entry['id'],
    exchangeId,
    ...(typeof entry['exchangeLabel'] === 'string' ? { exchangeLabel: entry['exchangeLabel'] } : {}),
    mode: entry['mode'],
    label: entry['label'],
    createdAt: typeof entry['createdAt'] === 'number' ? entry['createdAt'] : 0,
    updatedAt: typeof entry['updatedAt'] === 'number' ? entry['updatedAt'] : 0,
    ...(typeof entry['credentialHint'] === 'string'
      ? { credentialHint: entry['credentialHint'] }
      : typeof entry['apiKeyHint'] === 'string' ? { credentialHint: entry['apiKeyHint'] } : {}),
    proxy: proxy !== null
      ? {
        mode: proxy['mode'] === 'none' || proxy['mode'] === 'custom' ? proxy['mode'] as ProviderProxySettings['mode'] : 'global',
        url: typeof proxy['url'] === 'string' ? proxy['url'] : '',
      }
      : { mode: 'global', url: '' },
    capabilities,
    accountIds: entry['accountIds'].filter((id): id is string => typeof id === 'string'),
    sourceIds: entry['sourceIds'].filter((id): id is string => typeof id === 'string'),
  };
}

/** 证一个交易所目录项;坏项返回 undefined,由调用方丢掉。 */
function exchangeDescriptorOf(value: unknown): ExchangeDescriptor | undefined {
  const entry = recordOf(value);
  if (entry === null || typeof entry['id'] !== 'string' || typeof entry['label'] !== 'string'
    || !Array.isArray(entry['modes']) || !Array.isArray(entry['credentialFields']) || !Array.isArray(entry['capabilities'])) {
    return undefined;
  }
  const modes = entry['modes'].filter((mode): mode is 'live' | 'testnet' => mode === 'live' || mode === 'testnet');
  if (modes.length === 0) return undefined;
  const credentialFields = entry['credentialFields'].flatMap((field) => {
    const item = recordOf(field);
    if (item === null || typeof item['key'] !== 'string' || typeof item['label'] !== 'string') return [];
    return [{
      key: item['key'],
      label: item['label'],
      ...(item['secret'] === true ? { secret: true } : {}),
      ...(item['required'] === true ? { required: true } : {}),
      ...(typeof item['placeholder'] === 'string' ? { placeholder: item['placeholder'] } : {}),
      ...(typeof item['env'] === 'string' ? { env: item['env'] } : {}),
      ...(item['multiline'] === true ? { multiline: true } : {}),
    }];
  });
  const capabilities = entry['capabilities'].flatMap((capability) => {
    const item = recordOf(capability);
    if (item === null || typeof item['id'] !== 'string' || typeof item['label'] !== 'string'
      || (item['kind'] !== 'data' && item['kind'] !== 'account') || typeof item['market'] !== 'string') return [];
    return [{ id: item['id'], label: item['label'], kind: item['kind'] as 'data' | 'account', market: item['market'] }];
  });
  const executorIds = Array.isArray(entry['executorIds'])
    ? entry['executorIds'].filter((id): id is string => typeof id === 'string')
    : [];
  return { id: entry['id'], label: entry['label'], modes, executorIds, credentialFields, capabilities };
}

/**
 * 造一个交易 HTTP 客户端。
 * @param options - transport 与时限。
 * @returns 客户端。
 */
/** 取响应里的执行器数组；坏项丢掉，不猜。 */
function executorsOf(body: Record<string, unknown>): readonly ExecutorInfo[] {
  const rows = Array.isArray(body['executors']) ? body['executors'] : [];
  return rows.filter((entry): entry is ExecutorInfo => typeof entry === 'object' && entry !== null
    && typeof (entry as { id?: unknown }).id === 'string' && Array.isArray((entry as { modes?: unknown }).modes));
}

export function createTradingApi(options: TradingApiOptions = {}): TradingApi {
  const doFetch: FetchLike = options.fetchImpl ?? ((input, init) => fetch(input, init) as Promise<FetchResponseLike>);
  const timeoutMs = options.timeoutMs ?? 10_000;

  async function request(path: string, init: FetchInitLike = {}, limitMs = timeoutMs): Promise<Record<string, unknown>> {
    const response = await doFetch(`/dsh-invest/trading${path}`, {
      ...init,
      headers: { ...withSessionHeader(), ...(init.headers ?? {}) },
      signal: AbortSignal.timeout(limitMs),
    });
    const body = await jsonOf(response);
    if (!response.ok) {
      const error = new Error(messageOf(body) ?? `交易请求失败(HTTP ${response.status})`) as Error & {
        code?: string;
        details?: ExchangeProbeDetails;
      };
      // 失败码比 message 稳定:message 常是人类句子,界面按 code 才能给出可操作提示。
      const code = body?.['code'];
      if (typeof code === 'string' && code !== '') error.code = code;
      // 探针失败的四项能力跟着错误一起回来;没有它,界面只能显示一句「失败」。
      const details = recordOf(body?.['details']);
      if (details !== null && Array.isArray(details['capabilities'])) {
        error.details = details as unknown as ExchangeProbeDetails;
      }
      throw error;
    }
    if (body === null) throw new Error('交易响应不是 JSON 对象。');
    return body;
  }

  const post = (path: string, value: unknown, limitMs = timeoutMs): Promise<Record<string, unknown>> => request(path, {
    method: 'POST',
    body: JSON.stringify(value),
    headers: { 'content-type': 'application/json' },
  }, limitMs);

  function sessionOf(body: Record<string, unknown>): ExecutorSession {
    const executorSession = recordOf(body['executorSession']);
    // 执行目标是 Executor Session 的身份之一:没有它,界面无法说出这条 Executor Session 用的是谁的钱。
    const execution = executorSession === null ? null : recordOf(executorSession['execution']);
    const kinds = ['backtest', 'paper', 'testnet', 'live'];
    if (executorSession === null || typeof executorSession['id'] !== 'string' || typeof executorSession['strategyId'] !== 'string' || execution === null
      || typeof execution['kind'] !== 'string' || !kinds.includes(execution['kind'])) {
      throw new Error('交易响应缺执行会话。');
    }
    return executorSession as unknown as ExecutorSession;
  }

  return {
    async readState() {
      const body = await request('/state');
      const accounts = recordOf(body['accounts']);
      const strategies = recordOf(body['strategies']);
      if (accounts === null || strategies === null) {
        throw new Error('交易状态响应形状不符。');
      }
      return body as unknown as TradingState;
    },


    async listExchanges() {
      const body = await request('/exchanges');
      if (!Array.isArray(body['connections']) || !Array.isArray(body['exchanges'])) {
        throw new Error('交易所响应形状不符。');
      }
      return {
        connections: body['connections'].map(exchangeOf),
        exchanges: body['exchanges']
          .map(exchangeDescriptorOf)
          .filter((descriptor): descriptor is ExchangeDescriptor => descriptor !== undefined),
      };
    },

    async egressIp(query) {
      /*
       * 全局代理走 GET（旧 host 也有这条），只有「不使用 / 专用代理」才需要 POST。
       * 专用代理地址可能带凭据，所以走 body 而不是 query string。
       */
      const body = query === undefined || query.mode === 'global'
        ? await request('/egress-ip', {}, 20_000)
        : await post('/egress-ip', { proxy: query.mode === 'custom' ? { mode: query.mode, url: query.url ?? '' } : { mode: query.mode } }, 20_000);
      const ip = typeof body['ip'] === 'string' ? body['ip'].trim() : '';
      // 空 IP 不能当成成功:白名单填进去的是交易所永远不放行的地址。
      if (ip === '') throw new Error('出口 IP 响应不完整。');
      const addressOf = (value: unknown): string | undefined => {
        const text = typeof value === 'string' ? value.trim() : '';
        return text === '' ? undefined : text;
      };
      const ipv4 = addressOf(body['ipv4']);
      const ipv6 = addressOf(body['ipv6']);
      return {
        ip,
        ...(ipv4 === undefined ? {} : { ipv4 }),
        ...(ipv6 === undefined ? {} : { ipv6 }),
        ...(typeof body['source'] === 'string' ? { source: body['source'] } : {}),
        ...(typeof body['at'] === 'number' ? { at: body['at'] } : {}),
      };
    },

    async createExchange(input) {
      // 探针要打多个端点(含慢代理/交易所限速),不能套用 10 秒的普通请求时限。
      const body = await post('/exchanges', input, 60_000);
      return {
        connection: exchangeOf(body['connection']),
        settings: settingsOf(body),
        exchanges: Array.isArray(body['exchanges'])
          ? body['exchanges'].map(exchangeDescriptorOf).filter((descriptor): descriptor is ExchangeDescriptor => descriptor !== undefined)
          : [],
      };
    },

    async refreshExchange(connectionId) {
      const body = await post(`/exchanges/${encodeURIComponent(connectionId)}/refresh`, {}, 60_000);
      return {
        connection: exchangeOf(body['connection']),
        settings: settingsOf(body),
        exchanges: Array.isArray(body['exchanges'])
          ? body['exchanges'].map(exchangeDescriptorOf).filter((descriptor): descriptor is ExchangeDescriptor => descriptor !== undefined)
          : [],
      };
    },

    async removeExchange(connectionId) {
      const body = await request(`/exchanges/${encodeURIComponent(connectionId)}`, { method: 'DELETE' });
      return {
        removed: body['removed'] === true,
        settings: settingsOf(body),
        exchanges: Array.isArray(body['exchanges'])
          ? body['exchanges'].map(exchangeDescriptorOf).filter((descriptor): descriptor is ExchangeDescriptor => descriptor !== undefined)
          : [],
      };
    },


    async listBacktestEngines() {
      const body = await request('/backtest-engines');
      if (!Array.isArray(body['engines'])) throw new Error('回测引擎响应形状不符。');
      return body['engines'] as BacktestEngineInfo[];
    },

    async estimateBacktest(input) {
      const body = await request('/backtest/estimate', {
        method: 'POST', body: JSON.stringify(input), headers: { 'content-type': 'application/json' },
      });
      const estimate = recordOf(body['estimate']);
      // 缺数字的估算不能按 0 用:那会把「算不出来」说成「没有成本」。
      if (estimate === null || typeof estimate['feeBps'] !== 'number' || typeof estimate['slippageBps'] !== 'number') {
        throw new Error('回测估算响应形状不符。');
      }
      return estimate as unknown as BacktestCostEstimate;
    },

    async runBacktest(input) {
      const body = await request('/backtest/run', {
        method: 'POST', body: JSON.stringify(input), headers: { 'content-type': 'application/json' },
      });
      if (typeof body['result'] !== 'object' || body['result'] === null) throw new Error('回测响应形状不符。');
      return body['result'] as BacktestExecutorSessionResult;
    },

    async createExecutorBacktest(input) {
      const response = await doFetch('/dsh-invest/executor-sessions/backtest', {
        method: 'POST',
        headers: { ...withSessionHeader(), 'content-type': 'application/json' },
        body: JSON.stringify(input),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const body = await jsonOf(response);
      if (!response.ok) throw new Error(messageOf(body) ?? `回测会话创建失败(HTTP ${response.status})`);
      const executorSessionId = body?.['executorSessionId'];
      if (typeof executorSessionId !== 'string' || executorSessionId === '') throw new Error('回测会话响应缺 executorSessionId。');
      return { executorSessionId };
    },

    async readBars(input) {
      /*
       * `observe=0`:这条读取只服务回测。默认请求会把最后一根 K 线的收盘价喂给交易
       * 运行时(更新标记、触发保护单与触发器),而回放一段历史价格去驱动实盘是错的。
       */
      const timeframe = velaTimeframe(input.timeframe);
      if (timeframe === undefined) throw new Error(`周期不合法:${input.timeframe}`);
      const query = new URLSearchParams({ ticker: input.ticker, timeframe, limit: String(input.limit), observe: '0' });
      // 回测的时间范围是绝对时刻(epoch ms);不传就由行情层用它自己的默认窗口。
      if (input.from !== undefined) query.set('from', String(input.from));
      if (input.to !== undefined) query.set('to', String(input.to));
      const response = await doFetch(`/dsh-invest/data/${encodeURIComponent(input.venue)}/bars?${query.toString()}`, { headers: withSessionHeader(), signal: AbortSignal.timeout(timeoutMs) });
      const body = await jsonOf(response);
      if (!response.ok) throw new Error(messageOf(body) ?? `行情请求失败(HTTP ${response.status})`);
      if (body === null || !Array.isArray(body['bars'])) throw new Error('行情响应形状不符。');
      return body['bars'] as BacktestExecutorSessionInput['bars'];
    },

    async readStrategyDocument(strategyId) {
      const body = await request(`/strategies/${encodeURIComponent(strategyId)}/document`);
      if (typeof body['path'] !== 'string' || typeof body['markdown'] !== 'string') throw new Error('策略文档响应形状不符。');
      return { path: body['path'], markdown: body['markdown'] };
    },

    writeStrategyDocument(strategyId, markdown) {
      return request(`/strategies/${encodeURIComponent(strategyId)}/document`, {
        method: 'PUT', body: JSON.stringify({ markdown }), headers: { 'content-type': 'application/json' },
      }) as Promise<{ path: string; markdown: string }>;
    },

    async readStrategySignal(strategyId) {
      const body = await request(`/strategies/${encodeURIComponent(strategyId)}/signal`);
      if (typeof body['configured'] !== 'boolean') throw new Error('策略信号脚本响应形状不符。');
      if (!body['configured']) return { configured: false };
      if (typeof body['path'] !== 'string' || typeof body['script'] !== 'string') {
        throw new Error('策略信号脚本响应形状不符。');
      }
      const config = recordOf(body['config']);
      return {
        configured: true,
        path: body['path'],
        script: body['script'],
        config: {
          timeframe: typeof config?.['timeframe'] === 'string' ? config['timeframe'] : '1',
          plot: typeof config?.['plot'] === 'string' ? config['plot'] : 'signal',
        },
      };
    },

    async readStrategyFiles(strategyId) {
      const body = await request(`/strategies/${encodeURIComponent(strategyId)}/files`);
      if (typeof body['path'] !== 'string' || !Array.isArray(body['files'])) throw new Error('策略文件响应形状不符。');
      // 逐项证形状:少 name/kind 的行不是文件行,丢掉而不是猜。
      const files = body['files'].filter((entry): entry is StrategyFileEntry => {
        const file = recordOf(entry);
        return file !== null
          && typeof file['name'] === 'string'
          && (file['kind'] === 'file' || file['kind'] === 'directory')
          && typeof file['size'] === 'number'
          && typeof file['updatedAt'] === 'number'
          && (file['entries'] === undefined || typeof file['entries'] === 'number');
      });
      return { path: body['path'], files };
    },

















    createStrategy(input) {
      return post('/strategies', input);
    },

    deleteStrategy(strategyId, baseRevision) {
      // DELETE 用 query 带 revision:body 在部分代理/客户端里会被丢掉。
      return request(`/strategies/${encodeURIComponent(strategyId)}?baseRevision=${baseRevision}`, { method: 'DELETE' });
    },

    attachStrategy(strategyId, sessionId) {
      return post(`/strategies/${encodeURIComponent(strategyId)}/attach`, { sessionId });
    },

    detachStrategy(strategyId) {
      return post(`/strategies/${encodeURIComponent(strategyId)}/detach`, {});
    },










    async listRiskRules() {
      const body = await request('/risk-rules');
      const rules = Array.isArray(body['rules']) ? body['rules'] : [];
      return rules.flatMap((entry): RiskRuleInfo[] => {
        if (typeof entry !== 'object' || entry === null) return [];
        const value = entry as Record<string, unknown>;
        if (typeof value['id'] !== 'string' || value['id'] === '') return [];
        return [{
          id: value['id'],
          ...(typeof value['version'] === 'string' ? { version: value['version'] } : {}),
          ...(typeof value['label'] === 'string' ? { label: value['label'] } : {}),
          ...(typeof value['description'] === 'string' ? { description: value['description'] } : {}),
          ...(value['builtin'] === true ? { builtin: true } : {}),
          ...(typeof value['requiresHuman'] === 'boolean' ? { requiresHuman: value['requiresHuman'] } : {}),
        }];
      });
    },

    async searchSymbols(query) {
      // 目录在 /dsh-invest/catalog 而不是 /trading 前缀下,所以不用 request()。
      const params = new URLSearchParams({
        venues: query.venues.join(','),
        limit: String(Math.min(200, Math.max(1, query.limit ?? 50))),
      });
      if (query.q !== undefined && query.q.trim() !== '') params.set('q', query.q.trim());
      if (query.cursor !== undefined) params.set('cursor', query.cursor);
      const response = await doFetch(`/dsh-invest/catalog/search?${params.toString()}`, {
        headers: withSessionHeader(),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const body = await jsonOf(response);
      if (!response.ok) throw new Error(messageOf(body) ?? `目录搜索失败(HTTP ${response.status})`);
      if (body === null) throw new Error('目录搜索响应不是 JSON 对象。');
      const raw = Array.isArray(body['rows'])
        ? body['rows']
        : (Array.isArray(body['symbols']) ? body['symbols'] : []);
      const rows = raw.flatMap((entry): SymbolSearchRow[] => {
        const row = recordOf(entry);
        if (row === null || typeof row['ticker'] !== 'string' || row['ticker'] === '') return [];
        const venue = typeof row['venue'] === 'string' ? row['venue'] : query.venues[0] ?? '';
        return [{
          ticker: row['ticker'],
          venue,
          ...(typeof row['name'] === 'string' && row['name'] !== '' ? { name: row['name'] } : {}),
          ...(typeof row['market'] === 'string' && row['market'] !== '' ? { market: row['market'] } : {}),
          ...(typeof row['assetClass'] === 'string' && row['assetClass'] !== '' ? { assetClass: row['assetClass'] } : {}),
          ...(typeof row['type'] === 'string' && row['type'] !== '' ? { type: row['type'] } : {}),
        }];
      });
      const total = typeof body['total'] === 'number' ? body['total'] : rows.length;
      const nextCursor = typeof body['nextCursor'] === 'string' && body['nextCursor'] !== '' ? body['nextCursor'] : undefined;
      return { rows, total, ...(nextCursor === undefined ? {} : { nextCursor }) };
    },

    async listReconcilePolicies() {
      const body = await request('/reconcile-policies');
      const policies = Array.isArray(body['policies']) ? body['policies'] : [];
      return policies.flatMap((entry): ReconcilePolicyInfo[] => {
        if (typeof entry !== 'object' || entry === null) return [];
        const value = entry as Record<string, unknown>;
        if (typeof value['id'] !== 'string' || value['id'] === '') return [];
        return [{
          id: value['id'],
          ...(typeof value['label'] === 'string' ? { label: value['label'] } : {}),
          ...(typeof value['description'] === 'string' ? { description: value['description'] } : {}),
          ...(value['builtin'] === true ? { builtin: true } : {}),
        }];
      });
    },

    async listExecutors() {
      return executorsOf(await request('/executors'));
    },

    async listExecutorsPage(options: ExecutorPageOptions = {}) {
      const query = new URLSearchParams();
      if (options.cursor !== undefined && options.cursor !== '') query.set('cursor', options.cursor);
      if (options.limit !== undefined) query.set('limit', String(options.limit));
      if (options.mode !== undefined && options.mode !== '') query.set('mode', options.mode);
      if (options.venue !== undefined && options.venue !== '') query.set('venue', options.venue);
      if (options.marketType !== undefined && options.marketType !== '') query.set('marketType', options.marketType);
      if (options.q !== undefined && options.q !== '') query.set('q', options.q);
      const body = await request(`/executors${query.size === 0 ? '' : `?${query.toString()}`}`);
      const hasNext = body['hasNext'] === true;
      const nextCursor = typeof body['nextCursor'] === 'string' && body['nextCursor'] !== '' ? body['nextCursor'] : undefined;
      return { executors: executorsOf(body), hasNext, ...(nextCursor === undefined ? {} : { nextCursor }) };
    },











  };
}
