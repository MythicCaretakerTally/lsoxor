/**
 * 日线 EOD 的分块读取。
 *
 * 为什么要分块:FMP 的 EOD 端点**响应越慢越慢**——实测同一个符号,250 天的窗口
 * 约 1.1s、500 天约 2.4s,而 1000 天会飘到 9.6~13.5s。核心的出站面有 **10s**
 * 单请求超时,于是「图表默认的 1000 根日线」正好落在超时边缘:冷启动那一次几乎
 * 必然失败(表现为图表状态行一句 `上游请求超时`)。
 *
 * 分块把一次大请求换成若干个 ≤{@link CHUNK_DAYS} 天的小请求(并发
 * {@link CHUNK_CONCURRENCY} 路),每个都远在超时之内;总根数不变,只是把上游的
 * 长查询拆开。代价是配额:一次 1000 根的读取变成 2 次请求。
 *
 * `MAX_CHUNKS` 是上限而不是正确性来源:一个 5000 根的周线窗口按天算要 70 块,
 * 全拉完既慢又烧配额,所以超过上限时只取**最近**的部分(历史缺口由后续分页补)。
 *
 * @module dsh-invest-provider-fmp/host/daily
 */

import type { FeedBar, FetchJson } from 'dsh-invest';
import { API_BASE } from '../shared/descriptor.ts';
import { httpStatusError } from './errors.ts';
import { normalizeBars, parseEod } from './parse.ts';
import { eodUrl } from './url.ts';

/** 一天的毫秒数。 */
const DAY_MS = 86_400_000;

/** 一次上游请求最多覆盖多少个自然日(≈344 个交易日)。 */
export const CHUNK_DAYS = 500;

/** 同时最多几块在飞。 */
export const CHUNK_CONCURRENCY = 3;

/** 一次读取最多拆成几块(24 × 500 天 ≈ 33 年)。 */
export const MAX_CHUNKS = 24;

/** 一块的区间。 */
export interface DayRange {
  readonly from: number;
  readonly to: number;
}

/**
 * 把一个大窗口切成若干块(升序、首尾相接、毫秒连续)。
 * @param from - 窗口起点(epoch 毫秒)。
 * @param to - 窗口终点(epoch 毫秒)。
 * @param chunkDays - 每块的自然日数。
 * @param maxChunks - 最多几块(超出时丢掉最老的部分)。
 * @returns 块列表;区间为空时返回空数组。
 */
export function chunkRanges(
  from: number,
  to: number,
  chunkDays: number = CHUNK_DAYS,
  maxChunks: number = MAX_CHUNKS,
): DayRange[] {
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) return [];
  const span = DAY_MS * Math.max(1, Math.floor(chunkDays));
  const wanted = Math.ceil((to - from) / span);
  // 超过上限时保留最近的 maxChunks 块(老的由后续分页补,不在这里一次拉完)。
  const count = Math.min(wanted, Math.max(1, Math.floor(maxChunks)));
  const first = Math.max(from, to - count * span);
  /*
   * 从**右端**往回切:`to` 一定落在最后一块的右边界上(正向切会在
   * `count × span` 恰好对齐时把最后一个毫秒漏掉)。
   */
  const ranges: DayRange[] = [];
  let end = to;
  while (end >= first && ranges.length < count) {
    const start = Math.max(first, end - span + 1);
    ranges.push({ from: start, to: end });
    end = start - 1;
  }
  return ranges.reverse();
}

/**
 * 一次分块读取要的入参。
 */
export interface DailyReadOptions {
  readonly http: FetchJson;
  /** 已解析的 API Key(只进请求头)。 */
  readonly apiKey: string;
  readonly symbol: string;
  readonly from: number;
  readonly to: number;
  readonly base?: string;
  readonly chunkDays?: number;
  readonly maxChunks?: number;
}

/**
 * 读一段日线:EOD 端点 + 分块 + 合并去重。
 * @param options - 出站面、Key、符号与窗口。
 * @returns 升序、去重的日线(可能是空数组:窗口内没有交易日)。
 */
export async function fetchDailyBars(options: DailyReadOptions): Promise<FeedBar[]> {
  const ranges = chunkRanges(
    options.from,
    options.to,
    options.chunkDays ?? CHUNK_DAYS,
    options.maxChunks ?? MAX_CHUNKS,
  );
  if (ranges.length === 0) return [];
  const base = options.base ?? API_BASE;

  const chunk = async (range: DayRange): Promise<FeedBar[]> => {
    const response = await options.http(
      eodUrl(options.symbol, range.from, range.to, base),
      { headers: { apikey: options.apiKey } },
    );
    if (response.status < 200 || response.status >= 300) {
      throw httpStatusError(response.status, 'FMP 日线');
    }
    return parseEod(response.body);
  };

  const chunks: FeedBar[][] = Array.from({ length: ranges.length }, () => []);
  let next = 0;
  const worker = async (): Promise<void> => {
    for (;;) {
      const index = next;
      next += 1;
      if (index >= ranges.length) return;
      chunks[index] = await chunk(ranges[index]!);
    }
  };
  await Promise.all(Array.from(
    { length: Math.min(CHUNK_CONCURRENCY, ranges.length) },
    worker,
  ));
  // 块的区间首尾相接,相邻两块的边界日可能被两边都返回(上游按日取整):
  // 合并时按时间戳去重,留最后一条。
  return normalizeBars(chunks.flat());
}
