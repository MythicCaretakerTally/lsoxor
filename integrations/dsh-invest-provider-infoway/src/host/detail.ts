// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 详情切面:详情页的「盘口」section。
 *
 * Infoway 的 `GET /{business}/batch_depth/{codes}` 一次给一只标的的买卖档:
 * `a` = 卖盘,`b` = 买盘,`a[0][i]` / `a[1][i]` 是第 i 档的价格与挂单量。
 * 它**没有**最新价 / 昨收 / 成交额,所以这里只填 `bids` / `asks` —— 用别的接口
 * 拼一个「最新价」会让「实时」这个词撒谎。
 *
 * 档位最多取五档(详情面板的契约是买一→买五),不补 0:缺档时数组就短一点。
 *
 * @module dsh-invest-provider-infoway/host/detail
 */

import type {
  DepthLevel,
  DepthSnapshot,
  DetailPorts,
  DetailQuery,
  DetailResult,
} from 'dsh-invest';
import type { VenueSpec } from '../shared/markets.ts';
import { resolveKeyForQuery, type KeySourceOptions } from './auth.ts';
import { InfowayError, missingKeyError } from './errors.ts';
import { createInfowayClient, type InfowayClient } from './http.ts';
import { isRecord, optionalNumberOf } from './parse.ts';
import { accepts, marketOf } from './symbol.ts';

/** 详情切面的可注入面。 */
export interface DetailOptions extends KeySourceOptions {
  /** 源站;测试/镜像可换。 */
  readonly origin?: string;
  /** 上游客户端;测试注入一个带假端口的实例。 */
  readonly client?: InfowayClient;
}

/** 详情面板最多显示几档。 */
const DEPTH_LEVELS = 5;

/**
 * 一块盘口数组 → 档位。
 *
 * 形状是 `[价格[], 数量[]]`,同下标配对。坏档只丢那一档:一档解析不出来不该让
 * 整个盘口消失。`0` 是合法数量(挂单量为 0 的档位),不补不丢。
 *
 * @param block - `a` 或 `b`。
 * @returns 最多 {@link DEPTH_LEVELS} 档。
 */
function levelsOf(block: unknown): DepthLevel[] {
  if (!Array.isArray(block) || block.length < 2) return [];
  const prices = block[0];
  const volumes = block[1];
  if (!Array.isArray(prices) || !Array.isArray(volumes)) return [];
  const out: DepthLevel[] = [];
  for (let index = 0; index < prices.length && index < volumes.length && out.length < DEPTH_LEVELS; index += 1) {
    // 一档解析不出来只丢这一档:上游偶发 `null` / `'-'` 不该让整个盘口消失。
    let price: number | undefined;
    let volume: number | undefined;
    try {
      price = optionalNumberOf(prices[index], 'depth price');
      volume = optionalNumberOf(volumes[index], 'depth volume');
    } catch {
      continue;
    }
    if (price === undefined || volume === undefined) continue;
    out.push({ price, volume });
  }
  return out;
}

/**
 * 找到这只标的的盘口条目。
 * @param data - 响应里的 `data`。
 * @param symbol - 请求的标的。
 * @returns 条目;没有时 undefined。
 */
function entryOf(data: unknown, symbol: string): Readonly<Record<string, unknown>> | undefined {
  const entries = Array.isArray(data) ? data : [data];
  const wanted = symbol.trim();
  for (const entry of entries) {
    if (isRecord(entry) && entry['s'] === wanted) return entry;
  }
  return undefined;
}

/** 异常 → 详情失败结果(`DetailResult` 不抛)。 */
function failureOf(error: unknown): DetailResult<DepthSnapshot> {
  const message = error instanceof Error ? error.message : String(error);
  if (error instanceof InfowayError) {
    if (error.code === 'rate-limited') {
      return { ok: false, code: 'rate-limited', message, retryable: true };
    }
    if (error.code === 'not-covered' || error.code === 'bad-args') {
      return { ok: false, code: error.code === 'bad-args' ? 'bad-args' : 'not-covered', message, retryable: false };
    }
  }
  return { ok: false, code: 'upstream-error', message, retryable: true };
}

/**
 * 盘口 reader。
 * @param spec - 这个 venue 的声明(业务段与时区)。
 * @param options - 凭据、源站与客户端。
 * @returns market `orderbook` 通道用的读取器（详情不再有 depth section）。
 */
export interface InfowayDepthReader {
  accepts(ref: { venue: string; symbol: string }): boolean;
  depth(query: DetailQuery, ports: DetailPorts): Promise<DetailResult<DepthSnapshot>>;
}

export function createInfowayDetail(spec: VenueSpec, options: DetailOptions = {}): InfowayDepthReader {
  const client = options.client ?? createInfowayClient(
    options.origin === undefined ? {} : { origin: options.origin },
  );

  return {
    accepts: (ref) => ref.venue === spec.id && accepts(spec, ref.symbol),
    async depth(q: DetailQuery, ports: DetailPorts): Promise<DetailResult<DepthSnapshot>> {
      const symbol = q.ticker.trim();
      if (marketOf(spec, symbol) === undefined) {
        return {
          ok: false,
          code: 'not-covered',
          message: `${symbol} 不是 ${spec.id} 的标的`,
          retryable: false,
        };
      }

      const key = await resolveKeyForQuery(ports.credentials ?? q.credentials, options);
      if (key === undefined) {
        return failureOf(missingKeyError());
      }

      try {
        const data = await client.call(ports, {
          business: spec.business,
          path: `batch_depth/${encodeURIComponent(symbol)}`,
          key,
          what: `${spec.id} 盘口`,
        });
        const entry = entryOf(data, symbol);
        if (entry === undefined) {
          return {
            ok: false,
            code: 'upstream-error',
            message: `Infoway 盘口没有返回 ${symbol}`,
            retryable: true,
          };
        }
        const time = optionalNumberOf(entry['t'], 'depth t');
        // 同一盘口可能轮询多次，不能用取数时间把已消耗的档位重新变成可用量。
        if (time === undefined || !Number.isSafeInteger(time) || time <= 0) {
          return { ok: false, code: 'upstream-error', message: 'Infoway 盘口缺少有效时间', retryable: true };
        }
        return {
          ok: true,
          data: {
            bids: levelsOf(entry['b']),
            asks: levelsOf(entry['a']),
            timezone: spec.timezone,
          },
          asOf: time,
        };
      } catch (error) {
        return failureOf(error);
      }
    },
  };
}


export function createInfowayDepthReader(
  spec: VenueSpec,
  options: DetailOptions = {},
): InfowayDepthReader {
  return createInfowayDetail(spec, options);
}
