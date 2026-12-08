// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 指数 → 跟踪它的场内 ETF。
 *
 * 四条约定：
 * 1. **空是空，不是故障**：指数还没有跟踪基金时返回 `{ index, rows: [] }`，
 *    让 tab 画「暂无」而不是错误态；
 * 2. **429 是限速**：折成 `rate-limited`，别让页面按 5s 地板一直重试；
 * 3. **只保留场内 ETF**：上游的 tracking-fund 里混着场外基金与联接基金，
 *    它们不能进 `eastmoney.*.etf` 这类 venue，否则点开就是「标的不存在」；
 * 4. **Token 每次现解**：用户在设置里换完 Token，下一次读取就生效，不用重启。
 *
 * @module dsh-invest-provider-lixinger/host/tracking-fund
 */

import type { DatasetProvider, DatasetReadContext } from 'dsh-invest';
import { PLUGIN_NAME, TRACKING_FUND_PATH } from '../shared/descriptor.ts';
import {
  TRACKING_FUND_DATASET,
  type TrackingFundPayload,
  type TrackingFundRow,
} from '../shared/dataset.ts';
import { LixingerError, classifyLixingerError } from './errors.ts';
import { callLixinger } from './http.ts';
import { isRecord, textOf } from './parse.ts';

/** 指数是 6 位数字（沪深指数、国证指数都是）。 */
const INDEX_CODE = /^\d{6}$/;

/**
 * 代码 → 交易所（上游不给 `exchange` 时的退路）。
 *
 * 15/16 开头是深市（15 是 ETF，16 是 LOF），50–59 是沪市。推断不出来的就留空，
 * 让调用方别把它点进一个不存在的 venue。
 * @param code - 6 位代码。
 * @returns `sh` / `sz`，或 undefined。
 */
function marketOf(code: string): 'sh' | 'sz' | undefined {
  if (/^(15|16)/.test(code)) return 'sz';
  if (/^5[0-9]/.test(code)) return 'sh';
  return undefined;
}

/**
 * 上游的一行 → ETF 行。
 *
 * 三个判据都要过：
 *
 * 1. **场内**：上游的 `exchange` 是 `sh` / `sz`；`jj` 是场外基金。`jj` 这一档经常
 *    带着「ETF」字样（`嘉实沪深300ETF联接(LOF)C`、`华夏沪深300ETF联接A`），
 *    但它们是申购赎回的联接基金，没有场内价格 —— 放进列表点开就是「标的不存在」。
 *    只在没有 `exchange` 的老响应里退到代码前缀推断。
 * 2. **是 ETF**：名称里带 `ETF` / `交易型开放式`。这一条挡的是挂在交易所的
 *    普通指数基金与 LOF（`汇添富沪深300指数（LOF）A`、`银华沪深300指数A`）——
 *    它们能交易，但不是 ETF，`eastmoney.*.etf` 里没有它们。
 * 3. **不是联接基金**：名称里带 `联接` 的是 ETF 的场外复制品（`鹏华沪深300ETF联接
 *    (LOF)A` 就挂在深交所），它的代码不在场内 ETF 的名单里。
 *
 * @param value - `data[]` 的一项。
 * @returns 是场内 ETF 时返回行，否则 undefined。
 */
function etfRowOf(value: unknown): TrackingFundRow | undefined {
  if (!isRecord(value)) return undefined;
  const code = textOf(value['stockCode']);
  const name = textOf(value['name']) ?? textOf(value['shortName']);
  if (code === undefined || name === undefined) return undefined;
  const exchange = textOf(value['exchange']);
  // 有 exchange 就只信它；`jj`（场外）与不认识的值一律丢弃，不退回前缀猜。
  const market = exchange === undefined
    ? marketOf(code)
    : (exchange === 'sh' || exchange === 'sz' ? exchange : undefined);
  if (market === undefined) return undefined;
  if (!/ETF|交易型开放式/i.test(name)) return undefined;
  // 联接基金是「买 ETF 的场外基金」，名字里必然有 ETF，只有这一个词能把它摘出来。
  if (/联接/.test(name)) return undefined;
  const shortName = textOf(value['shortName']);
  return {
    code,
    name,
    ...(shortName === undefined ? {} : { shortName }),
    market,
  };
}

/**
 * 造 `lixinger:tracking-fund`。
 * @param token - 每次读取现解一次 Token（用户改完设置立刻生效）。
 * @returns dataset。
 */
export function trackingFundDataset(token: () => Promise<string>): DatasetProvider {
  return {
    id: TRACKING_FUND_DATASET,
    plugin: PLUGIN_NAME,
    title: { zh: '相关 ETF', en: 'Related ETFs' },
    description: {
      zh: '理杏仁 tracking-fund：跟踪该指数的场内 ETF（需 Token）',
      en: 'Lixinger tracking funds: on-exchange ETFs tracking this index (token required)',
    },
    params: { index: { type: 'string', description: '6 位指数代码，如 000300' } },
    /*
     * 跟踪关系按季度调整，不是行情：1h 的轮询地板 + 6h 的读缓存已经足够，
     * 别把它塞进 5s 的行情轮询。
     */
    minIntervalMs: 3_600_000,
    cacheTtlMs: 21_600_000,
    classifyError: classifyLixingerError,
    async read(ctx: DatasetReadContext): Promise<TrackingFundPayload> {
      const raw = ctx.params['index'];
      const index = typeof raw === 'string' ? raw.trim() : '';
      if (!INDEX_CODE.test(index)) {
        throw new LixingerError('bad-args', 'index 必须是 6 位指数代码（如 000300）。');
      }
      const data = await callLixinger(ctx, {
        path: TRACKING_FUND_PATH,
        body: { stockCode: index },
        token: await token(),
        what: '理杏仁相关 ETF',
      });
      if (!Array.isArray(data)) {
        throw new LixingerError('upstream-error', '理杏仁相关 ETF 缺少 data 数组。');
      }
      // 空数组是合法空表：这个指数就是没有跟踪基金。
      const rows = data
        .map(etfRowOf)
        .filter((row): row is TrackingFundRow => row !== undefined);
      return { index, rows };
    },
  };
}
