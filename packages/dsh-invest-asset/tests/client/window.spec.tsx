// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * `asset:overview` 窗口：与页面同一个展示面，入口也要接全。
 *
 * 这条用例钉住的是「窗口不是阉割版」：实盘按钮、标的可点、空态引导都要在。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import type {
  InvestPortfoliosApi,
  InvestWorkbenchServiceLike,
  WindowComponentProps,
} from 'dsh-invest/client/service';
import { makeAssetWindow } from '../../src/client/window.tsx';
import { createAssetSettings } from '../../src/client/settings.ts';
import { createLocaleSource, DICT_EN } from '../../src/client/i18n.ts';
import type { LiveSessionApi } from '../../src/client/live-session-api.ts';
import type { ClientCtx } from '../../src/client/types.ts';
import { DEFAULT_PREFS } from '../../src/shared/prefs.ts';
import { BODY, type PortfoliosFrameFixture } from './helpers/fixtures.ts';
import { flush, mount, settle, type Mounted } from './helpers/kit.ts';

let mounted: Mounted | undefined;

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

/** 一个已同步的偏好 store。 */
function readySettings() {
  const store = createAssetSettings();
  store.attach({
    getSnapshot: () => ({ status: 'ready', writable: true, value: { ...DEFAULT_PREFS } }),
    subscribe: () => () => undefined,
    set: async () => undefined,
  });
  return store;
}

/** 推一帧就够的组合订阅。 */
function fakePortfolios(frame: PortfoliosFrameFixture): InvestPortfoliosApi {
  return {
    subscribe(_options, handlers) {
      queueMicrotask(() => { handlers.onPortfolios(frame, { asOf: 1_760_000_000_000 }); });
      return { stop: () => undefined, refresh: () => undefined };
    },
  };
}

/** 窗口需要的宿主面。 */
interface FakeInvest {
  readonly value: InvestWorkbenchServiceLike;
  readonly instruments: string[];
  readonly pages: unknown[];
  readonly guides: number;
  /** 请求打开偏好对话框时记下的页签。 */
  readonly preferenceTabs: string[];
}

function fakeInvest(options: { readonly preferences?: boolean } = {}): FakeInvest {
  const instruments: string[] = [];
  const pages: unknown[] = [];
  const preferenceTabs: string[] = [];
  let guides = 0;
  const value = {
    features: options.preferences === true ? ['preferences'] : [],
    pages: {
      open: (page: unknown) => { pages.push(page); return 'page:1'; },
    },
    instrumentDetail: {
      open: (target: { readonly ticker: string }) => {
        instruments.push(target.ticker);
        return true;
      },
    },
    onboarding: {
      request: () => { guides += 1; },
    },
    ...(options.preferences === true
      ? {
        preferences: {
          open: (tab: string, seat = 'tab') => { preferenceTabs.push(`${tab}@${seat}`); },
          close: () => undefined,
          getSnapshot: () => ({ open: false, tab: 'general' }),
          subscribe: () => () => undefined,
        },
      }
      : {}),
  } as unknown as InvestWorkbenchServiceLike;
  return {
    value,
    instruments,
    pages,
    preferenceTabs,
    get guides() { return guides; },
  };
}

/** 挂一个资产窗口。 */
function renderWindow(options: {
  readonly frame?: PortfoliosFrameFixture;
  readonly liveSession?: LiveSessionApi;
  readonly sessionId?: string | null;
  readonly preferences?: boolean;
} = {}): { view: Mounted; invest: FakeInvest; live: { reads: number; opened: (string | undefined)[] } } {
  const invest = fakeInvest({ ...(options.preferences === true ? { preferences: true } : {}) });
  const readCalls: string[] = [];
  let reads = 0;
  const liveSession: LiveSessionApi = options.liveSession ?? {
    read: async () => {
      reads += 1;
      return { running: false };
    },
    open: async (agentSessionId) => {
      readCalls.push(agentSessionId ?? '');
      return { ok: true, reused: false };
    },
  };
  const Component = makeAssetWindow({
    localeSource: createLocaleSource(),
    settings: readySettings(),
    portfolios: fakePortfolios(options.frame ?? BODY),
    liveSession,
  });
  const props = {
    ctx: {} as ClientCtx,
    invest: invest.value,
    win: { id: 'win:1', typeId: 'asset:overview', visible: true } as unknown as WindowComponentProps['win'],
    scope: {
      kind: 'session',
      sessionId: options.sessionId === undefined ? 'agent_1' : options.sessionId,
      workspaceId: 'ws:1',
    },
    setTitle: () => undefined,
  } as unknown as WindowComponentProps;
  const view = mount(createElement(Component, props));
  return {
    view,
    invest,
    live: {
      get reads() { return reads; },
      get opened() { return readCalls; },
    },
  };
}

describe('资产窗口', () => {
  it('和页面一样画持仓,标的可点开详情', async () => {
    const { view, invest } = renderWindow();
    await settle();
    expect(view.text()).toContain('Paper · Main');
    const button = view.query('.dsh-invest-asset-symbol-button') as HTMLElement | null;
    expect(button).not.toBeNull();
    await flush(() => { button?.click(); });
    expect(invest.instruments).toEqual(['BTC/USDT']);
  });

  it('实盘按钮在窗口里也在,并把窗口作用域的会话带过去', async () => {
    const { view, invest, live } = renderWindow();
    await settle();
    const button = view.query('.dsh-invest-asset-live-button') as HTMLElement | null;
    expect(button).not.toBeNull();
    expect(live.reads).toBeGreaterThan(0);
    await flush(() => { button?.click(); });
    expect(live.opened).toEqual(['agent_1']);
    expect(invest.pages).toEqual([{
      kind: 'executor-session',
      params: { executorSessionId: 'live' },
    }]);
  });

  it('空态里的引导出口也接在窗口上', async () => {
    const { view, invest } = renderWindow({ frame: { portfolios: [], failures: [] } });
    await settle();
    expect(view.text()).toContain(DICT_EN['asset.emptyHint']);
    const action = view.query('.dsh-invest-asset-empty-action') as HTMLElement | null;
    expect(action).not.toBeNull();
    await flush(() => { action?.click(); });
    expect(invest.guides).toBe(1);
  });

  it('没有会话作用域时也不炸:实盘按匿名会话打开', async () => {
    const { view, live } = renderWindow({ sessionId: null });
    await settle();
    const button = view.query('.dsh-invest-asset-live-button') as HTMLElement | null;
    await flush(() => { button?.click(); });
    expect(live.opened).toEqual(['']);
  });
});

describe('资产窗口 · 连接交易账户', () => {
  it('窗口里也画入口,并请求交易账户页', async () => {
    const { view, invest } = renderWindow({ preferences: true });
    await settle();
    const button = view.query('[data-testid="asset-connect-account"]') as HTMLElement | null;
    expect(button).not.toBeNull();
    await flush(() => { button?.click(); });
    expect(invest.preferenceTabs).toEqual(['trading@tab']);
  });
});
