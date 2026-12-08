// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * ticker → CLOB token id 的回查与缓存。
 *
 * 目录请求里本来就带着 `clobTokenIds`,但图表可以从一张**存下来的**图直接要历史
 * (那时目录还没跑过),所以历史面必须能自己回查。回查是 `GET /markets/<id>`,
 * 一个市场一次就够。
 *
 * 缓存里只放**不可变**的东西:token id、outcome 标签、问题文本、结算时间。
 * 价格不进缓存 —— 那是快照的事,缓存它会让「最新概率」变成一小时前的数。
 *
 * @module dsh-invest-provider-polymarket/host/tokens
 */

import type { EgressPort } from 'dsh-invest';
import { GAMMA_BASE, TOKEN_CACHE_LIMIT } from '../shared/descriptor.ts';
import { errorOfStatus, messageOfBody, PolymarketError } from './errors.ts';
import { metadataOf, parseGammaMarket, type MarketMetadata } from './parse.ts';
import { marketUrl } from './urls.ts';

/** 一次回查的结果:token 身份 + 展示需要的标签。 */
export interface ResolvedOutcome {
  readonly marketId: string;
  readonly outcomeIndex: number;
  readonly tokenId: string;
  readonly outcome: string;
  readonly metadata: MarketMetadata;
}

/**
 * 读一条 Gamma 市场记录。
 *
 * 404 → `undefined`(标的不存在,由调用方折成 `not-covered`);429 / 5xx / 网络错误
 * → 抛 {@link PolymarketError},让核心按码重试;200 但形状不符 → 抛
 * `upstream-error`(上游变了,不是「这个市场不存在」—— 后者会被静默当成空数据)。
 * @param port - 宿主唯一出站面。
 * @param marketId - 数字 market id。
 * @param base - Gamma origin。
 * @returns 记录或 undefined。
 */
export async function marketRecordOf(
  port: EgressPort,
  marketId: string,
  base: string = GAMMA_BASE,
): Promise<ReturnType<typeof parseGammaMarket>> {
  const response = await port.fetchJson(marketUrl(marketId, base));
  if (response.status === 200) {
    const record = parseGammaMarket(response.body);
    if (record === undefined) {
      throw new PolymarketError('upstream-error', `gamma /markets/${marketId} 的响应形状不符`);
    }
    return record;
  }
  if (response.status === 404) return undefined;
  const message = messageOfBody(response.body);
  const error = errorOfStatus(response.status, 'gamma /markets');
  throw message === undefined ? error : new PolymarketError(error.code, `${error.message}:${message}`);
}

/**
 * token 回查面。
 */
export interface TokenResolver {
  /** 把一批元数据记进缓存(目录请求顺手做掉,免得历史再回查一次)。 */
  remember(metadata: readonly MarketMetadata[]): void;
  /**
   * 解析一个 outcome。
   * @returns 身份;市场不存在或下标越界时 undefined。
   */
  resolve(marketId: string, outcomeIndex: number, port: EgressPort): Promise<ResolvedOutcome | undefined>;
}

/** 构造参数。 */
export interface TokenResolverOptions {
  /** Gamma origin(测试/镜像可换)。 */
  readonly base?: string;
  /** 缓存条数上限。 */
  readonly limit?: number;
}

/**
 * 造一个回查器。
 *
 * 顺序保留的 Map 当 LRU 用(超限删最早那条):缓存的是不可变数据,命中一次就够,
 * 不需要时间维度。
 * @param options - origin 与缓存上限。
 * @returns 回查器。
 */
export function createTokenResolver(options: TokenResolverOptions = {}): TokenResolver {
  const base = options.base ?? GAMMA_BASE;
  const limit = Math.max(1, Math.floor(options.limit ?? TOKEN_CACHE_LIMIT));
  const cache = new Map<string, MarketMetadata>();

  const rememberOne = (metadata: MarketMetadata): void => {
    // 删了再 set:让刚用到的条目落到队尾。
    cache.delete(metadata.marketId);
    cache.set(metadata.marketId, metadata);
    while (cache.size > limit) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) break;
      cache.delete(oldest);
    }
  };

  return {
    remember(metadata) {
      for (const one of metadata) rememberOne(one);
    },
    async resolve(marketId, outcomeIndex, port) {
      let metadata = cache.get(marketId);
      if (metadata === undefined) {
        const record = await marketRecordOf(port, marketId, base);
        if (record === undefined) return undefined;
        metadata = metadataOf(record);
        if (metadata === undefined) return undefined;
        rememberOne(metadata);
      }
      const tokenId = metadata.tokens[outcomeIndex];
      const outcome = metadata.outcomes[outcomeIndex];
      if (tokenId === undefined || outcome === undefined) return undefined;
      return { marketId, outcomeIndex, tokenId, outcome, metadata };
    },
  };
}
