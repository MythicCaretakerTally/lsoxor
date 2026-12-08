/**
 * 场景二(改版):agent 说「加一条 EMA」,而**面板可以关着**。
 *
 * 这一条钉的是「动作分三类」之后的新合同:`chart.apply_script` 在宿主侧执行,结果
 * 落在工作区的 `chart.json` 里,用户下次打开图表页就能看到。所以整条链里**没有
 * 客户端面**:broker 连 `client` 都没给 —— 这正是「会话 A 在后台」的宿主视角。
 *
 * 与 `tests/host/charts/actions.spec.ts` 的分工:那边按动作逐条钉行为(失败码、
 * 投影、文档不动),这里钉**整条链**:工具 → 代理 → 按工作区解析的图库 → 原子写 →
 * 磁盘上的 chart.json。中间只有两个替身:行情面与 pine 引擎(它们连网络/子插件)。
 *
 * @module tests/host/charts/chain
 */

import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { registerChartDocumentActions } from '../../../src/host/charts/actions.ts';
import { createChartsStore, type ChartsStore } from '../../../src/host/charts/index.ts';
import { createActionRegistry } from '../../../src/shared/actions/registry.ts';
import { createBroker } from '../../../src/host/actions/broker.ts';
import { invoke } from '../../../src/host/actions/tool.ts';
import type { HostFeed } from '../../../src/host/feed/index.ts';
import type { IndicatorBar } from '../../../src/shared/indicator/engine.ts';
import { createIndicatorEngineRegistry } from '../../../src/shared/indicator/registry.ts';

/** 两根 K 线:空 bars 上脚本动作会拒绝(那会把「没数据」伪装成成功)。 */
const BARS: IndicatorBar[] = [
  { time: 1000, open: 1, high: 2, low: 1, close: 2 },
  { time: 2000, open: 2, high: 3, low: 2, close: 3 },
];

/** 一个固定产出的行情面。 */
const feed: HostFeed = {
  async bars() {
    return { bars: BARS, asOf: 1 };
  },
  // 脚本动作只用 bars;符号枚举是为了满足宿主行情面的形状。
  async symbols() {
    return { symbols: [], asOf: 1 };
  },
};

let dir: string | undefined;

afterEach(async () => {
  if (dir !== undefined) await rm(dir, { recursive: true, force: true });
  dir = undefined;
});

describe('场景二全栈:关掉页面也能把指标写进 chart.json', () => {
  it('invest_action → broker → 图库 → 原子写 → 磁盘(全程没有客户端)', async () => {
    dir = await mkdtemp(join(tmpdir(), 'dsh-invest-apply-ema-host-'));
    const charts: ChartsStore = createChartsStore({ root: dir, warn: () => {} });
    // 第一次 list 会建默认图;「当前图」由索引的 active 决定(页面最后一次写的就是它)。
    const list = await charts.list();
    const slug = list.active ?? list.charts[0]?.slug;
    if (slug === undefined) throw new Error('图库没有给出当前图');

    const hostActions = createActionRegistry();
    const indicatorEngines = createIndicatorEngineRegistry();
    // pine 引擎由子插件提供;这里替身它的产出(输入是文档的标的与周期)。
    indicatorEngines.register({
      language: 'pine',
      side: 'host',
      capabilities: { incremental: false, visibleRange: false, inputs: false },
      run: async (source, bars) => ({
        plots: [{ title: 'EMA', values: bars.map((_bar, index) => index + 1) }],
        warnings: source.includes('未声明') ? [{ line: 3, message: '未声明变量' }] : [],
      }),
    });
    registerChartDocumentActions({
      registry: hostActions,
      charts: async () => charts,
      feed: async () => feed,
      venue: (id) => ({
        id,
        timeframes: ['1', '60', 'D'],
        maxLimit: 5000,
        clock: { timezone: 'Asia/Shanghai', sessions: [{ open: '09:30', close: '15:00' }] },
      }),
      indicatorEngines,
    });

    /*
     * 刻意**不**给 `client`:会话 A 在后台、面板没开、页面在别的会话,都是同一个
     * 宿主视角 —— 这些动作根本不看那一面。
     */
    const broker = createBroker({ hostActions, clientActions: () => [] });

    const result = await invoke(
      broker,
      { name: 'chart.apply_script', args: { source: 'plot(ta.ema(close, 20))', title: 'EMA' } },
      { sessionId: 'session-a', cwd: dir },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(`动作失败:${String(result.code)} ${result.message}`);

    const file = join(dir, '.dsh', 'invest', 'charts', slug, 'chart.json');
    const written = JSON.parse(await readFile(file, 'utf8')) as {
      revision: number;
      studies: Array<{ language: string; title: string; source: string }>;
    };
    expect(written.studies).toHaveLength(1);
    expect(written.studies[0]).toMatchObject({
      language: 'pine',
      title: 'EMA',
      source: 'plot(ta.ema(close, 20))',
    });
    expect(written.revision).toBeGreaterThan(0);

    // 工具结果里也带上了投影:agent 不必打开界面就能知道自己写进去了什么。
    const rendered = result.result as { projection?: { series?: Array<{ title: string }> } };
    expect(rendered.projection?.series?.[0]?.title).toBe('EMA');
  });
});
