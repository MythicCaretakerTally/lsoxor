/**
 * 腾讯 K 线响应的解析。
 *
 * 上游把价格/成交量给成**字符串**,而且两套端点的列序不同:
 *
 *  · 日/周/月:`[date, open, close, high, low, volume]`(第 2 列是 close);
 *  · 分钟:`[YYYYMMDDHHMM, open, close, high, low, volume, {}, ...]`。
 *
 * 两套都**不是** OHLC 顺序。这种错误最贵:图能画出来、数字全错,而且下一根
 * 收盘与上一根开盘对不上时才会被发现。所以列序写在这里,测试钉住它。
 *
 * 日线的时间戳固定为该交易日的 `00:00 UTC`:核心的 HostFeed / 自选把日界对齐到
 * UTC,用上海零点会让每个交易日都被自选判成「缺少今日」。
 *
 * @module dsh-invest-provider-tencent-finance/host/parse
 */

import type { FeedBar } from 'dsh-invest';

/** 日线周期(腾讯的写法)。 */
export type TencentPeriod = 'day' | 'week' | 'month';

/** 分钟周期(腾讯的写法,也是响应里的 key)。 */
export type TencentMinute = 'm1' | 'm5' | 'm15' | 'm30' | 'm60';

/** 能识别的周期,顺序即 parse 的探测顺序。 */
const PERIODS: readonly TencentPeriod[] = ['day', 'week', 'month'];

/** 能识别的分钟周期。 */
const MINUTES: readonly TencentMinute[] = ['m1', 'm5', 'm15', 'm30', 'm60'];

/** 复权方式。`none` 对应上游的不复权 key（就是裸的 `day` / `week` / `month`）。 */
export type TencentAdjust = 'qfq' | 'hfq' | 'none';

/**
 * 成交量 → 股。
 *
 * 腾讯的成交量单位**按板块分**：科创板（688/689）给的就是股，其余（沪深主板、
 * 创业板、B 股、ETF、指数）是手。按手一律乘 100 会让科创板成交额大 100 倍，
 * 而份额（588）是手、不能跟着 688 一起算。
 * @param symbol - 腾讯 symbol（`sh688001`）。
 * @param volume - 上游成交量。
 * @returns 股。
 */
export function volumeToShares(symbol: string, volume: number): number {
  return /^sh(688|689)/.test(symbol) ? volume : volume * 100;
}

/**
 * 日线响应里可接受的数组 key，按优先级。
 *
 * **两类标的的 key 不同**：除过权的返回 `qfqday` / `hfqday`，从未除过权的（以及
 * 指数）只返回裸的 `day` —— 那时复权价与原始价相同。只认复权 key 会把后一类
 * 静默丢成空图。
 * @param period - 日 / 周 / 月。
 * @param adjust - 请求的复权方式。
 * @returns 依次尝试的 key。
 */
function dailyKeys(period: TencentPeriod, adjust: TencentAdjust): readonly string[] {
  if (adjust === 'none') return [period];
  return [`${adjust}${period}`, period];
}

/**
 * 把上游的一个数字字段读成有限数。
 *
 * 只认**数**或非空数字字符串。腾讯把每一列都给成字符串,所以字符串是常态;
 * 但 `Number('')` / `Number(' ')` / `Number(null)` 都是 0 —— 照单全收会把
 * 「上游漏了一列」画成价格为 0 的 K 线。`"-"` 这类占位符也必须拒绝。
 * @param value - 上游字段。
 * @param where - 出错时指回哪一行/哪个字段。
 * @returns 有限数。
 */
export function numberOf(value: unknown, where: string): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  throw new Error(`${where} 不是数字:${String(value)}`);
}

/** 响应顶层必须是对象。 */
function recordOf(payload: unknown): Record<string, unknown> {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    throw new Error('腾讯响应不是对象。');
  }
  return payload as Record<string, unknown>;
}

/** 非 0 的 `code` 是上游自己报的错。 */
function checkCode(payload: Record<string, unknown>): void {
  const code = payload['code'];
  if (code === undefined || code === 0 || code === '0') return;
  const msg = typeof payload['msg'] === 'string' && payload['msg'].trim() !== ''
    ? `:${payload['msg']}`
    : '';
  throw new Error(`腾讯返回 code=${String(code)}${msg}`);
}

/** `data` 必须是对象(空对象也会在后面报「没有数据」)。 */
function dataOf(payload: unknown): Record<string, unknown> {
  const record = recordOf(payload);
  checkCode(record);
  const data = record['data'];
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    throw new Error('腾讯没有数据。');
  }
  return data as Record<string, unknown>;
}

/** 响应里的标的与它那一个节点。请求只带一个 symbol,所以取第一个 key 就够。 */
function nodeOfPayload(payload: unknown): { symbol: string; node: Record<string, unknown> } {
  const data = dataOf(payload);
  const symbol = Object.keys(data)[0];
  if (symbol === undefined) throw new Error('腾讯没有数据。');
  const node = data[symbol];
  if (typeof node !== 'object' || node === null || Array.isArray(node)) {
    throw new Error(`腾讯没有 ${symbol} 的数据。`);
  }
  return { symbol, node: node as Record<string, unknown> };
}

/**
 * 上游这个 `symbol` 到底存不存在。
 *
 * 空数组有两种完全不同的含义,而**响应本身把它们长得一模一样**:
 *  - 代码不存在(同一包络里 `qt[symbol]` 也是空数组);
 *  - 代码存在,但这段区间没有交易日(上市前 / 长假 / 停牌)。
 *
 * 把后者当成错误会毁掉图表的**回溯分页**:Vela 为凑够一屏会一页页往上市日之前
 * 请求,那一页返回空是正常终止条件;一旦变成 502,已画出的那批也会被丢掉。
 * 所以只有 `qt[symbol]` **明确是空数组**时才判成"代码不存在"。
 * @param node - `data[symbol]` 节点。
 * @param symbol - 腾讯 symbol。
 * @returns 上游是否认识这个代码。
 */
function instrumentKnown(node: Record<string, unknown>, symbol: string): boolean {
  const qt = node['qt'];
  if (typeof qt !== 'object' || qt === null || Array.isArray(qt)) return true;
  const row = (qt as Record<string, unknown>)[symbol];
  if (!Array.isArray(row)) return true;
  return row.length > 0;
}

/**
 * 读一段 K 线数组;缺了给可读原因,空了交给调用方按 `qt` 判别。
 * @param node - `data[symbol]` 节点。
 * @param keys - 可接受的数组 key(如 `qfqday` / `day`)。
 * @param symbol - 腾讯 symbol(错误文案用)。
 * @param period - 周期名(错误文案用)。
 * @returns 行;可能是空数组。
 */
function rowsOf(
  node: Record<string, unknown>,
  keys: readonly string[],
  symbol: string,
  period: string,
): unknown[][] {
  const key = keys.find((candidate) => Array.isArray(node[candidate]));
  if (key === undefined) throw new Error(`腾讯没有 ${symbol} 的 ${period} 数据。`);
  const rows = node[key] as unknown[];
  return rows.map((row, index) => {
    if (!Array.isArray(row)) throw new Error(`腾讯第 ${index} 行不是数组。`);
    return row;
  });
}

/**
 * 空区间 → 空结果;空区间 + 上游不认识这个代码 → 带原因的失败。
 * @param node - `data[symbol]` 节点。
 * @param symbol - 腾讯 symbol。
 * @param period - 周期名。
 * @returns 空时返回空数组。
 * @throws 代码不存在时。
 */
function emptyOrUnknown(
  node: Record<string, unknown>,
  symbol: string,
  period: string,
): [] {
  if (!instrumentKnown(node, symbol)) {
    throw new Error(`腾讯没有 ${symbol} 的 ${period} 数据(代码可能不存在)。`);
  }
  return [];
}

/**
 * epoch 毫秒 → `YYYY-MM-DD`(UTC 日界)。
 *
 * 日线请求与湖驱动共用这一条:两处各写一次 `toISOString()` 迟早会漂。
 * @param time - epoch 毫秒。
 * @returns 日期串。
 */
export function utcDateOfTime(time: number): string {
  return new Date(time).toISOString().slice(0, 10);
}

/** `YYYY-MM-DD` → 该日 00:00 UTC。 */
function utcDateOf(value: unknown, where: string): number {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error(`${where}的日期不合法:${String(value)}`);
  }
  const time = Date.parse(`${value}T00:00:00Z`);
  if (!Number.isFinite(time)) throw new Error(`${where}的日期不合法:${value}`);
  return time;
}

/** `YYYYMMDDHHMM`(北京时间)→ epoch 毫秒。 */
function beijingMinuteOf(value: unknown, where: string): number {
  if (typeof value !== 'string') throw new Error(`${where}的时间不合法:${String(value)}`);
  const match = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(value);
  if (match === null) throw new Error(`${where}的时间不合法:${value}`);
  const [, year, month, day, hour, minute] = match;
  const time = Date.parse(`${year}-${month}-${day}T${hour}:${minute}:00+08:00`);
  if (!Number.isFinite(time)) throw new Error(`${where}的时间不合法:${value}`);
  return time;
}

/**
 * 按开盘时间升序、同一时间只留最后一条。
 *
 * 分页/区间请求可能给出重复或乱序的同一根 K 线;留最后一条,因为正在形成的
 * 蜡烛会变,旧的一份已经被新的一份取代。
 * @param bars - 上游顺序可能乱、可能重复。
 * @returns 新数组。
 */
export function normalizeBars(bars: readonly FeedBar[]): FeedBar[] {
  const byTime = new Map<number, FeedBar>();
  for (const bar of bars) byTime.set(bar.time, bar);
  return [...byTime.values()].sort((a, b) => a.time - b.time);
}

/**
 * 解析日 / 周 / 月 K 线。
 * @param payload - `fqkline/get` / `newfqkline/get` 的响应。
 * @param symbol - 腾讯 symbol。
 * @param period - `day` / `week` / `month`。
 * @returns 升序、去重的 K 线。
 */
export function parseDaily(
  payload: unknown,
  symbol: string,
  period: TencentPeriod,
  adjust: TencentAdjust = 'qfq',
): FeedBar[] {
  const { node } = nodeOfPayload(payload);
  const rows = rowsOf(node, dailyKeys(period, adjust), symbol, period);
  if (rows.length === 0) return emptyOrUnknown(node, symbol, period);
  return normalizeBars(rows.map((row, index) => {
    const where = `腾讯第 ${index} 行`;
    if (row.length < 6) throw new Error(`${where}不足 6 列`);
    const close = numberOf(row[2], `${where}的 close`);
    const volume = numberOf(row[5], `${where}的 volume`);
    return {
      time: utcDateOf(row[0], where),
      open: numberOf(row[1], `${where}的 open`),
      close,
      high: numberOf(row[3], `${where}的 high`),
      low: numberOf(row[4], `${where}的 low`),
      // 腾讯的 volume 单位按板块分（科创板是股、其余是手，见 volumeToShares）。
      // 自选会用 volume×price 算成交额，单位错一个板块就差两个数量级。
      // 折出来的成交额是近似值（用收盘价，不是逐笔均价），比单位错接近真实值。
      volume,
      quoteVolume: volumeToShares(symbol, volume) * close,
    };
  }));
}

/**
 * 解析分钟 K 线。
 * @param payload - `mkline` 的响应。
 * @param symbol - 腾讯 symbol。
 * @param minute - `m1` / `m5` / `m15` / `m30` / `m60`。
 * @returns 升序、去重的 K 线。
 */
export function parseMinute(payload: unknown, symbol: string, minute: TencentMinute): FeedBar[] {
  const { node } = nodeOfPayload(payload);
  const rows = rowsOf(node, [minute], symbol, minute);
  if (rows.length === 0) return emptyOrUnknown(node, symbol, minute);
  return normalizeBars(rows.map((row, index) => {
    const where = `腾讯第 ${index} 行`;
    if (row.length < 6) throw new Error(`${where}不足 6 列`);
    return {
      time: beijingMinuteOf(row[0], where),
      open: numberOf(row[1], `${where}的 open`),
      close: numberOf(row[2], `${where}的 close`),
      high: numberOf(row[3], `${where}的 high`),
      low: numberOf(row[4], `${where}的 low`),
      volume: numberOf(row[5], `${where}的 volume`),
    };
  }));
}

/**
 * 从响应本身认出周期并解析。
 *
 * `Venue.parse(payload)` 拿不到 query,而腾讯的响应 key 已经说明了它是日线还是
 * 分钟线(`qfqday` / `day` / `m5`)。所以这里不需要第二个参数。
 * @param payload - 任一腾讯 K 线响应。
 * @returns 升序、去重的 K 线。
 */
export function parseTencent(payload: unknown, adjust: TencentAdjust = 'qfq'): FeedBar[] {
  const { symbol, node } = nodeOfPayload(payload);
  for (const period of PERIODS) {
    if (dailyKeys(period, adjust).some((key) => Array.isArray(node[key]))) {
      return parseDaily(payload, symbol, period, adjust);
    }
  }
  for (const minute of MINUTES) {
    if (Array.isArray(node[minute])) return parseMinute(payload, symbol, minute);
  }
  throw new Error(`腾讯 ${symbol} 的响应里没有数据或没有可识别的 K 线数组。`);
}
