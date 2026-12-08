/**
 * 详情页图表的 `detail.chart.*` 动作。
 *
 * 图表 tab 的 `chart.*` 已经占用，而且它操作的是 chart.json；详情图的状态在
 * SQLite 里，所以用 `detail.chart.*` 命名空间。动作只经由当前详情图端口执行，
 * 不碰图库文档。
 *
 * @module dsh-invest/client/detail-chart-actions
 */

import { codedError, type InvestAction } from '../shared/actions.ts';
import type { ChartInstrument } from '../shared/document.ts';
import type { ActionRegistry } from '../shared/actions/registry.ts';

/** 详情图对动作暴露的最小面。 */
export interface DetailChartActionPort {
  screenshot(): string | null;
  getState(): unknown;
  getTimeframe(): string | undefined;
  setTimeframe(timeframe: string): Promise<void>;
  /** 换标的（结构化身份；详情图自己生成 Vela 串）。 */
  setSymbol?(instrument: ChartInstrument): Promise<void>;
}

/** 新实例的图表 port 查找器（index 在 `apply` 里注册一次）。 */
type DetailChartPortGetter = () => DetailChartActionPort | undefined;

/** 当前聚焦/全局实例的图表 port 查找器（index 在 `apply` 里注册一次）。 */
let portGetter: DetailChartPortGetter | undefined;

/** 取端口;没有就是详情页没挂载。 */
function requirePort(): DetailChartActionPort {
  const port = portGetter?.();
  if (port === undefined) {
    throw codedError('ui-not-ready', '详情页还没打开图表(先打开一只标的)。');
  }
  return port;
}

/** 动作定义。 */
function definitions(): InvestAction[] {
  return [
    {
      name: 'detail.chart.screenshot',
      side: 'client',
      class: 'render',
      title: '截取详情页当前 K 线(PNG,供 agent 查看)',
      args: { type: 'object' },
      idempotency: 'pure',
      timeoutMs: 20_000,
      async run() {
        const dataUrl = requirePort().screenshot();
        if (dataUrl === null) {
          throw codedError('ui-not-ready', '当前渲染器不支持截图,或画布还没画完(可重试)。');
        }
        return { dataUrl };
      },
    },
    {
      name: 'detail.chart.get_state',
      side: 'client',
      class: 'render',
      title: '读详情页当前图表的 VelaWorkspace 状态(指标/画线/图表设置/可视窗口)',
      args: { type: 'object' },
      idempotency: 'pure',
      timeoutMs: 10_000,
      async run() {
        return { state: requirePort().getState() };
      },
    },
    {
      name: 'detail.chart.set_symbol',
      side: 'client',
      class: 'render',
      title: '切换详情页的标的;详情页/自选跟随选中',
      args: {
        type: 'object',
        required: ['venue', 'ticker'],
        properties: {
          venue: { type: 'string', description: '场所 id,例如 binance / tencent' },
          ticker: { type: 'string', description: '源侧 ticker,例如 BTCUSDT / 000002' },
          market: { type: 'string', description: '规范市场键,例如 spot / linear-usdt / stock' },
        },
      },
      idempotency: 'mutable',
      timeoutMs: 20_000,
      async run(args) {
        const record = typeof args === 'object' && args !== null ? args as Record<string, unknown> : {};
        const venue = typeof record['venue'] === 'string' ? record['venue'].trim() : '';
        const ticker = typeof record['ticker'] === 'string' ? record['ticker'].trim() : '';
        const market = typeof record['market'] === 'string' ? record['market'].trim() : '';
        if (venue === '' || ticker === '') throw codedError('bad-args', 'venue 与 ticker 不能为空');
        const instrument: ChartInstrument = { venue, ticker, ...(market === '' ? {} : { market }) };
        const port = requirePort();
        if (port.setSymbol === undefined) throw codedError('ui-not-ready', '当前详情页不支持切标的');
        await port.setSymbol(instrument);
        return { instrument, timeframe: port.getTimeframe() };
      },
    },
    {
      name: 'detail.chart.set_timeframe',
      side: 'client',
      class: 'render',
      title: '切换详情页当前 K 线的周期;状态会写回详情图表数据库',
      args: {
        type: 'object',
        required: ['timeframe'],
        properties: {
          timeframe: { type: 'string', description: 'Vela 周期写法,如 15 / 60 / 240 / D / W' },
        },
      },
      idempotency: 'mutable',
      timeoutMs: 30_000,
      async run(args) {
        const record = typeof args === 'object' && args !== null ? args as Record<string, unknown> : {};
        const timeframe = typeof record['timeframe'] === 'string' ? record['timeframe'].trim() : '';
        if (timeframe === '') throw codedError('bad-args', 'timeframe 不能为空');
        const port = requirePort();
        await port.setTimeframe(timeframe);
        return { timeframe: port.getTimeframe() ?? timeframe, state: port.getState() };
      },
    },
  ];
}

/**
 * 注册详情图动作;重复注册是幂等的(返回一个 no-op disposer)。
 * @param registry - 宿主动作注册表。
 * @returns disposer。
 */
let registered: (() => void) | undefined;
let refs = 0;

export function registerDetailChartActions(
  registry: ActionRegistry,
  getPort?: DetailChartPortGetter,
): () => void {
  if (getPort !== undefined) portGetter = getPort;
  refs += 1;
  if (registered === undefined) {
    const disposers = definitions()
      .filter((action) => registry.get(action.name) === undefined)
      .map((action) => registry.register(action));
    registered = () => {
      for (const dispose of disposers) dispose();
      registered = undefined;
    };
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    refs = Math.max(0, refs - 1);
    if (refs === 0) {
      registered?.();
      if (portGetter === getPort) portGetter = undefined;
    }
  };
}
