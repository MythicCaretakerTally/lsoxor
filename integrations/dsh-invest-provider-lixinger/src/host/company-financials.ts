// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * A 股个股的年报财务指标（`lixinger:company-financials`）。
 *
 * 上游的财报是**嵌套**结构（`y.ps.toi.t` 逐层），而且不同财报口径支持的指标不同：
 * 银行/证券/保险没有毛利率（`y.ps.gp_m.t` 会 400）。所以指标集合按 `fsTableType`
 * 拼，先查一次基础信息再打对应端点。
 *
 * 比率字段（毛利率/ROE/资产负债率）上游是 0–1，出口折成百分数。
 *
 * @module dsh-invest-provider-lixinger/host/company-financials
 */

import type { DatasetProvider, DatasetReadContext } from 'dsh-invest';
import { AREA_PATHS, PLUGIN_NAME } from '../shared/descriptor.ts';
import {
  COMPANY_FINANCIALS_DATASET,
  type CompanyFinancialsPayload,
  type FinancialPeriodRow,
} from '../shared/dataset.ts';
import { latestWindow } from './clock.ts';
import { fetchCompanyInfo, fsSegmentOf } from './company-info.ts';
import { areaOf, tickerHintOf, tickerOf } from './ticker.ts';
import { LixingerError, classifyLixingerError } from './errors.ts';
import { callLixinger } from './http.ts';
import { dateOf, isRecord, numberOf, percentOf, textOf } from './parse.ts';

/** 要几期年报。 */
const PERIODS = 5;

/**
 * 所有口径、所有地区都支持的指标。
 *
 * 四段式 `[granularity].[tableName].[fieldName].[calc]`：这里只要年报（`y`）的
 * 当期值（`t`）。
 */
const BASE_METRICS = [
  'y.ps.toi.t',
  'y.ps.npatoshopc.t',
  'y.bs.tl_ta_r.t',
  'y.ps.beps.t',
  'y.cfs.ncffoa.t',
] as const;

/** 加权 ROE 只有 A 股口径有；港股/美股带上它整批 400。 */
const ROE_METRIC = 'y.ps.wroe.t';

/** 扣非净利润也只有 A 股口径有；港股/美股同样整批 400。 */
const DEDUCTED_METRIC = 'y.ps.npadnrpatoshaopc.t';

/** 只有非金融口径有毛利率。 */
const GROSS_MARGIN_METRIC = 'y.ps.gp_m.t';

/**
 * 从嵌套响应里取一个指标。
 * @param row - 上游 `data[]` 的一项。
 * @param table - `ps` / `bs` / `cfs`。
 * @param field - 指标名（如 `toi`）。
 * @returns 数值；缺这一层时 undefined（不补 0）。
 */
function metricOf(row: Record<string, unknown>, table: string, field: string): number | undefined {
  const yearly = row['y'];
  if (!isRecord(yearly)) return undefined;
  const group = yearly[table];
  if (!isRecord(group)) return undefined;
  const entry = group[field];
  if (!isRecord(entry)) return undefined;
  return numberOf(entry['t']);
}

/**
 * 一行财报 → 载荷行。
 * @param row - 上游 `data[]` 的一项。
 * @param withGrossMargin - 这个口径要不要毛利率。
 * @returns 行；缺报告期时 undefined。
 */
function periodRowOf(row: Record<string, unknown>, withGrossMargin: boolean): FinancialPeriodRow | undefined {
  // 报告期优先用 `date`（真实财年结束日）：美股的 `standardDate` 是理杏仁的日历归一口径
  // （苹果 FY2026 会写成 2026-12-31），拿它当期间会让表里出现一个不存在的财报期。
  const period = dateOf(row['date']) ?? dateOf(row['standardDate']);
  if (period === undefined) return undefined;
  const reportType = textOf(row['reportType']);
  const grossMargin = withGrossMargin ? percentOf(metricOf(row, 'ps', 'gp_m')) : undefined;
  return {
    period,
    ...(reportType === undefined ? {} : { reportType }),
    ...(metricOf(row, 'ps', 'toi') === undefined ? {} : { revenue: metricOf(row, 'ps', 'toi') }),
    ...(metricOf(row, 'ps', 'npatoshopc') === undefined
      ? {}
      : { netProfit: metricOf(row, 'ps', 'npatoshopc') }),
    ...(metricOf(row, 'ps', 'npadnrpatoshaopc') === undefined
      ? {}
      : { netProfitDeducted: metricOf(row, 'ps', 'npadnrpatoshaopc') }),
    ...(grossMargin === undefined ? {} : { grossMarginPercent: grossMargin }),
    ...(percentOf(metricOf(row, 'ps', 'wroe')) === undefined
      ? {}
      : { roePercent: percentOf(metricOf(row, 'ps', 'wroe')) }),
    ...(percentOf(metricOf(row, 'bs', 'tl_ta_r')) === undefined
      ? {}
      : { debtRatioPercent: percentOf(metricOf(row, 'bs', 'tl_ta_r')) }),
    ...(metricOf(row, 'ps', 'beps') === undefined ? {} : { eps: metricOf(row, 'ps', 'beps') }),
    ...(metricOf(row, 'cfs', 'ncffoa') === undefined
      ? {}
      : { operatingCashFlow: metricOf(row, 'cfs', 'ncffoa') }),
  };
}

/**
 * 造 `lixinger:company-financials`。
 * @param token - 每次读取现解一次 Token。
 * @param now - 毫秒时间戳（测试注入）。
 * @returns dataset。
 */
export function companyFinancialsDataset(token: () => Promise<string>, now: () => number): DatasetProvider {
  return {
    id: COMPANY_FINANCIALS_DATASET,
    plugin: PLUGIN_NAME,
    title: { zh: '财务指标', en: 'Financials' },
    description: {
      zh: '理杏仁年报财务指标：营收/归母净利/扣非/毛利率/ROE/资产负债率/经营现金流（需 Token）',
      en: 'Lixinger annual financials: revenue, net profit, deducted profit, gross margin, ROE, debt ratio, operating cash flow (token required)',
    },
    params: {
      ticker: { type: 'string', description: '代码：A 股 6 位 / 港股 5 位 / 美股大写' },
      market: { type: 'string', description: '市场：cn（默认）/ hk / us' },
    },
    // 年报按季披露，1h 地板 + 6h 缓存足够。
    minIntervalMs: 3_600_000,
    cacheTtlMs: 21_600_000,
    classifyError: classifyLixingerError,
    async read(ctx: DatasetReadContext): Promise<CompanyFinancialsPayload> {
      const area = areaOf(ctx.params['market']);
      if (area === undefined) {
        throw new LixingerError('bad-args', 'market 只能是 cn / hk / us。');
      }
      const ticker = tickerOf(area, ctx.params['ticker']);
      if (ticker === undefined) throw new LixingerError('bad-args', tickerHintOf(area));
      const accessToken = await token();
      const info = await fetchCompanyInfo(ctx, area, ticker, accessToken);
      const segment = fsSegmentOf(info.fsTableType);
      if (segment === undefined) {
        throw new LixingerError(
          'not-covered',
          `理杏仁没有为财报类型 ${info.fsTableType} 提供财务报表端点。`,
        );
      }
      // 只有非金融口径有毛利率；带上它会让银行/证券/保险整批 400。
      const withGrossMargin = info.fsTableType === 'non_financial';
      const metricsList = [
        ...BASE_METRICS,
        ...(area === 'cn' ? [ROE_METRIC, DEDUCTED_METRIC] : []),
        ...(withGrossMargin ? [GROSS_MARGIN_METRIC] : []),
      ];
      const data = await callLixinger(ctx, {
        path: `${AREA_PATHS[area].fs}/${segment}`,
        body: {
          stockCodes: [ticker],
          // 窗口给宽一点，取回后再切最近 5 期。
          //
          // 这里**不能**用 `limit`：上游的 limit 作用在聚合前的报告行上，`limit: 5`
          // 只覆盖最近几个季度，`y` 粒度聚完只剩 1 期（实测 5 / 3 分别得到 1 / 0 行）。
          ...latestWindow(now(), 365 * (PERIODS + 2)),
          metricsList,
        },
        token: accessToken,
        what: '理杏仁财务报表',
      });
      if (!Array.isArray(data)) {
        throw new LixingerError('upstream-error', '理杏仁财务报表缺少 data 数组。');
      }
      const rows = data
        .filter((one): one is Record<string, unknown> => isRecord(one))
        .map((one) => periodRowOf(one, withGrossMargin))
        .filter((one): one is FinancialPeriodRow => one !== undefined)
        .sort((a, b) => b.period.localeCompare(a.period))
        .slice(0, PERIODS);
      return {
        market: area,
        ticker,
        ...(info.name === undefined ? {} : { name: info.name }),
        fsTableType: info.fsTableType,
        rows,
      };
    },
  };
}
