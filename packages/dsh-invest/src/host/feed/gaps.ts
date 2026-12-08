// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 按周期步长找时间轴上的洞。
 *
 * 冷段覆盖与 Router 的区间完整性共用这一份判断：两处要回答的都是「这段里有没有
 * 缺失的 bar」，而不是「行数等不等于期望根数」—— 后者的答案依赖首尾对齐，不同
 * 源之间会天天误报。
 *
 * 容差取 1.5 步，与湖的 `missingSegments` 同一口径：恰好缺一根（收盘延迟、边界
 * 对齐）不该被当成「这段不完整」，缺两根起才算。缺口的两端落在**已有记录的时刻**
 * 上（或请求区间的端点），于是调用方拿到的是「从这根到那根之间没有数据」，不需要
 * 再猜周期。
 *
 * @module dsh-invest/host/feed/gaps
 */

/** 一个缺口（两端闭，单位同 `times`）。 */
export interface BarGap {
  readonly from: number;
  readonly to: number;
}

/** 缺口容差：1.5 个周期。 */
const GAP_FACTOR = 1.5;

/** 一天的毫秒数：日线及以上与分钟级走两种缺口口径。 */
const DAY_MS = 86_400_000;

/**
 * 按交易日历找缺口。
 *
 * `barGaps` 只看时间轴，会把周末/休市当成「缺了」。有了 `feed.calendar` 给出的
 * 开市窗口后，缺口只能落在窗口内：
 *  - 分钟级：逐个窗口跑 `barGaps`，窗口之间的休市不算缺口；
 *  - 日线：按窗口覆盖的**交易日**比较。周末没有窗口，自然不期望 bar；
 *  - 周/月线：按**有交易日的那一周/那个月**比较。整周或整月休市（春节、圣诞）
 *    不算缺口，这一周有窗口却没有 bar 才是缺。
 *
 * @param range - 请求区间（两端闭）。
 * @param windows - 开市窗口（两端半开，升序）。
 * @param times - 已有记录的时刻。
 * @param stepMs - 周期步长（毫秒）。
 * @returns 缺失段；空数组表示窗口内完整。
 */
export function calendarGaps(
  range: { readonly from: number; readonly to: number },
  windows: ReadonlyArray<readonly [number, number]>,
  times: readonly number[],
  stepMs: number,
): BarGap[] {
  if (range.to < range.from) return [];
  const inside = times.filter((time) => time >= range.from && time <= range.to).sort((left, right) => left - right);
  // 整段休市：没有任何窗口，也就没有任何「该有却没有」的 bar。
  if (windows.length === 0) return [];

  if (stepMs >= 2 * DAY_MS) {
    if (stepMs >= 28 * DAY_MS) return periodGaps(range, windows, inside, 'month');
    if (stepMs >= 7 * DAY_MS) return periodGaps(range, windows, inside, 'week');
    return barGaps(range, inside, stepMs);
  }

  if (stepMs >= DAY_MS) {
    /*
     * 日线及以上：窗口按 UTC 日期归并成「交易日」。
     *
     * 日线的 `eventTime` 通常固定在当日 00:00 UTC（A 股/美股都是这个约定），
     * 而窗口起点在同一天的开市时刻 —— 用日期而不是时刻比较，才不会被时区差距
     * 误判成缺口。
     *
     * 连续市场（没有时钟）的窗口会横跨多天，这里按天拆开：否则整段会被当成
     * 一个「交易日」，日线的缺口就永远报不出来。
     */
    const days = new Map<string, { from: number; to: number }>();
    const addDay = (key: string, from: number, to: number): void => {
      const existing = days.get(key);
      days.set(key, existing === undefined ? { from, to } : { from: Math.min(existing.from, from), to: Math.max(existing.to, to) });
    };
    for (const [rawFrom, rawTo] of windows) {
      const from = Math.max(range.from, rawFrom);
      const to = Math.min(range.to, rawTo);
      if (to < from) continue;
      let dayStart = Date.UTC(
        new Date(from).getUTCFullYear(),
        new Date(from).getUTCMonth(),
        new Date(from).getUTCDate(),
      );
      // 窗口右界是半开的：`to` 那一刻不属于这个窗口，别把下一天也算成交易日。
      const lastMoment = to > from ? to - 1 : to;
      while (dayStart <= lastMoment) {
        const key = new Date(dayStart).toISOString().slice(0, 10);
        const segmentFrom = Math.max(from, dayStart);
        const segmentTo = Math.min(lastMoment, dayStart + DAY_MS - 1);
        if (segmentTo >= segmentFrom) addDay(key, segmentFrom, segmentTo);
        dayStart += DAY_MS;
      }
    }
    if (days.size === 0) return [];
    const expected = [...days.entries()].sort(([left], [right]) => left.localeCompare(right));
    const indexOf = new Map(expected.map(([key], index) => [key, index]));
    const bucketSize = Math.max(1, Math.round(stepMs / DAY_MS));
    const covered = new Set<number>();
    for (const time of inside) {
      const index = indexOf.get(new Date(time).toISOString().slice(0, 10));
      if (index !== undefined) covered.add(Math.floor(index / bucketSize));
    }
    const gaps: BarGap[] = [];
    for (let bucket = 0; bucket < Math.ceil(expected.length / bucketSize); bucket += 1) {
      if (covered.has(bucket)) continue;
      const first = expected[Math.min(bucket * bucketSize, expected.length - 1)]![1];
      const last = expected[Math.min((bucket + 1) * bucketSize - 1, expected.length - 1)]![1];
      gaps.push({ from: first.from, to: last.to });
    }
    return gaps;
  }

  const gaps: BarGap[] = [];
  for (const [rawFrom, rawTo] of windows) {
    const from = Math.max(range.from, rawFrom);
    const to = Math.min(range.to, rawTo);
    if (to < from) continue;
    gaps.push(...barGaps(
      { from, to },
      inside.filter((time) => time >= from && time <= to),
      stepMs,
    ));
  }
  return gaps;
}

/**
 * 时刻所在的日历周期键。
 * @param time - 任意时刻。
 * @param kind - 周（ISO 周，键为周一日期）或月（键为年月）。
 * @returns 周期键。
 */
function periodKeyOf(time: number, kind: 'week' | 'month'): string {
  const date = new Date(time);
  if (kind === 'month') return `${date.getUTCFullYear()}-${date.getUTCMonth()}`;
  const daysSinceMonday = (date.getUTCDay() + 6) % 7;
  return String(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) - daysSinceMonday * DAY_MS);
}

/**
 * 周/月线缺口：只要求「有交易日的周期」里有 bar。
 *
 * 与日线同一套开市窗口，只是把交易日折成它所在的周/月。休市整周（春节）因此
 * 不会像 `barGaps` 那样被当成 14 天的缺口。
 * @param range - 请求区间（两端闭）。
 * @param windows - 开市窗口（两端半开，升序）。
 * @param times - 已有记录的时刻。
 * @param kind - 周或月。
 * @returns 缺失段；空数组表示每个有交易的周期都有 bar。
 */
function periodGaps(
  range: { readonly from: number; readonly to: number },
  windows: ReadonlyArray<readonly [number, number]>,
  times: readonly number[],
  kind: 'week' | 'month',
): BarGap[] {
  const expected = new Map<string, { from: number; to: number }>();
  for (const [rawFrom, rawTo] of windows) {
    const from = Math.max(range.from, rawFrom);
    const to = Math.min(range.to, rawTo);
    if (to < from) continue;
    let dayStart = Date.UTC(
      new Date(from).getUTCFullYear(),
      new Date(from).getUTCMonth(),
      new Date(from).getUTCDate(),
    );
    const lastMoment = to > from ? to - 1 : to;
    while (dayStart <= lastMoment) {
      const segmentFrom = Math.max(from, dayStart);
      const segmentTo = Math.min(lastMoment, dayStart + DAY_MS - 1);
      if (segmentTo >= segmentFrom) {
        const key = periodKeyOf(dayStart, kind);
        const existing = expected.get(key);
        expected.set(key, existing === undefined
          ? { from: segmentFrom, to: segmentTo }
          : { from: Math.min(existing.from, segmentFrom), to: Math.max(existing.to, segmentTo) });
      }
      dayStart += DAY_MS;
    }
  }
  if (expected.size === 0) return [];
  const covered = new Set(times.map((time) => periodKeyOf(time, kind)));
  return [...expected.entries()]
    .filter(([key]) => !covered.has(key))
    .map(([, span]) => span)
    .sort((left, right) => left.from - right.from);
}

/**
 * 找 `[range.from, range.to]` 内按步长算的缺口。
 * @param range - 请求区间（两端闭）。
 * @param times - 已有记录的时刻，升序；空数组表示一根都没有。
 * @param stepMs - 周期步长（毫秒）。
 * @returns 缺失段；空数组表示完整。
 */
export function barGaps(
  range: { readonly from: number; readonly to: number },
  times: readonly number[],
  stepMs: number,
): BarGap[] {
  if (range.to < range.from) return [];
  const tolerance = stepMs * GAP_FACTOR;
  if (times.length === 0) return [{ from: range.from, to: range.to }];
  const first = times[0]!;
  const last = times[times.length - 1]!;
  const gaps: BarGap[] = [];
  if (range.from < first && first - range.from > tolerance) {
    gaps.push({ from: range.from, to: first });
  }
  let previous = first;
  for (const time of times) {
    if (time - previous > tolerance) gaps.push({ from: previous, to: time });
    previous = time;
  }
  if (range.to > last && range.to - last > tolerance) {
    gaps.push({ from: last, to: range.to });
  }
  return gaps;
}
