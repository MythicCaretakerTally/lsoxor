/**
 * 数据源偏好对话框:三个 tab、保存/校验、以及更新检查的四种状态。
 *
 * 组件 portal 到 `document.body`(见它的文件头),所以查询走 `document`,不是
 * `mount()` 的容器 —— 这也顺带钉住「覆盖层不在图表容器里」这条。
 * @module tests/client/chart/preferences
 */

import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PreferencesDialog } from '../../../src/client/components/preferences-dialog.tsx';
import { DICT_ZH, interpolate } from '../../../src/client/i18n.ts';
import {
  DEFAULT_SETTINGS,
  MAX_CUSTOM_PROVIDERS,
  normalizeSettings,
  type InvestSettings,
} from '../../../src/shared/settings.ts';
import type { InvestUpdateFace, InvestUpdateState } from '../../../src/client/update/types.ts';
import type { TradingApi } from '../../../src/client/trading-api.ts';
import { flush, mount, type Mounted } from '../helpers/kit.ts';

/** 断言用的中文翻译。 */
const t = (key: string, params?: Record<string, string | number>): string =>
  interpolate(DICT_ZH[key as keyof typeof DICT_ZH] ?? key, params);

/** 一份带自定义源的设置。 */
function baseSettings(): InvestSettings {
  return normalizeSettings({
    custom: [{ id: 'myapi', label: 'My API', urlTemplate: 'https://example.test/bars', enabled: true }],
  });
}

/** 渲染结果。 */
interface Rendered {
  view: Mounted;
  onSave: ReturnType<typeof vi.fn>;
  onClose: ReturnType<typeof vi.fn>;
  onRetry: ReturnType<typeof vi.fn>;
}

/** 假的更新面:测试直接摆状态,不跑真 store。 */
/** 用例只关心自己那几项;通道字段在这里补默认值。 */
type UpdateStateInput = Omit<InvestUpdateState, 'channel' | 'channelWritable' | 'channelSwitching'>
  & Partial<Pick<InvestUpdateState, 'channel' | 'channelWritable' | 'channelSwitching'>>;

function withChannel(state: UpdateStateInput): InvestUpdateState {
  return { channel: 'latest', channelWritable: true, channelSwitching: false, ...state };
}

function makeUpdate(initial: UpdateStateInput = { phase: 'idle', allowed: true }): {
  face: InvestUpdateFace;
  set(state: UpdateStateInput): void;
  check: ReturnType<typeof vi.fn>;
  start: ReturnType<typeof vi.fn>;
  setChannel: ReturnType<typeof vi.fn>;
} {
  let state = withChannel(initial);
  const listeners = new Set<() => void>();
  const emit = (): void => { for (const listener of [...listeners]) listener(); };
  const check = vi.fn(async () => {});
  const start = vi.fn(async () => {});
  const setChannel = vi.fn(async () => {});
  return {
    face: {
      subscribe(listener) {
        listeners.add(listener);
        return () => { listeners.delete(listener); };
      },
      getSnapshot: () => state,
      check,
      start,
      dismiss: vi.fn(),
      dispose: vi.fn(),
      setAllowed(allowed) { state = { ...state, allowed }; emit(); },
      setChannel,
    },
    set(next) { state = withChannel(next); emit(); },
    check,
    start,
    setChannel,
  };
}

/** 渲染对话框(portal 到 body)。 */
function render(overrides: {
  settings?: InvestSettings | undefined;
  error?: string;
  onSave?: (next: InvestSettings) => Promise<InvestSettings>;
  update?: InvestUpdateFace;
  trading?: TradingApi;
  initialTab?: 'general' | 'replay' | 'proxy' | 'providers' | 'trading' | 'about';
} = {}): Rendered {
  const onSave = vi.fn(overrides.onSave ?? (async (next: InvestSettings) => next));
  const onClose = vi.fn();
  const onRetry = vi.fn();
  // 显式传 `settings: undefined` 才是「还没读到」;不传 = 用默认设置。
  const explicit = 'settings' in overrides;
  const settings = explicit ? overrides.settings : baseSettings();
  const view = mount(createElement(PreferencesDialog, {
    t,
    ...(settings === undefined ? {} : { settings }),
    ...(overrides.error === undefined ? {} : { error: overrides.error }),
    onRetry,
    onClose,
    onSave,
    ...(overrides.update === undefined ? {} : { update: overrides.update }),
    ...(overrides.trading === undefined ? {} : { trading: overrides.trading }),
    ...(overrides.initialTab === undefined ? {} : { initialTab: overrides.initialTab }),
    version: '1.2.3',
    build: '2026-01-01 00:00:00',
  }));
  return { view, onSave, onClose, onRetry };
}

/** document 查询(portal)。 */
function q<T extends Element = HTMLElement>(selector: string): T {
  const found = document.querySelector(selector);
  if (found === null) throw new Error(`找不到 ${selector}`);
  return found as T;
}

/** document 查询全部。 */
function qa(selector: string): HTMLElement[] {
  return [...document.querySelectorAll(selector)] as HTMLElement[];
}

/** 输入框写值(绕过 React 对 value setter 的追踪)。 */
async function type(input: HTMLInputElement, value: string): Promise<void> {
  await flush(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/** 下拉框写值。 */
async function choose(select: HTMLSelectElement, value: string): Promise<void> {
  await flush(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
    setter?.call(select, value);
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

/** 点一下。 */
async function click(element: Element | null): Promise<void> {
  await flush(() => { (element as HTMLElement).click(); });
}

/** 切到某个 tab。 */
async function tab(label: string): Promise<void> {
  const button = qa('.dsh-invest-dialog-tab').find((one) => one.textContent === label);
  await click(button ?? null);
}

/** 点保存。 */
async function save(): Promise<void> {
  const buttons = qa('.dsh-invest-dialog-footer .dsh-invest-dialog-button');
  await click(buttons.at(-1) ?? null);
}

afterEach(() => {
  // portal 由 unmount 清掉;这里兜底清空 body,免得失败用例把 DOM 留给下一条。
  document.body.innerHTML = '';
});

describe('结构与打开', () => {
  it('role=dialog + aria-modal,六个 tab,焦点在第一个控件上', async () => {
    const { view } = render();
    const dialog = q('[role="dialog"]');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('aria-label')).toBe(DICT_ZH['prefs.title']);
    expect(qa('.dsh-invest-dialog-tab').map((one) => one.textContent))
      .toEqual([
        DICT_ZH['prefs.tab.general'],
        DICT_ZH['prefs.tab.replay'],
        DICT_ZH['prefs.tab.proxy'],
        DICT_ZH['prefs.tab.providers'],
        DICT_ZH['prefs.tab.trading'],
        DICT_ZH['prefs.tab.about'],
      ]);
    expect(document.activeElement).toBe(qa('.dsh-invest-dialog-tab')[0]);
    expect(qa('[role="tab"]')[0]?.getAttribute('aria-selected')).toBe('true');
    // portal:对话框不在挂载容器里,而在 body 下。
    expect(view.container.contains(dialog)).toBe(false);
    view.unmount();
  });

  it('交易账户 tab 打开交易所连接面板', async () => {
    const trading = {
      async readState() {
        return { accounts: { items: [], revision: 0 }, strategies: { items: [], revision: 0 }, executorSessions: [] };
      },
      async listExchanges() {
        return { connections: [], exchanges: [] };
      },
    } as unknown as TradingApi;
    render({ trading });
    await click(qa('.dsh-invest-dialog-tab').find((tab) => tab.textContent === '交易账户') ?? null);
    await flush(() => {});
    expect(document.querySelector('.dsh-invest-exchange')).not.toBeNull();
    expect(qa('.dsh-invest-dialog-footer')).toEqual([]);
  });

  it('取消 / 右上角关闭都调 onClose', async () => {
    const first = render();
    await click(qa('.dsh-invest-dialog-footer .dsh-invest-dialog-button')[0] ?? null);
    expect(first.onClose).toHaveBeenCalledTimes(1);
    first.view.unmount();

    const second = render();
    await click(q('.dsh-invest-dialog-close'));
    expect(second.onClose).toHaveBeenCalledTimes(1);
    second.view.unmount();
  });

  it('Esc 关闭,点遮罩关闭,点面板内部不关闭', async () => {
    const { view, onClose } = render();
    await flush(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(onClose).toHaveBeenCalledTimes(1);

    await click(q('[data-testid="stub-modal-mask"]'));
    expect(onClose).toHaveBeenCalledTimes(2);
    // 面板内部的点击会冒泡到遮罩,但不能关闭。
    await click(q('.dsh-invest-dialog-section-title'));
    expect(onClose).toHaveBeenCalledTimes(2);
    view.unmount();
  });

  it('设置还没读到:画「正在读取」与重试;没有保存按钮', async () => {
    const { view, onRetry } = render({ settings: undefined });
    expect(q('.dsh-invest-dialog-state').textContent).toContain(DICT_ZH['prefs.loading']);
    expect(qa('.dsh-invest-dialog-footer')).toEqual([]);
    await click(q('.dsh-invest-dialog-state .dsh-invest-dialog-button'));
    expect(onRetry).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  it('设置读取失败:画可读错误 + 重试', async () => {
    const { view, onRetry } = render({ settings: undefined, error: '磁盘不可读' });
    const text = q('.dsh-invest-dialog-state').textContent ?? '';
    expect(text).toContain(interpolate(DICT_ZH['prefs.loadFailed'], { message: '磁盘不可读' }));
    await click(q('.dsh-invest-dialog-state .dsh-invest-dialog-button'));
    expect(onRetry).toHaveBeenCalledTimes(1);
    view.unmount();
  });
});

/*
 * 窄容器里同一份 DOM 变成两级页面(见 preferences-dialog.tsx 的文件头)。jsdom 不跑
 * 样式表,所以这里钉的是**状态与结构**:画哪一页由 data-view 决定,CSS 只负责读它。
 */
describe('手机上的两级页面', () => {
  /** 页面栏标题。 */
  function headTitle(): string {
    return q('.dsh-invest-dialog-head-title').textContent ?? '';
  }

  it('没指定分区时先停在列表页:页面栏是「设置 + 关闭」,没有返回', () => {
    const { view } = render();
    expect(q('.dsh-invest-dialog-layout').getAttribute('data-view')).toBe('index');
    expect(headTitle()).toBe(DICT_ZH['prefs.title']);
    expect(qa('.dsh-invest-dialog-back')).toEqual([]);
    expect(q('.dsh-invest-dialog-close').getAttribute('aria-label')).toBe(DICT_ZH['prefs.close']);
    view.unmount();
  });

  it('指定了分区就直接落在内容页(深链接不必再过一遍列表)', () => {
    const { view } = render({ initialTab: 'providers' });
    expect(q('.dsh-invest-dialog-layout').getAttribute('data-view')).toBe('panel');
    expect(headTitle()).toBe(DICT_ZH['prefs.tab.providers']);
    view.unmount();
  });

  it('点分区进内容页;返回回到列表,焦点落回刚离开的那个分区', async () => {
    const { view } = render();
    await tab(DICT_ZH['prefs.tab.providers']);
    expect(q('.dsh-invest-dialog-layout').getAttribute('data-view')).toBe('panel');
    expect(headTitle()).toBe(DICT_ZH['prefs.tab.providers']);
    const back = q('.dsh-invest-dialog-back');
    expect(back.getAttribute('aria-label')).toBe(DICT_ZH['prefs.back']);

    await click(back);
    expect(q('.dsh-invest-dialog-layout').getAttribute('data-view')).toBe('index');
    expect(headTitle()).toBe(DICT_ZH['prefs.title']);
    const active = qa('.dsh-invest-dialog-tab').find((one) => one.dataset.active === 'true');
    expect(active?.textContent).toBe(DICT_ZH['prefs.tab.providers']);
    // 返回后光标不能掉到 body 上:原来的页签被 CSS 藏了,焦点必须跟着走。
    expect(document.activeElement).toBe(active);
    view.unmount();
  });

  it('内容页的标题接住焦点,读屏能念出「现在在哪个分区」', async () => {
    const { view } = render();
    await tab(DICT_ZH['prefs.tab.proxy']);
    expect(document.activeElement).toBe(q('.dsh-invest-dialog-head-title'));
    view.unmount();
  });

  it('设置还没读到时不会停在空的列表页(那样「正在读取」永远看不到)', () => {
    const { view } = render({ settings: undefined });
    expect(q('.dsh-invest-dialog-layout').getAttribute('data-view')).toBe('panel');
    expect(q('.dsh-invest-dialog-state').textContent).toContain(DICT_ZH['prefs.loading']);
    view.unmount();
  });

  it('六个分区始终都在列表里(两级页面不靠删 DOM 实现)', () => {
    const { view } = render({ initialTab: 'providers' });
    expect(qa('.dsh-invest-dialog-tab')).toHaveLength(6);
    expect(q('[role="tablist"]').getAttribute('aria-orientation')).toBe('vertical');
    view.unmount();
  });
});

describe('通用页', () => {
  it('改紧凑布局,保存后带上 general', async () => {
    const { view, onSave } = render();
    await click(q<HTMLInputElement>('.dsh-invest-dialog-panel input[type="checkbox"]'));
    await save();
    const saved = onSave.mock.calls.at(-1)![0] as InvestSettings;
    expect(saved.general).toEqual({ compact: true });
    view.unmount();
  });

  it('恢复默认设置把草稿拉回出厂值', async () => {
    const { view, onSave } = render({
      settings: {
        ...DEFAULT_SETTINGS,
        general: { compact: true },
        replay: { intervalMs: 2000, autoPlay: true, watermark: false },
      },
    });
    await click(qa('.dsh-invest-dialog-actions .dsh-invest-dialog-button')[0]!);
    await save();
    const saved = onSave.mock.calls.at(-1)![0] as InvestSettings;
    expect(saved.general).toEqual(DEFAULT_SETTINGS.general);
    expect(saved.replay).toEqual(DEFAULT_SETTINGS.replay);
    view.unmount();
  });
});

describe('回放页', () => {
  it('改速度/自动播放/水印,保存后带上 replay', async () => {
    const { view, onSave } = render();
    await tab(DICT_ZH['prefs.tab.replay']);
    await choose(q<HTMLSelectElement>('.dsh-invest-dialog-panel select'), '500');
    const switches = qa('.dsh-invest-dialog-panel input[type="checkbox"]');
    await click(switches[0]!);
    await click(switches[1]!);
    await save();
    const saved = onSave.mock.calls.at(-1)![0] as InvestSettings;
    expect(saved.replay).toEqual({ intervalMs: 500, autoPlay: true, watermark: false });
    view.unmount();
  });
});

describe('代理页', () => {
  it('勾选 + 填地址,保存时把值交出去', async () => {
    const { view, onSave, onClose } = render();
    await tab(DICT_ZH['prefs.tab.proxy']);
    const checkbox = q<HTMLInputElement>('.dsh-invest-dialog-panel input[type="checkbox"]');
    await click(checkbox);
    const url = q<HTMLInputElement>('.dsh-invest-dialog-panel input:not([type="checkbox"])');
    await type(url, 'http://127.0.0.1:7890');
    await save();
    // 开关立即落盘一次;底部保存再提交完整草稿(带 URL)。
    expect(onSave).toHaveBeenCalledTimes(2);
    const saved = onSave.mock.calls[1]![0] as InvestSettings;
    expect(saved.proxy).toEqual({ enabled: true, url: 'http://127.0.0.1:7890' });
    expect(onClose).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  it('说明里写清「只作用于 Host 侧」与「SOCKS 不支持」', async () => {
    const { view } = render();
    await tab(DICT_ZH['prefs.tab.proxy']);
    const text = q('.dsh-invest-dialog-panel').textContent ?? '';
    expect(text).toContain(DICT_ZH['prefs.proxy.hint']);
    expect(text).toContain(DICT_ZH['prefs.proxy.socks']);
    view.unmount();
  });

  it('开关立即落盘;随后填非法地址,保存被本地拦下', async () => {
    const { view, onSave } = render();
    await tab(DICT_ZH['prefs.tab.proxy']);
    await click(q<HTMLInputElement>('.dsh-invest-dialog-panel input[type="checkbox"]'));
    expect(onSave).toHaveBeenCalledTimes(1);
    const url = q<HTMLInputElement>('.dsh-invest-dialog-panel input:not([type="checkbox"])');
    await type(url, 'socks5://127.0.0.1:1080');
    await save();
    // 第 2 次没有发出去:非法地址只留在对话框的错误里。
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(q('.dsh-invest-dialog-error').textContent).toBe(DICT_ZH['prefs.invalidProxy']);
    view.unmount();
  });

  it('开关自动落盘失败:错误显示在对话框里,状态仍可继续改', async () => {
    const { view } = render({ onSave: async () => { throw new Error('磁盘满'); } });
    await tab(DICT_ZH['prefs.tab.proxy']);
    await click(q<HTMLInputElement>('.dsh-invest-dialog-panel input[type="checkbox"]'));
    expect(q('.dsh-invest-dialog-error').textContent).toContain('磁盘满');
    expect(q('.dsh-invest-dialog')).not.toBeNull();
    view.unmount();
  });

  it('保存失败:错误留在对话框里,不关闭', async () => {
    const { view, onClose } = render({
      onSave: async () => { throw new Error('磁盘满'); },
    });
    await save();
    expect(q('.dsh-invest-dialog-error').textContent)
      .toContain(interpolate(DICT_ZH['prefs.saveFailed'], { message: '磁盘满' }));
    expect(onClose).not.toHaveBeenCalled();
    view.unmount();
  });
});

describe('关于页', () => {
  it('版本 / 构建时间 / 许可证 / 作者 / 链接', async () => {
    const { view } = render();
    await tab(DICT_ZH['prefs.tab.about']);
    const panel = q('.dsh-invest-dialog-panel');
    expect(panel.textContent).toContain('v1.2.3');
    expect(panel.textContent).toContain('2026-01-01 00:00:00');
    expect(panel.textContent).toContain('MIT');
    expect(panel.textContent).toContain('兮尘');
    const hrefs = [...panel.querySelectorAll('a')].map((one) => one.getAttribute('href') ?? '');
    expect(hrefs.some((href) => href.includes('dsh-invest'))).toBe(true);
    expect(hrefs.some((href) => href.includes('CHANGELOG'))).toBe(true);
    expect(hrefs.some((href) => href.includes('issues'))).toBe(true);
    // 新窗口打开:不在插件页面里导航走。
    expect([...panel.querySelectorAll('a')].every((one) => one.getAttribute('target') === '_blank')).toBe(true);
    view.unmount();
  });

  it('没有更新面时只说「这个部署没有」,链接仍在', async () => {
    const { view } = render();
    await tab(DICT_ZH['prefs.tab.about']);
    expect(q('.dsh-invest-dialog-panel').textContent).toContain(DICT_ZH['prefs.about.updateUnavailable']);
    view.unmount();
  });

  it('已是最新:画 bundle 两行版本,检查按钮强制绕缓存', async () => {
    const update = makeUpdate({
      phase: 'up-to-date',
      allowed: true,
      check: {
        check: { state: 'up-to-date', bundle: { name: 'dsh-invest-workbench', title: { zh: '大烧货投资' }, installed: '0.2.1' } },
        channel: 'latest',
        checkedAt: 1,
        cached: true,
      },
    });
    const { view } = render({ update: update.face });
    await tab(DICT_ZH['prefs.tab.about']);
    const panel = q('.dsh-invest-dialog-panel');
    expect(panel.textContent).toContain('大烧货投资');
    expect(panel.textContent).toContain('v0.2.1');
    expect(panel.textContent).toContain(interpolate(DICT_ZH['prefs.about.upToDate'], { current: '0.2.1' }));
    await click(q('.dsh-invest-dialog-update .dsh-invest-dialog-button'));
    expect(update.check).toHaveBeenCalledWith({ force: true });
    view.unmount();
  });

  it('有新版本:更新按钮 → 行内确认 → 调 start', async () => {
    const update = makeUpdate({
      phase: 'available',
      allowed: true,
      check: {
        check: {
          state: 'available',
          bundle: { name: 'dsh-invest-workbench', installed: '0.2.0' },
          latest: '0.2.1',
        },
        channel: 'latest',
        checkedAt: 1,
        cached: false,
      },
    });
    const { view } = render({ update: update.face });
    await tab(DICT_ZH['prefs.tab.about']);
    const updateNow = [...q('.dsh-invest-dialog-update').querySelectorAll<HTMLButtonElement>('.dsh-invest-dialog-button')]
      .find((one) => one.textContent === interpolate(DICT_ZH['prefs.about.updateNow'], { version: '0.2.1' }));
    expect(updateNow).toBeDefined();
    await click(updateNow!);
    const confirm = q('.dsh-invest-dialog-update-confirm');
    expect(confirm.textContent).toContain(interpolate(DICT_ZH['prefs.about.updateConfirm'], { from: '0.2.0', to: '0.2.1' }));
    const confirmAction = [...confirm.querySelectorAll<HTMLButtonElement>('.dsh-invest-dialog-button')]
      .find((one) => one.textContent === DICT_ZH['prefs.about.updateConfirmAction']);
    await click(confirmAction!);
    expect(update.start).toHaveBeenCalledOnce();
    view.unmount();
  });

  it('只有不兼容的新版:说明需要更新的 DSH', async () => {
    const update = makeUpdate({
      phase: 'blocked',
      allowed: true,
      check: {
        check: {
          state: 'blocked',
          bundle: { name: 'dsh-invest-workbench', installed: '0.2.0' },
          latest: '0.3.0',
          required: '>=0.3.0',
        },
        channel: 'latest',
        checkedAt: 1,
        cached: false,
      },
    });
    const { view } = render({ update: update.face });
    await tab(DICT_ZH['prefs.tab.about']);
    expect(q('.dsh-invest-dialog-update').textContent)
      .toContain(interpolate(DICT_ZH['prefs.about.blocked'], { latest: '0.3.0', required: '>=0.3.0' }));
    view.unmount();
  });

  it('检查失败:画错误,按钮仍可再检查', async () => {
    const update = makeUpdate({ phase: 'error', allowed: true, failure: 'registry offline' });
    const { view } = render({ update: update.face });
    await tab(DICT_ZH['prefs.tab.about']);
    expect(q('.dsh-invest-dialog-update').textContent)
      .toContain(interpolate(DICT_ZH['prefs.about.failed'], { message: 'registry offline' }));
    view.unmount();
  });

  it('显示更新通道;通道名就是 dist-tag,切到 next 会调 setChannel', async () => {
    const update = makeUpdate({ phase: 'up-to-date', allowed: true });
    const { view } = render({ update: update.face });
    await tab(DICT_ZH['prefs.tab.about']);
    const group = q('.dsh-invest-dialog-channel');
    expect(group.textContent).toContain(DICT_ZH['prefs.about.channel']);
    const trigger = group.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]');
    expect(trigger).not.toBeNull();
    expect(trigger!.textContent).toContain('latest');
    await click(trigger!);
    const items = qa('[role="menuitem"]');
    expect(items.map((item) => item.textContent)).toEqual(['latest', 'next']);
    const next = items.find((item) => item.textContent === 'next');
    await click(next!);
    expect(update.setChannel).toHaveBeenCalledWith('next');
    view.unmount();
  });

  it('通道不可写时选择按钮禁用', async () => {
    const update = makeUpdate({ phase: 'up-to-date', allowed: true, channelWritable: false });
    const { view } = render({ update: update.face });
    await tab(DICT_ZH['prefs.tab.about']);
    const trigger = q('.dsh-invest-dialog-channel').querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]');
    expect(trigger?.disabled).toBe(true);
    view.unmount();
  });

  it('next 通道:更新按钮与确认文案带（next）', async () => {
    const update = makeUpdate({
      phase: 'available',
      allowed: true,
      channel: 'next',
      check: {
        check: {
          state: 'available',
          bundle: { name: 'dsh-invest-workbench', installed: '0.2.0' },
          latest: '0.2.1',
        },
        channel: 'next',
        checkedAt: 1,
        cached: false,
      },
    });
    const { view } = render({ update: update.face });
    await tab(DICT_ZH['prefs.tab.about']);
    const updateNow = [...q('.dsh-invest-dialog-update').querySelectorAll<HTMLButtonElement>('.dsh-invest-dialog-button')]
      .find((one) => one.textContent === interpolate(DICT_ZH['prefs.about.updateNowNext'], { version: '0.2.1' }));
    expect(updateNow).toBeDefined();
    await click(updateNow!);
    expect(q('.dsh-invest-dialog-update-confirm').textContent)
      .toContain(interpolate(DICT_ZH['prefs.about.updateConfirmNext'], { from: '0.2.0', to: '0.2.1' }));
    view.unmount();
  });

  it('更新中:画当前步骤', async () => {
    const update = makeUpdate({
      phase: 'updating',
      allowed: true,
      step: 'removing',
      pending: { bundle: 'dsh-invest-workbench', from: '0.2.0', to: '0.2.1', at: 1 },
    });
    const { view } = render({ update: update.face });
    await tab(DICT_ZH['prefs.tab.about']);
    expect(q('.dsh-invest-dialog-update').textContent).toContain(DICT_ZH['prefs.about.stepRemoving']);
    view.unmount();
  });
});
