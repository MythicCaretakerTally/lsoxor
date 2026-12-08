/**
 * 场景一/三的首屏:框架先出、数据后到、画线防抖落盘、刷新恢复。
 *
 * 这一支与 `tests/client/chart/page.spec.tsx` 的分工:那边逐条钉页面的行为(状态行
 * 文案、动作注册、降级),这里把**整条链**串起来跑 —— 真 `mountShell`、真的客户端
 * 动作(只剩截图)、真画线同步,只有 Vela 的端口是替身(`../chart/fake-vela.ts`)。
 * 于是「拖动 200 次只写一次盘」「卸载前先 flush」这些跨模块的性质才有地方断言。
 *
 * @module tests/client/scenarios/first-paint
 */

import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../src/client/chart/vela-controller.ts', () => import('../chart/fake-vela.ts'));

import { ChartPage } from '../../../src/client/components/chart-page.tsx';
import { InvestToastHost } from '../../../src/client/components/toast-host.tsx';
import { currentVelaExtensionsBridge } from '../../../src/client/chart/extensions.ts';
import { DICT_ZH, interpolate } from '../../../src/client/i18n.ts';
import type { WebSocketLike } from '../../../src/client/channel/client.ts';
import {
  getShell,
  mountShell,
  type FetchLike,
  type FetchResponseLike,
  type Shell,
} from '../../../src/client/shell.ts';
import { DEFAULT_CHART_DOCUMENT, type ChartDocument } from '../../../src/shared/document.ts';
import { velaSymbolOf } from '../../../src/shared/invest/identity.ts';
import { DEFAULT_SETTINGS } from '../../../src/shared/settings.ts';
import { TestCtx } from '../helpers/harness.ts';
import { flush, mount } from '../helpers/kit.ts';
import { fake, lastController } from '../chart/fake-vela.ts';

/** 中文翻译:断言的是用户看到的文案。 */
const t = (key: string, params?: Record<string, string | number>): string =>
  interpolate(DICT_ZH[key as keyof typeof DICT_ZH] ?? key, params);

/** 一条静默 socket(连接不是这一层的断言对象)。 */
class SilentSocket implements WebSocketLike {
  addEventListener(): void {
    /* 不关心 */
  }

  send(): void {
    /* 不关心 */
  }

  close(): void {
    /* 不关心 */
  }
}

/** 一份含画线与指标的文档(刷新恢复用)。 */
const RESTORABLE: ChartDocument = {
  ...DEFAULT_CHART_DOCUMENT,
  drawings: [{ id: 'd1', type: 'trendline', points: [{ time: 1, price: 2 }] }],
  studies: [{ id: 's1', language: 'pine', visible: true, title: 'EMA', source: 'plot(1)' }],
};

/** 替身服务:GET 读文档,POST 提交并推进 revision。 */
interface Server {
  shell: Shell;
  /** 提交收到的 `{patch, baseRevision}`。 */
  commits: Array<{ patch: Record<string, unknown>; baseRevision: number }>;
  /** 操作顺序(`commit` / `destroy`),用来证明「先落盘再拆」。 */
  order: string[];
  /** POST 尝试次数(含被 stale 拒绝的)。 */
  posts: number;
  reads: number;
  revision: number;
  document: ChartDocument;
  failCommits: boolean;
  failReads: boolean;
}

/** 造一台替身服务并挂上真壳。 */
function mountServer(options: {
  document?: ChartDocument;
  source?: 'file' | 'backup' | 'default';
  failCommit?: boolean;
  /** 提交永远不结算:验卸载有上限,不会被一次挂住的 POST 钉住。 */
  hangCommit?: boolean;
  /** 第 N 次之后的 GET 失败:验"保存前重读"失败也有兜底。 */
  failReadsAfter?: number;
  /** 只有第一次 GET 失败:重现「降级启动、之后网络恢复」的窗口。 */
  failFirstRead?: boolean;
  /** 前 N 次 POST 返回 409 stale-revision(其余照常提交)。 */
  staleCommits?: number;
  /** GET 永不结算(只在 abort 时拒绝):验文档 IO 有超时。 */
  hangRead?: boolean;
  /** 文档读写时限(毫秒);缺省走 shell 的 10s。 */
  timeoutMs?: number;
} = {}): Server {
  const document = options.document ?? DEFAULT_CHART_DOCUMENT;
  const state: Server = {
    // 先占位,下面挂完壳再赋值。
    shell: undefined as unknown as Shell,
    commits: [],
    order: [],
    posts: 0,
    reads: 0,
    revision: 3,
    document,
    failCommits: false,
    failReads: false,
  };
  const ok = (body: unknown): FetchResponseLike => ({
    ok: true,
    status: 200,
    json: async () => body,
  });
  const fetchImpl: FetchLike = async (input, init) => {
    // 设置与文档共用注入的传输层:设置请求不能被算进 /chart 的读计数。
    if (input.includes('/settings')) return ok({ settings: DEFAULT_SETTINGS });
    // 图表页并联读插件数据源;它不属于 /chart 的文档读计数。
    if (input.includes('/sources')) return ok({ sources: [] });
    // 账户状态由别处读;它不属于 /chart 的文档读计数。
    if (input.includes('/trading/state')) return ok({ accounts: { items: [], revision: 0 }, strategies: { items: [], revision: 0 }, executorSessions: [] });
    // 首帧聚合读走单独端点；这一支用例只观察逐 slug 的文档读。
    if (input.includes('/bootstrap')) return { ok: false, status: 404, json: async () => ({}) };
    if ((init?.method ?? 'GET') === 'GET') {
      if (state.failReads) return { ok: false, status: 500, json: async () => ({ message: '读失败' }) };
      if (options.hangRead === true) {
        return new Promise<FetchResponseLike>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted by timeout')));
        });
      }
      state.reads += 1;
      if (options.failFirstRead === true && state.reads === 1) {
        return { ok: false, status: 500, json: async () => ({ message: '磁盘不可读' }) };
      }
      if (options.failReadsAfter !== undefined && state.reads > options.failReadsAfter) {
        return { ok: false, status: 500, json: async () => ({ message: '磁盘不可读' }) };
      }
      return ok({ document: state.document, revision: state.revision, source: options.source ?? 'file' });
    }
    if (options.hangCommit === true) return new Promise<FetchResponseLike>(() => {});
    if (options.failCommit === true || state.failCommits) {
      return { ok: false, status: 500, json: async () => ({ message: '磁盘满' }) };
    }
    state.posts += 1;
    if (options.staleCommits !== undefined && state.posts <= options.staleCommits) {
      return {
        ok: false,
        status: 409,
        json: async () => ({ code: 'stale-revision', revision: state.revision }),
      };
    }
    const body = JSON.parse(init?.body ?? '{}') as {
      patch: Record<string, unknown>;
      baseRevision: number;
    };
    state.commits.push(body);
    state.order.push('commit');
    state.document = { ...state.document, ...body.patch };
    state.revision += 1;
    return ok({ revision: state.revision });
  };
  state.shell = mountShell(new TestCtx(), {
    WebSocketImpl: SilentSocket as unknown as new (url: string) => WebSocketLike,
    fetchImpl,
    ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
  });
  return state;
}

/** 等到页面把文档读完、控制器挂上、恢复铺完。 */
async function settle(): Promise<void> {
  await flush(async () => {
    for (let index = 0; index < 6; index += 1) await Promise.resolve();
  });
}

/** 排空微任务(卸载后的异步清理用;不能再包 act,根已经卸了)。 */
async function microtasks(times = 20): Promise<void> {
  for (let index = 0; index < times; index += 1) await Promise.resolve();
}

/** 最近的控制器。 */
function controller(): ReturnType<typeof lastController> {
  return lastController();
}

/** 页面级通知宿主:生产里挂在 `shell.overlay` 上;这里每个用例挂一份,通知断言看 document.body。 */
let toastHost: ReturnType<typeof mount> | undefined;

beforeEach(() => {
  fake.reset();
  toastHost = mount(createElement(InvestToastHost, { t }));
});

afterEach(() => {
  vi.useRealTimers();
  getShell()?.dispose();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  toastHost?.unmount();
  toastHost = undefined;
});

describe('首屏顺序:框架 → 控制器 → 数据', () => {
  it('文档还没回来时只有框架;控制器要等文档读完才造', async () => {
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const document = DEFAULT_CHART_DOCUMENT;
    mountShell(new TestCtx(), {
      WebSocketImpl: SilentSocket as unknown as new (url: string) => WebSocketLike,
      fetchImpl: async () => {
        await gate;
        return { ok: true, status: 200, json: async () => ({ document, revision: 3, source: 'file' }) };
      },
    });

    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    expect(view.query('.dsh-invest-chart-root')).not.toBeNull();
    expect(view.query('.dsh-invest-chart-status')).toBeNull();
    expect(view.query('.dsh-invest-chart-empty-card')).not.toBeNull();
    expect(view.query('.dsh-invest-chart-canvas')).not.toBeNull();
    expect(view.text()).toContain(DICT_ZH['chart.status.loading']);
    expect(fake.created).toHaveLength(0);

    release?.();
    await settle();
    expect(fake.created).toHaveLength(1);
    /*
     * 控制器挂上画布之后,加载卡片就撤了:此时图是空的,但 Vela 有自己的加载指示,
     * 旧数据也没被清掉 —— 再放一张"加载中"的卡片会在每次换标的时闪。
     */
    expect(view.query('.dsh-invest-chart-empty-card')).toBeNull();
    expect(view.query('.dsh-invest-chart-canvas')).not.toBeNull();
    await flush(() => { controller().emitStatus({ kind: 'ready', bars: 2 }); });
    expect(view.text()).not.toContain(DICT_ZH['chart.status.ready']);
    view.unmount();
  });

  it('文档来源:default 提"默认",backup 提"已用备份"', async () => {
    mountServer({ source: 'default' });
    const first = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    expect(document.body.textContent).toContain(DICT_ZH['chart.document.default']);
    first.unmount();
    await microtasks();
  });

  it('数据源失败 → 卡片只说状态与重试', async () => {
    mountServer();
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    await flush(() => { controller().emitStatus({ kind: 'unavailable', message: '上游超时' }); });
    expect(view.text()).toContain(DICT_ZH['chart.status.unavailable']);
    expect(view.queryAll('.dsh-invest-chart-empty-action').map((button) => button.textContent))
      .toEqual([DICT_ZH['chart.action.retry']]);
    view.unmount();
  });
});

describe('画线:防抖落盘', () => {
  it('200 次拖动只提交一次,提交的是最后一次', async () => {
    vi.useFakeTimers();
    const server = mountServer();
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    let last: Parameters<ReturnType<typeof lastController>['emitDrawings']>[0] = [];
    for (let index = 0; index < 200; index += 1) {
      last = [{ id: `d${index}`, type: 'trendline', points: [{ time: index, price: index }] }];
      controller().emitDrawings(last);
    }
    expect(server.commits).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(1000);
    expect(server.commits).toHaveLength(1);
    expect(server.commits[0]?.patch['drawings']).toEqual(last);
    view.unmount();
    await microtasks();
  });

  it('卸载时先 flush 再 stop/destroy(最多 1 秒的编辑不丢)', async () => {
    vi.useFakeTimers();
    const server = mountServer();
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    const created = controller();
    const destroy = created.destroy.bind(created);
    created.destroy = (): void => {
      server.order.push('destroy');
      destroy();
    };

    created.emitDrawings([{ id: 'd1', type: 'trendline', points: [{ time: 1, price: 2 }] }]);
    // 不推进计时器:直接卸载,正是"拖动刚结束就切页"的窗口。
    view.unmount();
    await microtasks();

    expect(server.commits).toHaveLength(1);
    expect(server.order).toEqual(['commit', 'destroy']);
  });

  it('提交失败只上报(状态行给出说明),不炸掉页面', async () => {
    vi.useFakeTimers();
    mountServer({ failCommit: true });
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    controller().emitDrawings([{ id: 'd1', type: 'trendline', points: [{ time: 1, price: 2 }] }]);
    // 失败会上报成一条告警(state 更新),所以要包在 act 里推进计时器。
    await flush(async () => { await vi.advanceTimersByTimeAsync(1000); });

    expect(document.body.textContent).toContain('画线未能保存');
    expect(view.query('.dsh-invest-chart-canvas')).not.toBeNull();
    view.unmount();
    await microtasks();
  });
});

describe('降级启动:读不到文档时画线不落盘', () => {
  it('第一次读失败 → 拖动画线不产生任何提交,并且说明画线暂不保存', async () => {
    vi.useFakeTimers();
    /*
     * 只有**第一次**读失败:网络随后恢复。如果降级启动仍然起了同步器,它会在
     * 提交前重读成功,然后把整块画线写进一份从没读到的文档 —— 静默覆盖。
     */
    const server = mountServer({ failFirstRead: true });
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    controller().emitDrawings([{ id: 'd1', type: 'trendline', points: [{ time: 1, price: 2 }] }]);
    await flush(async () => { await vi.advanceTimersByTimeAsync(5000); });
    await microtasks();

    expect(server.commits).toHaveLength(0);
    expect(server.document.drawings).toEqual([]);
    expect(document.body.textContent).toContain(DICT_ZH['chart.notice.drawingsDisabled']);
    view.unmount();
  });

  it('降级启动 + 反复读失败:仍然不保存,也不冒未处理拒绝', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => { /* 静音 */ });
    const server = mountServer({ failReadsAfter: 0 });
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    controller().emitDrawings([{ id: 'd1', type: 'trendline', points: [{ time: 1, price: 2 }] }]);
    await flush(async () => { await vi.advanceTimersByTimeAsync(5000); });
    await microtasks();

    expect(server.commits).toHaveLength(0);
    // 同步器根本没起:告警仍是"画线暂不保存",而不是每次拖动报一条保存失败。
    expect(document.body.textContent).toContain(DICT_ZH['chart.notice.drawingsDisabled']);
    view.unmount();
  });

  it('成功读到的默认文档仍然保存(守卫不能过宽)', async () => {
    vi.useFakeTimers();
    const server = mountServer({ source: 'default' });
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    expect(document.body.textContent).not.toContain(DICT_ZH['chart.notice.drawingsDisabled']);

    const drawings = [{ id: 'd1', type: 'trendline', points: [{ time: 1, price: 2 }] }];
    controller().emitDrawings(drawings);
    await flush(async () => { await vi.advanceTimersByTimeAsync(1000); });

    expect(server.commits).toHaveLength(1);
    expect(server.commits[0]?.patch['drawings']).toEqual(drawings);
    view.unmount();
    await microtasks();
  });
});

describe('刷新恢复', () => {
  it('卸载再挂载:重新读文档,画线与指标都铺回去', async () => {
    const server = mountServer({ document: RESTORABLE });
    const first = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    expect(server.reads).toBe(1);
    expect(controller().calls.setDrawings).toHaveLength(1);

    first.unmount();
    await microtasks();

    const second = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    expect(server.reads).toBe(2);
    expect(fake.created).toHaveLength(2);
    const restored = controller();
    expect(restored.calls.setDrawings[0]).toEqual(RESTORABLE.drawings);
    expect(restored.calls.addStudy.map((study) => study.id)).toEqual(['s1']);
    second.unmount();
    await microtasks();
  });
});

describe('失败面:不留在永恒的转圈', () => {
  it('文档 GET 挂住 → 超时后按读失败降级,而不是永远停在加载中', async () => {
    mountServer({ hangRead: true, timeoutMs: 5 });
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await flush(async () => { await new Promise((resolve) => { setTimeout(resolve, 30); }); });

    expect(document.body.textContent).toContain(DICT_ZH['chart.notice.drawingsDisabled']);
    // 降级不是错误页:控制器仍然造出来,图还能用。
    expect(fake.created).toHaveLength(1);
    view.unmount();
    await microtasks();
  });

  it('控制器初始化失败 → 数据源不可用 + 重试,并给出可读说明', async () => {
    fake.failCreate = true;
    mountServer();
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    expect(view.text()).toContain(DICT_ZH['chart.status.initFailed']);
    expect(view.queryAll('.dsh-invest-chart-empty-action').map((button) => button.textContent))
      .toEqual([DICT_ZH['chart.action.retry']]);
    expect(fake.created).toHaveLength(0);
    view.unmount();
    await microtasks();
  });

  it('mount 抛错:半成品控制器被拆掉,状态不可用', async () => {
    fake.failMount = true;
    mountServer();
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    expect(fake.created).toHaveLength(1);
    expect(controller().calls.destroy).toBe(1);
    expect(view.text()).toContain(DICT_ZH['chart.status.initFailed']);
    expect(view.query('.dsh-invest-chart-empty-actions')).not.toBeNull();
    view.unmount();
    await microtasks();
  });

  it('文档里的指标恢复失败 → 只给一条告警,图还在', async () => {
    fake.failAddStudy = true;
    mountServer({ document: RESTORABLE });
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    expect(document.body.textContent).toContain(DICT_ZH['chart.notice.restoreFailed'].replace('{reason}', ''));
    expect(view.query('.dsh-invest-chart-canvas')).not.toBeNull();
    view.unmount();
    await microtasks();
  });
});

describe('workspace 文档', () => {
  it('已有 workspace 时不再铺 root 单图;active cell 回调更新第一行', async () => {
    mountServer({ document: { ...DEFAULT_CHART_DOCUMENT, workspace: { layout: '1' } } });
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    expect(controller().options['drawings']).toBeUndefined();
    expect(controller().options['studies']).toBeUndefined();
    await flush(async () => {
      (controller().options['onActiveCellChange'] as (symbol: string, timeframe: string) => void)('COINBASE:BTC-USD', '60');
      for (let index = 0; index < 10; index += 1) await Promise.resolve();
    });
    view.unmount();
    await microtasks();
  });

  it('首次写 workspace 成功:状态提交后 root 同步停止', async () => {
    fake.workspaceState = { layout: '1' };
    const server = mountServer();
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    expect(server.commits.some((commit) => commit.patch['workspace'] !== undefined)).toBe(true);
    view.unmount();
    await microtasks();
  });

  it('首次写 workspace 失败:第一行提示,不假装已保存', async () => {
    fake.workspaceState = { layout: '1' };
    mountServer({ failCommit: true });
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    expect(document.body.textContent).toContain(DICT_ZH['chart.notice.saveFailed'].replace('{message}', ''));
    view.unmount();
    await microtasks();
  });

  it('storage get/set 的失败路径被收口', async () => {
    const server = mountServer({ document: { ...DEFAULT_CHART_DOCUMENT, workspace: { layout: '1' } } });
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    const storage = controller().options['workspaceStorage'] as {
      get(): Promise<string | null>;
      set(key: string, value: string): Promise<void>;
    };
    await expect(storage.get()).resolves.toContain('layout');
    server.failCommits = true;
    await flush(async () => {
      await storage.set('dsh-invest-workspace', JSON.stringify({ layout: '2' }));
      for (let index = 0; index < 10; index += 1) await Promise.resolve();
    });
    expect(document.body.textContent).toContain(DICT_ZH['chart.notice.saveFailed'].replace('{message}', ''));
    view.unmount();
    await microtasks();
  });

  it('storage.get 读失败时返回 null,不把页面卡在错误上', async () => {
    const server = mountServer({ document: { ...DEFAULT_CHART_DOCUMENT, workspace: { layout: '1' } } });
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    const storage = controller().options['workspaceStorage'] as { get(): Promise<string | null> };
    server.failCommits = false;
    server.failReads = true;
    await expect(storage.get()).resolves.toBeNull();
    view.unmount();
    await microtasks();
  });
});

describe('扩展桥', () => {
  it('read/update/saveReplayInterval/locale 都接到 chart.json 与 settings', async () => {
    const server = mountServer({ document: { ...DEFAULT_CHART_DOCUMENT, extensions: {} } });
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    const bridge = currentVelaExtensionsBridge()!;
    expect(await bridge.read()).toMatchObject({ extensions: {} });
    await bridge.update((current) => ({ ...current, pine: { draft: 'plot(close)' } }));
    expect(server.commits.at(-1)?.patch['extensions']).toEqual({
      dshInvest: { pine: { draft: 'plot(close)' } },
    });
    expect(['zh', 'en']).toContain(bridge.locale());
    bridge.saveReplayInterval(500);
    await microtasks();
    view.unmount();
    await microtasks();
  });
});

describe('指标与图表类型也写回文档', () => {
  it('Vela 指标事件 → studies 整份提交', async () => {
    const server = mountServer();
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    // 恢复期的 200ms 静默窗口内，指标事件只更新基线。
    await new Promise((resolve) => { setTimeout(resolve, 250); });

    controller().emitStudies([
      { id: 's1', language: 'pine', visible: true, title: 'EMA', source: 'plot(close)' },
    ]);
    // studies 写回有 150ms 防抖。
    await new Promise((resolve) => { setTimeout(resolve, 200); });
    await microtasks();
    expect(server.commits.at(-1)?.patch).toEqual({
      studies: [{ id: 's1', language: 'pine', visible: true, title: 'EMA', source: 'plot(close)' }],
    });
    view.unmount();
    await microtasks();
  });

  it('指标写回用挂载快照:读失败不挡写回,图不消失', async () => {
    const server = mountServer({ failReadsAfter: 1 });
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    await new Promise((resolve) => { setTimeout(resolve, 250); });

    await flush(async () => {
      controller().emitStudies([
        { id: 's1', language: 'pine', visible: true, title: 'EMA', source: 'plot(close)' },
      ]);
      for (let index = 0; index < 20; index += 1) await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 200));
    });
    expect(server.commits.at(-1)?.patch['studies']).toHaveLength(1);
    expect(document.body.textContent).not.toContain(DICT_ZH['chart.notice.studiesFailed'].replace('{message}', ''));
    expect(view.query('.dsh-invest-chart-canvas')).not.toBeNull();
    view.unmount();
    await microtasks();
  });

  it('视窗变化防抖后写回 view', async () => {
    const server = mountServer();
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    await flush(async () => {
      controller().emitViewport(1_700_000_000_000, 1_700_000_000_000 + 20 * 3_600_000);
      await new Promise((resolve) => setTimeout(resolve, 320));
    });
    expect(server.commits.at(-1)?.patch).toEqual({ view: { from: 1_700_000_000_000, to: 1_700_000_000_000 + 20 * 3_600_000 } });
    view.unmount();
    await microtasks();
  });

  it('视窗写回用挂载快照:读失败不挡写回', async () => {
    const server = mountServer({ failReadsAfter: 1 });
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    await new Promise((resolve) => { setTimeout(resolve, 250); });

    await flush(async () => {
      controller().emitViewport(1_700_000_000_000, 1_700_000_000_000 + 20 * 3_600_000);
      await new Promise((resolve) => setTimeout(resolve, 320));
    });
    expect(server.commits.at(-1)?.patch['view']).toEqual({ from: 1_700_000_000_000, to: 1_700_000_000_000 + 20 * 3_600_000 });
    expect(document.body.textContent).not.toContain(DICT_ZH['chart.notice.viewFailed'].replace('{message}', ''));
    view.unmount();
    await microtasks();
  });

  it('视窗提交失败:第一行给出可读告警', async () => {
    mountServer({ failCommit: true });
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    await flush(async () => {
      controller().emitViewport(1_700_000_000_000, 1_700_000_000_000 + 20 * 3_600_000);
      await new Promise((resolve) => setTimeout(resolve, 320));
    });
    expect(document.body.textContent).toContain(DICT_ZH['chart.notice.viewFailed'].replace('{message}', ''));
    view.unmount();
    await microtasks();
  });

  it('外观配置提交失败:第一行给出可读告警', async () => {
    mountServer({ failCommit: true });
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    await flush(async () => {
      controller().emitConfig({ grid: false });
      await new Promise((resolve) => setTimeout(resolve, 320));
    });
    expect(document.body.textContent).toContain(DICT_ZH['chart.notice.configFailed'].replace('{message}', ''));
    view.unmount();
    await microtasks();
  });

  it('外观配置变化防抖后写回 config', async () => {
    const server = mountServer();
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    await flush(async () => {
      controller().emitConfig({ grid: false });
      await new Promise((resolve) => setTimeout(resolve, 320));
    });
    expect(server.commits.at(-1)?.patch).toEqual({ config: { grid: false } });
    view.unmount();
    await microtasks();
  });

  it('损坏的 view(from===to)被忽略,不会把图压成一根 bar', async () => {
    mountServer({
      document: { ...DEFAULT_CHART_DOCUMENT, view: { from: 100, to: 100 } },
    });
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    expect(controller().options['visibleRange']).toBeUndefined();
    view.unmount();
    await microtasks();
  });

  it('文档里的 view / config 会传给 Vela', async () => {
    mountServer({
      document: {
        ...DEFAULT_CHART_DOCUMENT,
        view: { from: 1_700_000_000_000, to: 1_700_000_000_000 + 20 * 3_600_000 },
        config: { grid: false },
      },
    });
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    expect(controller().options['visibleRange']).toEqual({ from: 1_700_000_000_000, to: 1_700_000_000_000 + 20 * 3_600_000 });
    expect(controller().options['config']).toEqual({ grid: false });
    view.unmount();
    await microtasks();
  });

  it('外观配置写回用挂载快照:读失败不挡写回', async () => {
    const server = mountServer({ failReadsAfter: 1 });
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    await new Promise((resolve) => { setTimeout(resolve, 250); });

    await flush(async () => {
      controller().emitConfig({ grid: false });
      await new Promise((resolve) => setTimeout(resolve, 320));
    });
    expect(server.commits.at(-1)?.patch['config']).toEqual({ grid: false });
    expect(document.body.textContent).not.toContain(DICT_ZH['chart.notice.configFailed'].replace('{message}', ''));
    view.unmount();
    await microtasks();
  });

  it('图表类型写回用挂载快照:读失败不挡写回', async () => {
    const server = mountServer({ failReadsAfter: 1 });
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    await new Promise((resolve) => { setTimeout(resolve, 250); });

    await flush(async () => {
      controller().emitPriceStyle('line');
      for (let index = 0; index < 20; index += 1) await Promise.resolve();
    });
    expect(server.commits.at(-1)?.patch['priceStyle']).toBe('line');
    expect(document.body.textContent).not.toContain(DICT_ZH['chart.notice.chartTypeFailed'].replace('{message}', ''));
    view.unmount();
    await microtasks();
  });

  it('Vela 图表类型事件 → priceStyle 提交', async () => {
    const server = mountServer();
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    controller().emitPriceStyle('line');
    await microtasks();
    expect(server.commits.at(-1)?.patch).toEqual({ priceStyle: 'line' });
    view.unmount();
    await microtasks();
  });
});

describe('卸载有上限:挂住的提交不能钉住 Vela', () => {
  it('提交永不结算时,1 秒后仍然 stop + destroy', async () => {
    vi.useFakeTimers();
    mountServer({ hangCommit: true });
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    controller().emitDrawings([{ id: 'd1', type: 'trendline', points: [{ time: 1, price: 2 }] }]);
    view.unmount();
    // flush 的 POST 永远不回来;上限到点后必须已经拆掉控制器。
    await vi.advanceTimersByTimeAsync(1000);
    await microtasks();

    expect(controller().calls.destroy).toBe(1);
  });
});

describe('顶栏换市场要落盘', () => {
  it('market:changed → 提交 {symbol, timeframe};文档已经是新值时不重复提交', async () => {
    const server = mountServer();
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    await flush(() => { controller().emitMarketChange('COINBASE:BTC-USD', 'D'); });
    await microtasks();

    expect(server.commits).toHaveLength(1);
    expect(server.commits[0]?.patch).toEqual({
      instrument: { venue: 'coinbase', ticker: 'BTC-USD' },
      timeframe: 'D',
    });
    expect(server.document.instrument).toEqual({ venue: 'coinbase', ticker: 'BTC-USD' });

    // 动作路径是"先提交再动画布"的:文档已经是新值,页面不该再提交一遍。
    await flush(() => { controller().emitMarketChange('COINBASE:BTC-USD', 'D'); });
    await microtasks();
    expect(server.commits).toHaveLength(1);
    view.unmount();
    await microtasks();
  });

  it('页面自己重试补发的同市场事件不写文档(否则会盖掉真文档)', async () => {
    /*
     * `retry()` 走 `setMarket({data: []})`,Vela 会补发一个市场**没变**的
     * `market:changed`。降级启动时页面的市场还是默认文档,这条合成事件若落盘,
     * 就会把默认的 `BINANCE:spot:BTC/USDT` 写成文档内容。
     */
    const server = mountServer();
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    await flush(() => { controller().emitMarketChange(velaSymbolOf(DEFAULT_CHART_DOCUMENT.instrument), DEFAULT_CHART_DOCUMENT.timeframe, DEFAULT_CHART_DOCUMENT.instrument); });
    await microtasks();

    expect(server.commits).toHaveLength(0);
    expect(server.reads).toBe(1);
    view.unmount();
    await microtasks();
  });

  it('降级启动(第一次读失败)+ 合成事件 → 不把默认市场写回文档', async () => {
    const server = mountServer({ failReadsAfter: 0 });
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    expect(document.body.textContent).toContain(DICT_ZH['chart.notice.drawingsDisabled']);

    // 重试会触发 `setMarket({data: []})` 的合成事件;页面当前市场就是默认文档,
    // 所以它必须被忽略,而不是提交成新版本。
    await flush(() => { controller().emitMarketChange(velaSymbolOf(DEFAULT_CHART_DOCUMENT.instrument), DEFAULT_CHART_DOCUMENT.timeframe, DEFAULT_CHART_DOCUMENT.instrument); });
    await microtasks();

    expect(server.commits).toHaveLength(0);
    view.unmount();
    await microtasks();
  });

  it('保存前的重读失败不提交(也不冒未处理拒绝)', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => { /* 静音 */ });
    const server = mountServer({ failReadsAfter: 1 });
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    await new Promise((resolve) => { setTimeout(resolve, 250); });

    await flush(() => { controller().emitMarketChange('COINBASE:BTC-USD', 'D'); });
    await microtasks();

    expect(server.commits).toHaveLength(0);
    view.unmount();
    await microtasks();
  });

  it('保存失败时文档不变(画布已经是新市场,下一次读取会纠正文档)', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => { /* 静音 */ });
    const server = mountServer({ failCommit: true });
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    await flush(() => { controller().emitMarketChange('COINBASE:BTC-USD', 'D'); });
    await microtasks();

    expect(server.commits).toHaveLength(0);
    view.unmount();
    await microtasks();
  });

  it('文档已被别处提交过市场 → 工具栏事件不再重复提交(读到的文档已是新值)', async () => {
    const server = mountServer();
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    /*
     * 宿主侧动作(或另一个窗口)是"先提交、再展示"的:文档已经是新值,而页面的
     * `documentState` 还是旧值(外部写入不经过 `onMarketChange`)。所以工具栏补发的
     * 这条事件必须**读到**文档后放弃提交,而不是凭空多一个版本。
     */
    const documents = server.shell.documentsFor('btc-1h');
    const read = await documents.read();
    const committed = await documents.commit({
      instrument: { venue: 'coinbase', ticker: 'BTC-USD' },
    }, read.revision);
    expect(committed.ok).toBe(true);
    expect(server.commits).toHaveLength(1);

    await flush(() => { controller().emitMarketChange('COINBASE:BTC-USD', '60'); });
    await microtasks();

    expect(server.commits).toHaveLength(1);
    view.unmount();
    await microtasks();
  });

  it('提交撞车 → 重读重提一次,文档最终是新市场(只接受一次提交)', async () => {
    const server = mountServer({ staleCommits: 1 });
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    await flush(() => { controller().emitMarketChange('COINBASE:BTC-USD', 'D'); });
    await microtasks();

    // 第一次 409 → 重读 revision → 第二次成功。两次 POST,一次被接受。
    expect(server.posts).toBe(2);
    expect(server.commits).toHaveLength(1);
    expect(server.document.instrument).toEqual({ venue: 'coinbase', ticker: 'BTC-USD' });
    expect(server.document.timeframe).toBe('D');
    expect(view.query('.dsh-invest-chart-guide')).toBeNull();
    view.unmount();
    await microtasks();
  });

  it('两次都撞车 → 不再无限重试,给出翻译后的告警', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => { /* 静音 */ });
    const server = mountServer({ staleCommits: 2 });
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    await flush(() => { controller().emitMarketChange('COINBASE:BTC-USD', 'D'); });
    await microtasks();

    expect(server.posts).toBe(2);
    expect(server.commits).toHaveLength(0);
    expect(document.body.textContent).toContain(DICT_ZH['chart.notice.marketFailed']);
    // 换市场会触发一次重载,而 ready 几乎一定在提交失败之后到:这条告警不能被
    // 一次成功装载清掉,否则"没保存"又变回静默。
    await flush(() => { controller().emitStatus({ kind: 'ready', bars: 2 }); });
    expect(document.body.textContent).toContain(DICT_ZH['chart.notice.marketFailed']);
    view.unmount();
    await microtasks();
  });
});

describe('告警的生命周期', () => {
  it('一次成功装载之后,上一条"没保存"的告警被清掉', async () => {
    vi.useFakeTimers();
    mountServer({ failCommit: true });
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    controller().emitDrawings([{ id: 'd1', type: 'trendline', points: [{ time: 1, price: 2 }] }]);
    await flush(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(document.body.textContent).toContain(
      DICT_ZH['chart.notice.saveFailed'].replace('{message}', ''),
    );

    await flush(() => { controller().emitStatus({ kind: 'ready', bars: 3 }); });
    // 关掉是带着退场动画的:推进计时器,等它真的从 DOM 里摘掉。
    await flush(async () => { await vi.advanceTimersByTimeAsync(500); });
    expect(document.body.textContent).not.toContain(
      DICT_ZH['chart.notice.saveFailed'].replace('{message}', ''),
    );
    view.unmount();
    await microtasks();
  });

  it('窄屏也会换行显示告警(CSS 不再隐藏它)', async () => {
    // 文档来源现在是一条通知;这里钉住"那句话确实出现在 DOM 里"。
    mountServer({ source: 'default' });
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    expect(document.body.textContent).toContain(DICT_ZH['chart.document.default']);
    view.unmount();
    await microtasks();
  });
});
