// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 同花顺三个榜单 dataset：人气热榜、北向分钟、涨停揭秘，另加强势股题材归因。
 *
 * 前三个是 UTF-8 JSON；`ths:hot-reason` 的上游是 GBK，本包按 `binary: true` 取回字节
 * 后自己 `TextDecoder('gbk')` 解码 —— 用 UTF-8 读不报错，只会把名称与题材归因变成
 * 一屏乱码，所以解码方式必须显式写在这里。
 *
 * @module dsh-invest-provider-ths/host/datasets
 */

import type { DatasetProvider, EgressPort } from 'dsh-invest';
import {
  DATASET_LIMIT_MAX,
  DATASET_LIMIT_MIN,
  DATASET_MIN_INTERVAL_MS,
  HOT_LIST_DATASET,
  HOT_LIST_URL,
  HOT_REASON_DATASET,
  hotReasonUrl,
  LIMIT_UP_DATASET,
  LIMIT_UP_FIELDS,
  LIMIT_UP_FILTER,
  LIMIT_UP_URL,
  NORTHBOUND_DATASET,
  NORTHBOUND_URL,
  USER_AGENT,
  type HotListRow,
  type HotReasonPayload,
  type HotReasonRow,
  type LimitUpCount,
  type LimitUpPayload,
  type LimitUpRow,
  type NorthboundChannel,
  type NorthboundPayload,
  type NorthboundPoint,
} from '../shared/datasets.ts';

/** 失败原因；`code` 会被 `datasetErrorOf` 折成客户端错误码。 */
export class DatasetError extends Error {
  readonly code: 'not-covered' | 'bad-args' | 'rate-limited' | 'upstream-error';

  constructor(code: 'not-covered' | 'bad-args' | 'rate-limited' | 'upstream-error', message: string) {
    super(message);
    this.name = 'DatasetError';
    this.code = code;
  }
}

/** 对象但不是数组。 */
function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/** 非空字符串。 */
function textOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

/** 有限数（上游把人气值给成字符串）。 */
function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

/** 上游 `market`：17 = 沪、33 = 深。其它值不猜。 */
function marketOf(value: unknown): 'sh' | 'sz' | undefined {
  const number = numberOf(value);
  if (number === 17) return 'sh';
  if (number === 33) return 'sz';
  return undefined;
}

/** 读 `limit` / `period` 参数。 */
export interface HotListParams {
  readonly limit: number;
  readonly period: 'hour' | 'day';
}

/**
 * 校验参数。
 * @param params - 调用方参数（已过 `canonicalParams`）。
 * @returns 规范化后的参数。
 * @throws DatasetError `bad-args`。
 */
export function paramsOf(params: Readonly<Record<string, unknown>>): HotListParams {
  const rawLimit = params['limit'];
  const limit = rawLimit === undefined
    ? 50
    : (typeof rawLimit === 'number' && Number.isInteger(rawLimit)
      && rawLimit >= DATASET_LIMIT_MIN && rawLimit <= DATASET_LIMIT_MAX)
      ? rawLimit
      : undefined;
  if (limit === undefined) {
    throw new DatasetError('bad-args', `limit 必须是 ${DATASET_LIMIT_MIN}–${DATASET_LIMIT_MAX} 的整数。`);
  }
  const rawPeriod = params['period'];
  if (rawPeriod !== undefined && rawPeriod !== 'hour' && rawPeriod !== 'day') {
    throw new DatasetError('bad-args', "period 只能是 'hour' 或 'day'。");
  }
  return { limit, period: rawPeriod ?? 'hour' };
}

/**
 * 解析热榜载荷。
 *
 * `stock_list` 必须是数组；缺代码/名称的行跳过（榜单里缺一格不该整表失败）。
 * @param body - 上游 JSON。
 * @param limit - 最多保留几行。
 * @returns 行；结构不符时 undefined。
 */
export function parseHotList(body: unknown, limit: number): HotListRow[] | undefined {
  const root = recordOf(body);
  if (root === undefined || String(root['status_code']) !== '0') return undefined;
  const data = recordOf(root['data']);
  const list = data?.['stock_list'];
  if (!Array.isArray(list)) return undefined;

  const rows: HotListRow[] = [];
  for (const item of list) {
    const record = recordOf(item);
    if (record === undefined) continue;
    const ticker = textOf(record['code']);
    const name = textOf(record['name']);
    const rank = numberOf(record['order']);
    if (ticker === undefined || name === undefined || rank === undefined) continue;
    if (!/^\d{6}$/.test(ticker)) continue;

    const tag = recordOf(record['tag']);
    const concepts = Array.isArray(tag?.['concept_tag'])
      ? (tag['concept_tag'] as readonly unknown[]).map(textOf).filter((one): one is string => one !== undefined)
      : [];
    const heat = numberOf(record['rate']);
    const changePct = numberOf(record['rise_and_fall']);
    const rankChange = numberOf(record['hot_rank_chg']);
    const reason = textOf(record['analyse_title']);
    const popularity = textOf(tag?.['popularity_tag']);
    const market = marketOf(record['market']);
    rows.push({
      ticker,
      name,
      rank,
      ...(heat === undefined ? {} : { heat }),
      ...(changePct === undefined ? {} : { changePct }),
      ...(rankChange === undefined ? {} : { rankChange }),
      ...(reason === undefined ? {} : { reason }),
      ...(concepts.length === 0 ? {} : { concepts }),
      ...(popularity === undefined ? {} : { tag: popularity }),
      ...(market === undefined ? {} : { market }),
    });
    if (rows.length >= limit) break;
  }
  return rows;
}

/**
 * 解析北向分钟载荷。
 *
 * 三条数组的**长度可以不同**，这是上游的真实状态（深股通盘中披露收紧后只回很短的
 * 一段），不是缺陷：`time` 是格点、两条通道各自取自己的前缀。所以这里不放宽成
 * 「长度不等就当坏数据」，只拒绝「通道比格点还长」这种真的错位。
 *
 * @param body - 上游 JSON。
 * @returns 两条通道 + 格点数；结构不符时 undefined。
 */
export function parseNorthbound(body: unknown): NorthboundPayload | undefined {
  const root = recordOf(body);
  if (root === undefined) return undefined;
  const time = root['time'];
  if (!Array.isArray(time) || time.length === 0) return undefined;

  const labels: string[] = [];
  for (const label of time) {
    if (typeof label !== 'string' || !/^\d{2}:\d{2}$/.test(label)) return undefined;
    labels.push(label);
  }

  const channelOf = (name: 'hgt' | 'sgt'): NorthboundChannel | undefined => {
    const values = root[name];
    // 两条通道都可以整体缺席（非交易日 / 未发布），按空序列处理。
    if (values === undefined || values === null) return { points: [], partial: true };
    if (!Array.isArray(values)) return undefined;
    if (values.length > labels.length) return undefined;
    const points: NorthboundPoint[] = [];
    for (let index = 0; index < values.length; index += 1) {
      const value = numberOf(values[index]);
      if (value === undefined) return undefined;
      points.push({ time: labels[index]!, value });
    }
    return { points, partial: points.length < labels.length };
  };

  const hgt = channelOf('hgt');
  const sgt = channelOf('sgt');
  if (hgt === undefined || sgt === undefined) return undefined;
  return { channels: { hgt, sgt }, slots: labels.length };
}

/** 北京时间的今天（`YYYY-MM-DD`）。 */
/**
 * 强势股上限：上游一天约 125 只，而本包的统一上限是 100 —— 取前 100 足够看当天主升，
 * 也守住 dataset 的载荷预算。
 */
const HOT_REASON_MAX_ROWS = DATASET_LIMIT_MAX;

/**
 * 解析强势股题材归因（GBK 已解码的 JSON）。
 *
 * `errocode` 是上游拼错的字段名，原样保留；缺代码 / 名称的行跳过（榜单里缺一格不该整表失败）。
 * @param text - 已解码的响应体。
 * @returns 行；结构不符时 undefined。
 */
export function parseHotReason(text: string): HotReasonRow[] | undefined {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return undefined;
  }
  const root = recordOf(body);
  if (root === undefined || numberOf(root['errocode']) !== 0) return undefined;
  const data = root['data'];
  if (!Array.isArray(data)) return undefined;

  const rows: HotReasonRow[] = [];
  for (const item of data) {
    const record = recordOf(item);
    if (record === undefined) continue;
    const ticker = textOf(record['code']);
    const name = textOf(record['name']);
    if (ticker === undefined || name === undefined || !/^\d{6}$/u.test(ticker)) continue;
    const reason = textOf(record['reason']);
    const close = numberOf(record['close']);
    const change = numberOf(record['zhangdie']);
    const changePct = numberOf(record['zhangfu']);
    const turnoverPct = numberOf(record['huanshou']);
    const amount = numberOf(record['chengjiaoe']);
    const volume = numberOf(record['chengjiaoliang']);
    const dde = numberOf(record['ddejingliang']);
    const market = textOf(record['market']);
    rows.push({
      ticker,
      name,
      ...(reason === undefined ? {} : { reason }),
      ...(close === undefined ? {} : { close }),
      ...(change === undefined ? {} : { change }),
      ...(changePct === undefined ? {} : { changePct }),
      ...(turnoverPct === undefined ? {} : { turnoverPct }),
      ...(amount === undefined ? {} : { amount }),
      ...(volume === undefined ? {} : { volume }),
      ...(dde === undefined ? {} : { dde }),
      ...(market === undefined ? {} : { market }),
    });
  }
  return rows;
}

export function shanghaiToday(now: number = Date.now()): string {
  return new Date(now + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/** `YYYY-MM-DD` → `YYYYMMDD`；写法不对返回 undefined。 */
function compactDay(value: unknown): string | undefined {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  return value.replaceAll('-', '');
}

/** `YYYYMMDD`（上游 `data.date`）→ `YYYY-MM-DD`。 */
function dayOf(value: unknown): string | undefined {
  if (typeof value !== 'string' || !/^\d{8}$/.test(value)) return undefined;
  return `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`;
}

/**
 * 秒级时间戳 → 北京时间 `HH:MM:SS`。
 *
 * 上游的 `first_limit_up_time` 是**秒**（`"1794979815"`），不是毫秒也不是 `HHMMSS`。
 * 它给的是字符串，`numberOf` 会转。
 */
export function clockOf(value: unknown): string | undefined {
  const seconds = numberOf(value);
  if (seconds === undefined || seconds <= 0) return undefined;
  return new Date((seconds + 8 * 60 * 60) * 1000).toISOString().slice(11, 19);
}

/** 涨停/跌停计数块。 */
function countOf(value: unknown): LimitUpCount | undefined {
  const record = recordOf(value);
  if (record === undefined) return undefined;
  const count = numberOf(record['num']);
  const attempted = numberOf(record['history_num']);
  if (count === undefined || attempted === undefined) return undefined;
  const rate = numberOf(record['rate']);
  const opened = numberOf(record['open_num']);
  return {
    count,
    attempted,
    ...(rate === undefined ? {} : { rate }),
    ...(opened === undefined ? {} : { opened }),
  };
}

/**
 * 解析涨停揭秘。
 *
 * 三件事必须按上游原样保留，不能「顺手换算」：
 *  - `first_limit_up_time` 是秒级时间戳（不是 `HHMMSS`）；
 *  - `order_amount` 是封单额（元），`currency_value` 是流通市值（元）；
 *  - `limit_up_suc_rate` 是 0–1 的封板率（不是百分数）。
 *
 * 计数块（涨停/跌停、今日/昨日）是卡片判断情绪的**唯一来源**，所以它缺了就算结构
 * 变化，而不是悄悄返回一池子股票。
 * @param body - 上游 JSON。
 * @param limit - 最多保留几行。
 * @returns 载荷；结构不符时 undefined。
 */
export function parseLimitUp(body: unknown, limit: number): LimitUpPayload | undefined {
  const root = recordOf(body);
  if (root === undefined || String(root['status_code']) !== '0') return undefined;
  const data = recordOf(root['data']);
  if (data === undefined) return undefined;
  const info = data['info'];
  if (!Array.isArray(info)) return undefined;
  const day = dayOf(data['date']);
  if (day === undefined) return undefined;

  const up = recordOf(data['limit_up_count']);
  const down = recordOf(data['limit_down_count']);
  const upToday = countOf(up?.['today']);
  const downToday = countOf(down?.['today']);
  if (upToday === undefined || downToday === undefined) return undefined;
  const upYesterday = countOf(up?.['yesterday']);
  const downYesterday = countOf(down?.['yesterday']);

  const items: LimitUpRow[] = [];
  for (const item of info) {
    const record = recordOf(item);
    if (record === undefined) continue;
    const ticker = textOf(record['code']);
    const name = textOf(record['name']);
    if (ticker === undefined || name === undefined || !/^\d{6}$/.test(ticker)) continue;
    const price = numberOf(record['latest']);
    const changePct = numberOf(record['change_rate']);
    const turnoverRate = numberOf(record['turnover_rate']);
    const boardType = textOf(record['limit_up_type']);
    const streak = textOf(record['high_days']);
    const reason = textOf(record['reason_type']);
    const sealAmount = numberOf(record['order_amount']);
    const firstSealAt = clockOf(record['first_limit_up_time']);
    const lastSealAt = clockOf(record['last_limit_up_time']);
    const breakTimes = numberOf(record['open_num']);
    const resealed = numberOf(record['is_again_limit']);
    const marketType = textOf(record['market_type']);
    const floatCap = numberOf(record['currency_value']);
    items.push({
      ticker,
      name,
      ...(price === undefined ? {} : { price }),
      ...(changePct === undefined ? {} : { changePct }),
      ...(turnoverRate === undefined ? {} : { turnoverRate }),
      ...(boardType === undefined ? {} : { boardType }),
      ...(streak === undefined ? {} : { streak }),
      ...(reason === undefined ? {} : { reason }),
      ...(sealAmount === undefined ? {} : { sealAmount }),
      ...(firstSealAt === undefined ? {} : { firstSealAt }),
      ...(lastSealAt === undefined ? {} : { lastSealAt }),
      ...(breakTimes === undefined ? {} : { breakTimes }),
      ...(resealed === undefined ? {} : { resealed: resealed === 1 }),
      ...(marketType === undefined ? {} : { marketType }),
      ...(floatCap === undefined ? {} : { floatCap }),
    });
    if (items.length >= limit) break;
  }

  const tradeStatus = recordOf(data['trade_status'])?.['name'];
  return {
    date: day,
    ...(typeof tradeStatus === 'string' && tradeStatus !== '' ? { tradeStatus } : {}),
    stats: {
      limitUp: { today: upToday, ...(upYesterday === undefined ? {} : { yesterday: upYesterday }) },
      limitDown: { today: downToday, ...(downYesterday === undefined ? {} : { yesterday: downYesterday }) },
    },
    items,
  };
}

/** 造出站 URL（`type` 是上游的 hour/day）。 */
export function hotListUrl(period: 'hour' | 'day'): string {
  return `${HOT_LIST_URL}?stock_type=a&type=${period}&list_type=normal`;
}

/**
 * 造 dataset 面。
 *
 * 只有一个 dataset；`minIntervalMs` 显式声明与核心地板一致（不声明也会被抬到
 * 同一值，声明出来是为了让 `/datasets` 的投影可读）。
 * @param options - 出站可注入（测试）。
 * @returns dataset 列表。
 */
export function thsDatasets(options: { readonly fetch?: EgressPort['fetchJson'] } = {}): readonly DatasetProvider[] {
  /**
   * 出站 + 状态码检查。
   *
   * 两个 dataset 共用一条：失败信息里的名字由调用方补，出站端口只在这里出现一次 ——
   * 否则「有注入走注入、没注入走 ctx」这句话会被抄两遍，抄第二遍时总会漏一处。
   */
  const fetchBody = async (
    ctx: { readonly port: EgressPort },
    url: string,
    what: string,
  ): Promise<unknown> => {
    let response: { readonly status: number; readonly body: unknown };
    try {
      response = options.fetch === undefined
        ? await ctx.port.fetchJson(url, { headers: { 'user-agent': USER_AGENT } })
        : await options.fetch(url, { headers: { 'user-agent': USER_AGENT } });
    } catch (error) {
      throw new DatasetError('upstream-error', `${what}请求失败：${error instanceof Error ? error.message : String(error)}`);
    }
    if (response.status < 200 || response.status >= 300) {
      throw new DatasetError('upstream-error', `${what}返回 HTTP ${response.status}。`);
    }
    return response.body;
  };

  const hotList: DatasetProvider = {
    id: HOT_LIST_DATASET,
    title: { zh: '同花顺热榜', en: 'THS hot list' },
    description: { zh: '人气排名 + 题材归因（同花顺）', en: 'Popularity ranking with reason tags (THS)' },
    minIntervalMs: DATASET_MIN_INTERVAL_MS,
    params: {
      limit: { type: 'integer', minimum: DATASET_LIMIT_MIN, maximum: DATASET_LIMIT_MAX, description: '行数，缺省 50' },
      period: { type: 'string', enum: ['hour', 'day'], description: '榜单周期，缺省 hour' },
    },
    async read(ctx) {
      const { limit, period } = paramsOf(ctx.params);
      const body = await fetchBody(ctx, hotListUrl(period), '同花顺热榜');
      const items = parseHotList(body, limit);
      if (items === undefined) {
        throw new DatasetError('upstream-error', '同花顺热榜响应不认识，接口可能已变。');
      }
      // 空榜是「确实没有」，不是故障；空数组原样交给卡片。
      return items.length === 0 ? { items: [] } : { period, items };
    },
  };

  const northbound: DatasetProvider = {
    id: NORTHBOUND_DATASET,
    title: { zh: '北向资金', en: 'Northbound flow' },
    description: { zh: '沪股通/深股通分钟累计净买入（亿元；深股通上游只回很短一段）', en: 'Minute cumulative northbound net buying in CNY 100m; the Shenzhen channel is partial upstream' },
    minIntervalMs: DATASET_MIN_INTERVAL_MS,
    async read(ctx) {
      const body = await fetchBody(ctx, NORTHBOUND_URL, '同花顺北向资金');
      const payload = parseNorthbound(body);
      if (payload === undefined) {
        throw new DatasetError('upstream-error', '同花顺北向资金响应不认识，接口可能已变。');
      }
      // 两条通道都空（盘前 / 非交易日）是「确实没有」，不是故障。
      return payload;
    },
  };

  const limitUp: DatasetProvider = {
    id: LIMIT_UP_DATASET,
    title: { zh: '涨停揭秘', en: 'Limit-up secrets' },
    description: { zh: '涨停池 + 封板率/炸板/跌停（同花顺）', en: 'Limit-up pool with seal rate, opened count and limit-downs (THS)' },
    minIntervalMs: DATASET_MIN_INTERVAL_MS,
    params: {
      date: { type: 'string', description: '交易日 YYYY-MM-DD，缺省北京时间今天' },
      limit: { type: 'integer', minimum: DATASET_LIMIT_MIN, maximum: DATASET_LIMIT_MAX, description: '行数，缺省 100' },
    },
    async read(ctx) {
      const rawLimit = ctx.params['limit'];
      const limit = rawLimit === undefined
        ? 100
        : (typeof rawLimit === 'number' && Number.isInteger(rawLimit)
          && rawLimit >= DATASET_LIMIT_MIN && rawLimit <= DATASET_LIMIT_MAX)
          ? rawLimit
          : undefined;
      if (limit === undefined) {
        throw new DatasetError('bad-args', `limit 必须是 ${DATASET_LIMIT_MIN}–${DATASET_LIMIT_MAX} 的整数。`);
      }
      const day = ctx.params['date'] === undefined ? shanghaiToday() : ctx.params['date'];
      const compact = compactDay(day);
      if (compact === undefined) throw new DatasetError('bad-args', 'date 必须是 YYYY-MM-DD。');
      const url = `${LIMIT_UP_URL}?page=1&limit=${limit}&field=${LIMIT_UP_FIELDS}`
        + `&filter=${LIMIT_UP_FILTER}&order_field=330324&order_type=0&date=${compact}`;
      const body = await fetchBody(ctx, url, '同花顺涨停揭秘');
      const payload = parseLimitUp(body, limit);
      if (payload === undefined) {
        throw new DatasetError('upstream-error', '同花顺涨停揭秘响应不认识，接口可能已变。');
      }
      return payload;
    },
  };

  const hotReason: DatasetProvider = {
    id: HOT_REASON_DATASET,
    title: { zh: '强势股题材归因', en: 'Strong stocks with reason tags' },
    description: {
      zh: '当日强势股 + 同花顺人工题材归因（东财没有这个口径）',
      en: "The day's strong stocks with THS-editorial theme tags (Eastmoney has no equivalent)",
    },
    minIntervalMs: DATASET_MIN_INTERVAL_MS,
    params: {
      date: { type: 'string', description: '交易日 YYYY-MM-DD，缺省北京时间今天' },
      limit: { type: 'integer', minimum: DATASET_LIMIT_MIN, maximum: DATASET_LIMIT_MAX, description: `行数，缺省 ${DATASET_LIMIT_MAX}（上游一天约 125 只，取前 N）` },
    },
    async read(ctx) {
      const rawLimit = ctx.params['limit'];
      const limit = rawLimit === undefined
        ? HOT_REASON_MAX_ROWS
        : (typeof rawLimit === 'number' && Number.isInteger(rawLimit)
          && rawLimit >= DATASET_LIMIT_MIN && rawLimit <= DATASET_LIMIT_MAX)
          ? rawLimit
          : undefined;
      if (limit === undefined) {
        throw new DatasetError('bad-args', `limit 必须是 ${DATASET_LIMIT_MIN}–${DATASET_LIMIT_MAX} 的整数。`);
      }
      const day = ctx.params['date'] === undefined ? shanghaiToday() : ctx.params['date'];
      if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(day)) {
        throw new DatasetError('bad-args', 'date 必须是 YYYY-MM-DD。');
      }

      const url = hotReasonUrl(day);
      let response: { readonly status: number; readonly body: unknown; readonly bytes?: Uint8Array };
      try {
        const init = { binary: true as const, headers: { 'user-agent': USER_AGENT } };
        response = options.fetch === undefined
          ? await ctx.port.fetchJson(url, init)
          : await options.fetch(url, init);
      } catch (error) {
        throw new DatasetError('upstream-error', `同花顺强势股请求失败：${error instanceof Error ? error.message : String(error)}`);
      }
      if (response.status === 429) {
        throw new DatasetError('rate-limited', '同花顺强势股被限速（HTTP 429）。');
      }
      if (response.status < 200 || response.status >= 300) {
        throw new DatasetError('upstream-error', `同花顺强势股返回 HTTP ${response.status}。`);
      }
      if (response.bytes === undefined) {
        throw new DatasetError('upstream-error', '同花顺强势股响应没有字节体。');
      }
      const text = new TextDecoder('gbk').decode(response.bytes);
      const rows = parseHotReason(text);
      if (rows === undefined) {
        throw new DatasetError('upstream-error', '同花顺强势股响应不认识，接口可能已变。');
      }
      return { date: day, rows: rows.slice(0, limit) } satisfies HotReasonPayload;
    },
  };

  return [hotList, northbound, limitUp, hotReason];
}
