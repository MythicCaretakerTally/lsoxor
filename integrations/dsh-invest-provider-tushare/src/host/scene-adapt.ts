// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 把 TuShare 的原始表格映射成详情页与行情页场景的载荷。
 *
 * TuShare 的列名与理杏仁/东财完全不同（`end_date` / `total_revenue` / `cash_div_tax`），
 * 而场景契约归应用所有 —— 映射放在绑定里，dataset 保持原始表格形状。
 *
 * @module dsh-invest-provider-tushare/host/scene-adapt
 */

import { lenientNumberOf } from './parse.ts';
import { bareCodeOf } from './symbol.ts';

/** 一行上游表格。 */
type Row = Readonly<Record<string, unknown>>;

/** 取数值；认不出的写法当缺失（不编 0）。 */
function num(value: unknown): number | undefined {
  return lenientNumberOf(value);
}

/** 非空字符串。 */
function text(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

/** `20251231` → `2025-12-31`；认不出返回 undefined。 */
function day(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const match = /^(\d{4})(\d{2})(\d{2})$/u.exec(value.trim());
  return match === null ? undefined : `${match[1]}-${match[2]}-${match[3]}`;
}

/** 载荷里的行与标的。 */
function rowsOf(data: unknown): { ticker: string; rows: readonly Row[] } {
  const payload = (data ?? {}) as { ticker?: unknown; rows?: unknown };
  const ticker = typeof payload.ticker === 'string' ? payload.ticker : '';
  const rows = Array.isArray(payload.rows) ? (payload.rows as Row[]) : [];
  return {
    ticker: ticker === '' && typeof rows[0]?.['ts_code'] === 'string'
      ? (rows[0]['ts_code'] as string).split('.')[0] ?? ''
      : ticker,
    rows,
  };
}

/**
 * `tushare:financials`（利润表）→ `instrument:financials`。
 * @param data - dataset 载荷。
 * @returns 场景载荷。
 */
export function toFinancialsScene(data: unknown): { ticker: string; rows: Array<Record<string, unknown>> } {
  const { ticker, rows } = rowsOf(data);
  const out: Array<Record<string, unknown>> = [];
  for (const row of rows) {
    const period = day(row['end_date']) ?? day(row['f_ann_date']) ?? day(row['ann_date']);
    if (period === undefined) continue;
    const revenue = num(row['total_revenue']) ?? num(row['revenue']);
    const netProfit = num(row['n_income_attr_p']) ?? num(row['n_income']);
    const eps = num(row['basic_eps']);
    out.push({
      period,
      ...(revenue === undefined ? {} : { revenue }),
      ...(netProfit === undefined ? {} : { netProfit }),
      ...(eps === undefined ? {} : { eps }),
    });
  }
  return { ticker, rows: out };
}

/**
 * `tushare:dividend` → `instrument:dividend`。
 * @param data - dataset 载荷。
 * @returns 场景载荷。
 */
export function toDividendScene(data: unknown): { ticker: string; rows: Array<Record<string, unknown>> } {
  const { ticker, rows } = rowsOf(data);
  const out: Array<Record<string, unknown>> = [];
  for (const row of rows) {
    const exDate = day(row['ex_date']);
    const date = exDate ?? day(row['end_date']) ?? day(row['ann_date']);
    if (date === undefined) continue;
    const perShare = num(row['cash_div_tax']) ?? num(row['cash_div']);
    out.push({
      date,
      ...(exDate === undefined ? {} : { exDate }),
      ...(perShare === undefined ? {} : { dividendPerShare: perShare }),
    });
  }
  return { ticker, rows: out };
}


/**
 * `tushare:holder-number` → `instrument:shareholder-count`。
 *
 * 上游按公告日给户数；场景按日期升序，并算环比。缺日期/户数的行丢掉。
 * @param data - dataset 载荷。
 * @returns 场景载荷。
 */
export function toHolderCountScene(data: unknown): { ticker: string; rows: Array<Record<string, unknown>> } {
  const { ticker, rows } = rowsOf(data);
  const points: Array<{ date: string; holderNum: number }> = [];
  for (const row of rows) {
    const date = day(row['end_date']) ?? day(row['ann_date']);
    const holderNum = num(row['holder_num']);
    if (date === undefined || holderNum === undefined) continue;
    points.push({ date, holderNum });
  }
  points.sort((a, b) => a.date.localeCompare(b.date));
  return {
    ticker,
    rows: points.map((point, index) => {
      const previous = points[index - 1];
      const changeRatio = previous !== undefined && previous.holderNum > 0
        ? ((point.holderNum - previous.holderNum) / previous.holderNum) * 100
        : undefined;
      return { ...point, ...(changeRatio === undefined ? {} : { changeRatio }) };
    }),
  };
}

/**
 * `tushare:margin-detail` → `market:a-share-margin`。
 *
 * 场景要 `{date, rows:[{ticker,name,marginBalance,marginBuy?,shortBalance?}]}`，单位是元
 * （上游就是元）。名称列 2019-09-10 之前没有，那一段的行会被丢掉。
 * @param data - dataset 载荷。
 * @returns 场景载荷。
 */
export function toMarginScene(data: unknown): { date: string; rows: Array<Record<string, unknown>> } {
  const { rows } = rowsOf(data);
  const date = day(rows[0]?.['trade_date']);
  if (date === undefined) throw new Error('TuShare 的 margin_detail 没有给出交易日');
  const out: Array<Record<string, unknown>> = [];
  for (const row of rows) {
    const ticker = bareCodeOf(row['ts_code']);
    const name = text(row['name']);
    const marginBalance = num(row['rzye']);
    if (ticker === undefined || name === undefined || marginBalance === undefined) continue;
    const marginBuy = num(row['rzmre']);
    const shortBalance = num(row['rqye']);
    out.push({
      ticker,
      name,
      marginBalance,
      ...(marginBuy === undefined ? {} : { marginBuy }),
      ...(shortBalance === undefined ? {} : { shortBalance }),
    });
  }
  return { date, rows: out };
}

/**
 * `tushare:limit-list` → `market:a-share-limit-up`。
 *
 * 上游的 `limit_type` 已在 dataset 层收成 `U`，这里只管折列名：连板数是数字、
 * 首封时间是 `HH:MM:SS`、封单额是元。上游没有「涨停原因」，只有行业，所以 `reason` 缺席。
 * @param data - dataset 载荷。
 * @returns 场景载荷；空池是合法的空列表。
 */
export function toLimitUpScene(
  data: unknown,
): { date?: string; rows: Array<Record<string, unknown>> } {
  const { rows } = rowsOf(data);
  const out: Array<Record<string, unknown>> = [];
  for (const row of rows) {
    const ticker = bareCodeOf(row['ts_code']);
    const name = text(row['name']);
    if (ticker === undefined || name === undefined) continue;
    const price = num(row['close']);
    const changePct = num(row['pct_chg']);
    const streak = num(row['limit_times']);
    const time = text(row['first_time']);
    const industry = text(row['industry']);
    const sealAmount = num(row['fd_amount']);
    out.push({
      ticker,
      name,
      ...(price === undefined ? {} : { price }),
      ...(changePct === undefined ? {} : { changePct }),
      ...(streak === undefined ? {} : { streak }),
      ...(time === undefined ? {} : { time }),
      ...(industry === undefined ? {} : { industry }),
      ...(sealAmount === undefined ? {} : { sealAmount }),
    });
  }
  const date = day(rows[0]?.['trade_date']);
  return { ...(date === undefined ? {} : { date }), rows: out };
}

/**
 * `tushare:daily-basic` → `instrument:company-fundamental`。
 *
 * 取最新交易日的行（上游按日期倒序返回）：PE-TTM / PB / PS-TTM / 股息率（百分数）/
 * 总市值（上游是万元，乘 10000 折成元）/ 收盘价。十年分位这张表没有，留给主源。
 * @param data - dataset 载荷。
 * @returns 场景载荷；没有可用行时只有标的。
 */
export function toCompanyFundamentalScene(data: unknown): Record<string, unknown> {
  const { ticker, rows } = rowsOf(data);
  const latest = [...rows].sort((left, right) =>
    String(right['trade_date'] ?? '').localeCompare(String(left['trade_date'] ?? '')))[0];
  if (latest === undefined) return { ticker };
  const peTtm = num(latest['pe_ttm']);
  const pb = num(latest['pb']);
  const psTtm = num(latest['ps_ttm']);
  const dividendYieldPercent = num(latest['dv_ttm']);
  const totalMv = num(latest['total_mv']);
  const price = num(latest['close']);
  return {
    ticker,
    ...(peTtm === undefined ? {} : { peTtm }),
    ...(pb === undefined ? {} : { pb }),
    ...(psTtm === undefined ? {} : { psTtm }),
    ...(dividendYieldPercent === undefined ? {} : { dividendYieldPercent }),
    ...(totalMv === undefined ? {} : { marketCap: totalMv * 10_000 }),
    ...(price === undefined ? {} : { price }),
  };
}
