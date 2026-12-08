// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 历史 K 线切面:一个业务段 + 一个 `klineType`,一页最多 500 根。
 *
 * ## 翻页语义(上游是「按 `timestamp` 取最新的 N 根」)
 *
 * 上游的 `POST /{business}/v2/batch_kline` 接受 `timestamp`(**结束**时间,秒,含),
 * 返回 `t <= timestamp` 的、按时间**从新到旧**的 `klineNum` 根。这正好是宿主分页
 * 要的形状:传 `to`,拿紧邻 `to` 的那一页,过滤窗口,再留尾部。**不传 `timestamp`
 * 会拿「最新 N 根」**,那样第二页会原地踏步 —— 图就永远停在一页上。
 *
 * ## 日/周/月的时间戳要换算
 *
 * 见 `host/parse.ts` 的文件头:上游给当地日界,契约要 UTC 日界。
 *
 * ## 空页是合法的
 *
 * 上市前 / 长假 / 停牌的整段窗口返回 `{ bars: [] }`,不抛错。把它当 502 会杀掉
 * 图表的回溯分页 —— 那正是「只有一根 K 线」事故的形状。
 *
 * @module dsh-invest-provider-infoway/host/history
 */

import type { Bar, EgressPort, HistoryFacet, HistoryQuery } from 'dsh-invest';
import { DEFAULT_LIMIT, KLINE_TYPE, PAGE_SIZE, spanMsOf } from '../shared/descriptor.ts';
import type { VenueSpec } from '../shared/markets.ts';
import { resolveKeyForQuery, type KeySourceOptions } from './auth.ts';
import { classifyInfowayError, InfowayError, missingKeyError } from './errors.ts';
import { createInfowayClient, type InfowayClient } from './http.ts';
import { barOf, pageOf, rowsOf } from './parse.ts';
import { marketOf } from './symbol.ts';

/** 历史切面的可注入面。 */
export interface HistoryOptions extends KeySourceOptions {
  /** 源站;测试/镜像可换。 */
  readonly origin?: string;
  /** 上游客户端;测试注入一个带假端口的实例。 */
  readonly client?: InfowayClient;
  /** 时钟;测试注入固定值。 */
  readonly now?: () => number;
}

/**
 * 历史切面。
 * @param spec - 这个 venue 的声明(业务段、时区、周期表)。
 * @param options - 凭据、源站、客户端与时钟。
 * @returns `history` 切面。
 */
export function createInfowayHistory(spec: VenueSpec, options: HistoryOptions = {}): HistoryFacet {
  const client = options.client ?? createInfowayClient(
    options.origin === undefined ? {} : { origin: options.origin },
  );
  const now = options.now ?? (() => Date.now());
  const timeframes = spec.timeframes;

  return {
    caps: {
      timeframes: [...timeframes],
      // 上游单产品单次最多 500 根;更大的请求回 `ret=503`。
      pageSize: PAGE_SIZE,
      // 上游不区分复权:返回的就是它给的价。声明 `qfq` 会是一句谎。
      adjust: ['none'],
      ...(spec.planes === undefined ? {} : { planes: spec.planes }),
    },
    async fetch(q: HistoryQuery, port: EgressPort) {
      const symbol = q.series.symbol.trim();
      const market = marketOf(spec, symbol);
      if (market === undefined) {
        throw new InfowayError('not-covered', `${symbol} 不是 ${spec.id} 的标的(看目录里的写法)`);
      }
      const timeframe = q.series.timeframe;
      const klineType = KLINE_TYPE[timeframe];
      if (klineType === undefined || !timeframes.includes(timeframe)) {
        throw new InfowayError('not-covered', `${spec.id} 不提供周期 ${String(timeframe)}`);
      }
      const asked = q.series.adjust;
      if (asked !== undefined && asked !== 'none') {
        throw new InfowayError(
          'not-covered',
          `${spec.id} 只提供未复权价(上游不区分复权);${String(asked)} 不在其中`,
        );
      }

      // 按工作区的凭据优先;拿不到就是一条可操作的错误,而不是空图。
      const key = await resolveKeyForQuery(q.credentials, options);
      if (key === undefined) throw missingKeyError();

      const limit = Math.max(1, Math.min(Math.floor(q.limit ?? DEFAULT_LIMIT), PAGE_SIZE));
      const to = Number.isFinite(q.to) ? (q.to as number) : now();
      const from = Number.isFinite(q.from) ? (q.from as number) : to - spanMsOf(timeframe) * limit;
      if (to < from) {
        throw new InfowayError('bad-args', `窗口起点晚于终点:${String(from)} > ${String(to)}`);
      }

      const data = await client.call(port, {
        business: spec.business,
        path: 'v2/batch_kline',
        method: 'POST',
        body: {
          klineType,
          klineNum: limit,
          codes: symbol,
          timestamp: Math.floor(to / 1000),
        },
        key,
        what: `${spec.id} K 线`,
      });

      const rows = rowsOf(data, symbol);
      if (rows.length === 0) return { bars: [] };

      const where = `${symbol} 的 ${timeframe}`;
      const bars: Bar[] = rows.map((row) => barOf(row, timeframe, spec.timezone, where));
      return { bars: pageOf(bars, from, to, limit) };
    },
    classifyError: classifyInfowayError,
  };
}
