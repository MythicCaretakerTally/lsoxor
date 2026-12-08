// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * manifest 骨架 —— 替换 `__slug__`、`__display_*__` 与标记为 TODO 的部分。
 *
 * 这里只演示**最小可用的 history 切面**（图表能画、能翻页）。其余切面按需加：
 * catalog / snapshot / detail / stream / lake / execution，
 * 契约与逐条规则见 https://docs.dsh-invest.com/provider-manifest-fields 与 https://docs.dsh-invest.com/provider-catalog-history。
 */
import type { Bar, HistoryQuery, HistoryFacet, VenueManifest } from 'dsh-invest';
import { marketKey } from 'dsh-invest/identity';

const VENUE = '__slug__';
const MARKET = marketKey('stock');

/** TODO: 换成本包要覆盖的市场族（contract 只允许 perp/future/option 带）。 */
const marketsOf = (): VenueManifest['markets'] => [{
  family: 'stock',
  display: { zh: '__display_zh__', en: '__display_en__' },
  // TODO: 换成真实语法。必须是纯函数：注册期会抽样调用，不得联网。
  symbols: { matches: (symbol) => /^[A-Z][A-Z0-9.]{0,9}$/.test(symbol) },
  // TODO: 真实时钟。缺省 = 连续市场（24×7）。
  clock: {
    timezone: 'America/New_York',
    sessions: [{ open: '09:30', close: '16:00' }],
  },
}];

const historyOf = (): HistoryFacet => ({
  caps: {
    // 周期写法：N+单位（1h / 1y）或 Vela（60 / D / Y），核心都会归一。
    timeframes: ['1d'],
    // TODO: 上游单页的真实上限，不是路由的 5000。
    pageSize: 5000,
    adjust: ['none'],
  },
  async fetch(q: HistoryQuery, port) {
    const { from, to, limit } = q;
    // TODO: 用真实端点替换；limit 是单页量，不要当成总历史。
    const url = `https://api.example.com/bars?symbol=${encodeURIComponent(q.series.symbol)}`;
    const { status, body } = await port.fetchJson(url);
    if (status === 429) throw new Error('rate-limited');
    if (status === 404) throw new Error('not-covered');
    if (status !== 200) throw new Error(`HTTP ${status}`);

    const rows = parseRows(body);
    /*
     * 一页的契约（https://docs.dsh-invest.com/provider-catalog-history §3）：
     *   升序 → 按 eventTime 去重（留最后）→ 裁到 [from, to] → 取尾部 limit 根。
     * 取头部会让图表翻不动页；忽略 to 会让第二页什么都没加。
     */
    const sorted = [...rows].sort((a, b) => a.eventTime - b.eventTime);
    const deduped = new Map<number, (typeof sorted)[number]>();
    for (const bar of sorted) deduped.set(bar.eventTime, bar);
    const inWindow = [...deduped.values()].filter(
      (bar) => (from === undefined || bar.eventTime >= from) && (to === undefined || bar.eventTime <= to),
    );
    const capped = limit !== undefined && inWindow.length > limit
      ? inWindow.slice(inWindow.length - limit)
      : inWindow;
    /*
     * 空数组是**合法的一页**（上市前 / 假期），不要抛、不要 not-covered。
     * 见 https://docs.dsh-invest.com/provider-catalog-history §4。
     */
    return { bars: capped };
  },
  classifyError(error) {
    const message = String(error);
    if (message.includes('rate-limited')) return 'rate-limited';
    if (message.includes('not-covered')) return 'not-covered';
    return 'upstream-error';
  },
});

/**
 * `Bar.eventTime` 是品牌类型 `EpochMs`，而核心没有把构造器 `epochMs()` 从入口导出，
 * 所以本地转换一次。
 *
 * 拒绝 NaN / Infinity：它们会静默污染后面所有区间比较。
 */
function barTime(value: number): Bar['eventTime'] {
  if (!Number.isFinite(value)) throw new TypeError(`bad timestamp: ${String(value)}`);
  return Math.floor(value) as unknown as Bar['eventTime'];
}

/** TODO: 换成真实解析。列序、单位、缺失字段各按 https://docs.dsh-invest.com/provider-catalog-history §5 处理。 */
function parseRows(body: unknown): Bar[] {
  const rows = (body as { data?: unknown }).data;
  if (!Array.isArray(rows)) return [];
  return rows.map((row) => {
    const [time, open, high, low, close, volume] = row as [string, number, number, number, number, number];
    // 日线必须是 00:00 UTC —— 所有市场，包括美股。
    return {
      eventTime: barTime(Date.parse(`${time}T00:00:00Z`)),
      open, high, low, close, volume,
    };
  });
}

/*
 * catalog 只在需要「选择器里能搜到」时加：一个 `list(market, port)` 返回 SymbolRow[]。
 * 契约见 https://docs.dsh-invest.com/provider-manifest-fields 与 https://docs.dsh-invest.com/provider-catalog-history。
 */

export function slugManifests(): VenueManifest[] {
  return [{
    id: VENUE,
    // 插件页与 /provider-status 靠它把 venue 归到这个包；漏了能取数，但那一行会说「未注册」。
    plugin: 'dsh-invest-provider-__slug__',
    display: { zh: '__display_zh__', en: '__display_en__' },
    // 股票/ETF 必须写：缺省会被客户端当 crypto，于是不进图表选择器。
    assetClass: 'equity',
    marketType: 'stock',
    markets: marketsOf(),
    facets: {
      history: historyOf(),
    },
  }];
}

export { MARKET };
