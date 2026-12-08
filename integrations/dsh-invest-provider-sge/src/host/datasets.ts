// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `sge:spot`：上海黄金交易所的金 / 银现货日线。
 *
 * 上游是一个 POST 表单端点，一次回全量历史（2016-12 至今，约 2400 行）。本包按
 * `limit` 取**尾部**（最近的交易日），载荷仍是升序。
 *
 * @module dsh-invest-provider-sge/host/datasets
 */

import type { DatasetProvider, EgressPort } from 'dsh-invest';
import {
  DAILYHQ_PATH,
  DEFAULT_INSTRUMENT,
  LIMIT_DEFAULT,
  LIMIT_MAX,
  LIMIT_MIN,
  MIN_INTERVAL_MS,
  REFERER,
  SGE_BASE,
  SPOT_DATASET,
  USER_AGENT,
  unitOf,
  type SpotPayload,
  type SpotUnit,
} from '../shared/spot.ts';
import { SgeError, parseDailyhq } from './parse.ts';

/** 出站面只用到 fetchJson。 */
type Port = Pick<EgressPort, 'fetchJson'>;

/** 规范化后的参数。 */
export interface SpotParams {
  readonly instrument: string;
  readonly unit: SpotUnit;
  readonly limit: number;
}

/** 合约代码：上游按原样收，本包不改大小写（`mAu` / `iAu` 的写法是上游定的）。 */
function instrumentOf(value: unknown): string {
  if (value === undefined) return DEFAULT_INSTRUMENT;
  const text = typeof value === 'string' ? value.trim() : '';
  if (text === '') throw new SgeError('bad-args', `instrument 必须是非空的合约代码，缺省 ${DEFAULT_INSTRUMENT}。`);
  return text;
}

/** 行数：缺省 250，范围 1–2000。 */
function limitOf(value: unknown): number {
  if (value === undefined) return LIMIT_DEFAULT;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < LIMIT_MIN || value > LIMIT_MAX) {
    throw new SgeError('bad-args', `limit 必须是 ${LIMIT_MIN}–${LIMIT_MAX} 的整数。`);
  }
  return value;
}

/**
 * 校验参数。
 * @param params - 调用方参数（已过 `canonicalParams`）。
 * @returns 规范化后的参数。
 * @throws SgeError `bad-args`。
 */
export function spotParamsOf(params: Readonly<Record<string, unknown>>): SpotParams {
  const instrument = instrumentOf(params['instrument']);
  return { instrument, unit: unitOf(instrument), limit: limitOf(params['limit']) };
}

/**
 * 读全量现货日线。
 *
 * 表单 body 与 Referer 都是上游的硬要求：缺 Referer 时站点直接不给数据。
 * @param port - 出站面。
 * @param instrument - 上游 `instid`。
 * @returns `fetchJson` 解析后的响应体。
 * @throws SgeError `rate-limited` / `upstream-error`。
 */
async function fetchDaily(port: Port, instrument: string): Promise<unknown> {
  let response: Awaited<ReturnType<EgressPort['fetchJson']>>;
  try {
    response = await port.fetchJson(`${SGE_BASE}${DAILYHQ_PATH}`, {
      method: 'POST',
      headers: {
        'user-agent': USER_AGENT,
        referer: REFERER,
        'content-type': 'application/x-www-form-urlencoded; charset=UTF-8',
        accept: 'application/json, text/javascript, */*; q=0.01',
      },
      body: new URLSearchParams({ instid: instrument }).toString(),
    });
  } catch (error) {
    throw new SgeError('upstream-error', `上金所现货日线请求失败：${error instanceof Error ? error.message : String(error)}`);
  }
  if (response.status === 429) throw new SgeError('rate-limited', '上金所现货日线被限流（HTTP 429），请稍后再读。');
  if (response.status < 200 || response.status >= 300) {
    throw new SgeError('upstream-error', `上金所现货日线返回 HTTP ${response.status}。`);
  }
  return response.body;
}

/**
 * 造一个 dataset 面。
 * @param options - 出站可注入（测试）。
 * @returns dataset 列表。
 */
export function sgeDatasets(
  options: {
    readonly fetch?: EgressPort['fetchJson'];
  } = {},
): readonly DatasetProvider[] {
  const portOf = (port: Port): Port => (options.fetch === undefined ? port : { fetchJson: options.fetch });

  const spot: DatasetProvider = {
    id: SPOT_DATASET,
    title: { zh: '上金所现货日线', en: 'SGE spot daily' },
    description: {
      zh: '上海黄金交易所金 / 银现货的日线开高低收（元/克 或 元/千克），按日期升序',
      en: 'Daily OHLC for SGE gold and silver spot in CNY per gram or per kilogram, ascending by date',
    },
    minIntervalMs: MIN_INTERVAL_MS,
    cacheTtlMs: MIN_INTERVAL_MS,
    params: {
      instrument: { type: 'string', description: `合约代码，缺省 ${DEFAULT_INSTRUMENT}（金，元/克）；Ag… 白银为元/千克` },
      limit: { type: 'integer', minimum: LIMIT_MIN, maximum: LIMIT_MAX, description: `最多几行（取最近 N 个交易日），缺省 ${LIMIT_DEFAULT}` },
    },
    async read(ctx) {
      const params = spotParamsOf(ctx.params);
      const rows = parseDailyhq(await fetchDaily(portOf(ctx.port), params.instrument));
      return {
        instrument: params.instrument,
        unit: params.unit,
        rows: rows.length > params.limit ? rows.slice(-params.limit) : rows,
      } satisfies SpotPayload;
    },
  };

  return [spot];
}
