// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 行情四 kind：`bars` / `orderbook` / `ticker` / `trades` 的规划器。
 *
 * 四个 kind 共享 95% 的映射（key 归一 → `StreamRequest` → `InvestHub.subscribe`），
 * 差别只在 `channel` 与默认投递语义，所以放在一个文件里而不是四个几乎一样的文件。
 * 名字与既有的 `StreamChannel`（`shared/invest/stream.ts:17`）逐字对齐。
 *
 * 这一层不碰 socket、不碰引用计数：身份与宽限在 broker，上游连接在 Hub。
 *
 * @module dsh-invest/host/mux/kinds/market
 */

import { contractIdentity, contractOf } from '../../../shared/invest/contract.ts';
import { canonicalTimeframe } from '../../../shared/market/time.ts';
import {
  MARKET_FAMILIES,
  type ContractSpec,
  type MarketFamily,
} from '../../../shared/invest/identity.ts';
import type { StreamChannel, StreamRequest, StreamSpec } from '../../../shared/invest/stream.ts';
import type { KindInfo } from '../../../shared/mux/wire.ts';
import type { InvestHub } from '../../invest/hub/index.ts';
import type { MuxPlanner } from '../broker.ts';
import type { MuxSink } from '../server.ts';
import { resolveWorkspace } from './workspace.ts';

/**
 * 本文件负责的行情 kind。
 *
 * 前四个（bars/orderbook/ticker/trades）有浏览器消费者（图表、执行页盘口、详情）；
 * 后四个（markPrice/fundingRate/liquidations/bidsAsks）**宿主已能服务、界面还没接**——
 * 它们是给「标记价 / 资金费率 / 强平 / 买卖档」面板预留的，`next.html` 的 W2 只要求前四个，
 * 所以 E1 把整张目录钉住时也一并列出了它们：改目录要连 E1 一起改。
 */
export const MARKET_KIND_IDS = [
  'bars', 'orderbook', 'ticker', 'trades',
  'markPrice', 'fundingRate', 'liquidations', 'bidsAsks',
] as const;

/** 行情 kind。 */
export type MarketKindId = (typeof MARKET_KIND_IDS)[number];

/** 目录项：`key: 'structured'`，投递语义与既有 `StreamChannel` 的默认一致。 */
export const MARKET_KIND_INFOS: readonly KindInfo[] = [
  { id: 'bars', title: { zh: 'K 线', en: 'Bars' }, key: 'structured', delivery: 'journal', version: 1 },
  { id: 'orderbook', title: { zh: '盘口', en: 'Order book' }, key: 'structured', delivery: 'latest', version: 1 },
  { id: 'ticker', title: { zh: '报价', en: 'Ticker' }, key: 'structured', delivery: 'latest', version: 1 },
  { id: 'trades', title: { zh: '成交', en: 'Trades' }, key: 'structured', delivery: 'journal', version: 1 },
  { id: 'markPrice', title: { zh: '标记价', en: 'Mark price' }, key: 'structured', delivery: 'latest', version: 1 },
  { id: 'fundingRate', title: { zh: '资金费率', en: 'Funding rate' }, key: 'structured', delivery: 'latest', version: 1 },
  { id: 'liquidations', title: { zh: '强平', en: 'Liquidations' }, key: 'structured', delivery: 'journal', version: 1 },
  { id: 'bidsAsks', title: { zh: '买卖档', en: 'Bid/ask' }, key: 'structured', delivery: 'latest', version: 1 },
];

/** 归一后的行情 key。 */
export interface MarketKey {
  readonly venue: string;
  readonly symbol: string;
  readonly timeframe: string;
  readonly family: MarketFamily;
  readonly contract?: ContractSpec;
  readonly session?: 'regular' | 'extended';
  readonly depth?: number;
  readonly limit?: number;
}

/** 构造参数。 */
export interface MarketPlannerOptions {
  readonly hub: InvestHub;
  /** 把浏览器会话翻成工作区；拿不到时按「无工作区」处理。 */
  readonly workspaceOf?: (sessionId?: string) => Promise<string | undefined> | string | undefined;
  /**
   * 客户端没给 `family` 时按 venue 声明的缺省市场补。
   *
   * 没声明市场的 venue 由这里返回 undefined，归一时按 `bad-args` 拒掉，
   * 不拿 `spot` 冒充。
   */
  readonly familyOf?: (venue: string) => MarketFamily | undefined;
}

/** 造一个 `bad-args` 错误：server 会把它折成一条 `err(bad-args)`。 */
function badArgs(message: string): never {
  throw Object.assign(new Error(message), { code: 'bad-args' });
}

/** 读一个非空字符串字段。 */
function text(value: unknown, name: string): string {
  if (typeof value !== 'string' || value.trim() === '') badArgs(`${name} 必须是非空字符串`);
  return value.trim();
}

/** 读一个可选正整数。 */
function positiveInt(value: unknown, name: string): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    badArgs(`${name} 必须是正整数`);
  }
  return value;
}

/**
 * 归一行情订阅的 key。
 * @param raw - 客户端给的原始值。
 * @returns 规整后的 key；非法时抛 `bad-args`。
 */
export function normalizeMarketKey(
  raw: unknown,
  familyOf?: (venue: string) => MarketFamily | undefined,
): MarketKey {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) badArgs('key 必须是对象');
  const row = raw as Record<string, unknown>;
  const venue = text(row['venue'], 'venue');
  const symbol = text(row['symbol'], 'symbol');
  const rawTimeframe = text(row['timeframe'], 'timeframe');
  const timeframe = canonicalTimeframe(rawTimeframe);
  if (timeframe === undefined) badArgs(`timeframe 不是合法的契约周期:${rawTimeframe}`);
  const familyValue = row['family'];
  let family: MarketFamily;
  if (familyValue === undefined) {
    const declared = familyOf?.(venue);
    if (declared === undefined) badArgs(`venue ${venue} 没有声明市场，family 必填`);
    family = declared;
  } else if ((MARKET_FAMILIES as readonly unknown[]).includes(familyValue)) {
    family = familyValue as MarketFamily;
  } else {
    badArgs(`family 只能是 ${MARKET_FAMILIES.join(' / ')}`);
  }
  const contract = contractOf(row['contract'], family);
  if (contract === null) badArgs('contract 需要 margin/settle，可选 expiry/strike/right');
  /*
   * 合约家族必须带 contract：否则 `marketKey` 会在 Hub 里抛一个没有错误码的
   * TypeError，浏览器只看到「订阅失败」。在 key 归一时就拒掉，错误才是可读的。
   */
  if (contract === undefined && (family === 'perp' || family === 'future' || family === 'option')) {
    badArgs(`${family} 需要 contract(margin/settle，future 还要 expiry)`);
  }
  const sessionValue = row['session'];
  if (sessionValue !== undefined && sessionValue !== 'regular' && sessionValue !== 'extended') {
    badArgs('session 只能是 regular 或 extended');
  }
  const depth = positiveInt(row['depth'], 'depth');
  const limit = positiveInt(row['limit'], 'limit');
  return {
    venue,
    symbol,
    timeframe,
    family,
    ...(contract === undefined ? {} : { contract }),
    ...(sessionValue === undefined ? {} : { session: sessionValue as 'regular' | 'extended' }),
    ...(depth === undefined ? {} : { depth }),
    ...(limit === undefined ? {} : { limit }),
  };
}

/**
 * 一条订阅的身份。
 *
 * 只含会改变数据的字段：kind、工作区、venue/symbol/timeframe、market family、
 * 合约、时段、盘口档数、条数上限。**不含**连接/页面/订阅 id。
 * @param kind - 行情 kind。
 * @param key - 归一后的 key。
 * @param workspace - 工作区（可能没有）。
 * @returns 身份串。
 */
export function marketIdentity(kind: MarketKindId, key: MarketKey, workspace: string | undefined): string {
  return [
    kind,
    workspace ?? '',
    key.venue,
    key.symbol,
    key.timeframe,
    key.family,
    contractIdentity(key.contract),
    key.session ?? '',
    key.depth ?? '',
    key.limit ?? '',
  ].join('\u0000');
}

/**
 * Hub 的 topic 帧是 `{ payload, closed? }`，mux 的线上帧只带 payload。
 *
 * 漏掉这一层解包时，客户端收到的是 `{ payload: … }`：有帧，但盘口没有档位、
 * 逐笔没有价量，表现成「这个源的接口没数据」。只认信封形状，不认通道。
 * @param frame - Hub 投来的一帧。
 * @returns 实际的行情载荷。
 */
function payloadOf(frame: unknown): unknown {
  return typeof frame === 'object' && frame !== null && 'payload' in frame
    ? (frame as { readonly payload?: unknown }).payload
    : frame;
}

/**
 * `closed` 只给 agent 订阅面用：K 线订阅靠它把「已收盘」和盘中更新分开，
 * 浏览器线的帧结构不变（写帧时只认已知 meta 字段）。
 */
function closedMetaOf(frame: unknown): { closed: true } | undefined {
  return typeof frame === 'object' && frame !== null && (frame as { readonly closed?: unknown }).closed === true
    ? { closed: true }
    : undefined;
}

/**
 * 造四个行情 kind 的规划器。
 * @param options - Hub 与工作区解析。
 * @returns kind → 规划器。
 */
export function createMarketPlanners(options: MarketPlannerOptions): ReadonlyMap<MarketKindId, MuxPlanner> {
  const planners = new Map<MarketKindId, MuxPlanner>();
  for (const kind of MARKET_KIND_IDS) {
    planners.set(kind, async (request) => {
      const key = normalizeMarketKey(request.key, options.familyOf);
      const workspace = await resolveWorkspace(request, options.workspaceOf);
      return {
        identity: marketIdentity(kind, key, workspace),
        open: (sink) => openMarket(kind, key, workspace, options.hub, sink),
      };
    });
  }
  return planners;
}

/** 真正向 Hub 订阅。只在 broker 判定「这个身份还没有上游」时被调用一次。 */
async function openMarket(
  kind: MarketKindId,
  key: MarketKey,
  workspace: string | undefined,
  hub: InvestHub,
  sink: MuxSink,
): Promise<{ stop: () => void; mode: 'stream' }> {
  const request: StreamRequest = {
    ...(workspace === undefined ? {} : { workspace }),
    series: {
      venue: key.venue,
      family: key.family,
      symbol: key.symbol,
      timeframe: key.timeframe as StreamSpec['series']['timeframe'],
      ...(key.contract === undefined ? {} : { contract: key.contract }),
    },
    channel: kind as StreamChannel,
    ...(key.session === undefined ? {} : { session: key.session }),
    ...(key.depth === undefined ? {} : { depth: key.depth }),
    ...(key.limit === undefined ? {} : { limit: key.limit }),
  };
  const topic = kind === 'liquidations'
    ? { delivery: 'journal' as const, maxQueue: 64, overflow: 'reset' as const }
    : undefined;
  const subscription = await hub.subscribe(key.venue, request, {
    push: (frame) => {
      const meta = closedMetaOf(frame);
      return meta === undefined ? sink.push(payloadOf(frame)) : sink.push(payloadOf(frame), meta);
    },
    status: (state) => sink.status(state),
    error: (failure) => sink.error(failure.code, failure.message),
  }, topic);
  return { stop: () => { subscription.stop(); }, mode: 'stream' };
}
