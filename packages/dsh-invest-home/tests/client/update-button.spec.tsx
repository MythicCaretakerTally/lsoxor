/**
 * 首页更新按钮:只在有事时出现,点击进确认/重启说明,以及一次性提示条。
 *
 * 这里不测 store(那是核心的测试),只测**画法**:哪几种状态可见、文案、无障碍
 * 名称、确认后调 `start`、提示条的关闭。
 * @module tests/client/update-button
 */

import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UpdateButton } from '../../src/client/components/update-button.tsx';
import { UpdateBanner } from '../../src/client/components/update-banner.tsx';
import { DICT_ZH, interpolate } from '../../src/client/i18n.ts';
import type { InvestUpdateFace, InvestUpdateReceipt, InvestUpdateState } from '../../src/client/types.ts';
import { flush, mount } from './helpers/kit.ts';

/** 断言用的中文翻译。 */
const t = (key: string, params?: Record<string, string | number>): string =>
  interpolate(DICT_ZH[key as keyof typeof DICT_ZH] ?? key, params);

/**
 * 状态里的通道三项与按钮行为无关；给一份默认值，省得每条用例重复写。
 * 通道是必填字段(界面要显示「当前通道」)，但用例只关心 phase/allowed。
 */
const STATE_DEFAULTS: Pick<InvestUpdateState, 'channel' | 'channelWritable' | 'channelSwitching'> = {
  channel: 'latest',
  channelWritable: false,
  channelSwitching: false,
};

/** 假更新面。 */
function makeUpdate(initial: Partial<InvestUpdateState> = {}): {
  face: InvestUpdateFace;
  set(state: InvestUpdateState): void;
  check: ReturnType<typeof vi.fn>;
  start: ReturnType<typeof vi.fn>;
  dismiss: ReturnType<typeof vi.fn>;
} {
  let state: InvestUpdateState = { ...STATE_DEFAULTS, phase: 'idle', allowed: true, ...initial };
  const listeners = new Set<() => void>();
  const emit = (): void => { for (const listener of [...listeners]) listener(); };
  const check = vi.fn(async () => {});
  const start = vi.fn(async () => {});
  const dismiss = vi.fn();
  return {
    face: {
      subscribe(listener) {
        listeners.add(listener);
        return () => { listeners.delete(listener); };
      },
      getSnapshot: () => state,
      check,
      start,
      dismiss,
      dispose: vi.fn(),
      setAllowed(allowed) { state = { ...state, allowed }; emit(); },
      setChannel: vi.fn(async () => {}),
    },
    set(next) { state = next; emit(); },
    check,
    start,
    dismiss,
  };
}

/** available 的一份状态。 */
function availableState(): InvestUpdateState {
  return {
    ...STATE_DEFAULTS,
    phase: 'available',
    allowed: true,
    check: {
      check: {
        state: 'available',
        bundle: { name: 'dsh-invest-workbench', title: { zh: '大烧货投资', en: 'Invest workbench' }, installed: '0.2.0' },
        latest: '0.2.1',
      },
      checkedAt: 1,
      cached: false,
      channel: 'latest',
    },
  };
}

afterEach(() => { document.body.innerHTML = ''; });

describe('UpdateButton', () => {
  it('idle / 检查失败 / 没有权限都不画按钮', async () => {
    const idle = mount(createElement(UpdateButton, { update: makeUpdate().face, t }));
    expect(idle.query('.dsh-invest-home-update')).toBeNull();
    idle.unmount();

    const failing = mount(createElement(UpdateButton, { update: makeUpdate({ phase: 'error', allowed: true, failure: 'offline' }).face, t }));
    expect(failing.query('.dsh-invest-home-update')).toBeNull();
    failing.unmount();

    const denied = mount(createElement(UpdateButton, { update: makeUpdate({ ...availableState(), allowed: false }).face, t }));
    expect(denied.query('.dsh-invest-home-update')).toBeNull();
    denied.unmount();
  });

  it('有新版本:显示「新版本」,无障碍名带 bundle 与版本', () => {
    const update = makeUpdate(availableState());
    const view = mount(createElement(UpdateButton, { update: update.face, t, locale: 'zh' }));
    const button = view.query('.dsh-invest-home-update') as HTMLButtonElement;
    expect(button.textContent).toContain(DICT_ZH['update.available']);
    expect(button.getAttribute('aria-label')).toContain('大烧货投资 0.2.0 → 0.2.1');
    expect(button.title).toContain('0.2.0 → 0.2.1');
    view.unmount();
  });

  it('确认框:从 → 到、回滚与执行会话警告,确认才调 start', async () => {
    const update = makeUpdate(availableState());
    const view = mount(createElement(UpdateButton, { update: update.face, t, locale: 'zh' }));
    await flush(() => { (view.query('.dsh-invest-home-update') as HTMLButtonElement).click(); });
    const dialog = document.querySelector('.dsh-invest-home-update-dialog');
    expect(dialog).not.toBeNull();
    expect(dialog!.textContent).toContain(interpolate(DICT_ZH['update.confirm.versions'], { from: '0.2.0', to: '0.2.1' }));
    expect(dialog!.textContent).toContain(DICT_ZH['update.confirm.warn']);
    expect(update.start).not.toHaveBeenCalled();
    const confirm = [...document.querySelectorAll<HTMLButtonElement>('.dsh-invest-home-update-dialog-actions button')]
      .find((one) => one.textContent === DICT_ZH['update.confirm.action']);
    await flush(() => { confirm!.click(); });
    expect(update.start).toHaveBeenCalledOnce();
    view.unmount();
  });

  it('更新中:显示步骤,点击不再开新流程', async () => {
    const update = makeUpdate({
      phase: 'updating',
      allowed: true,
      step: 'installing',
      pending: { bundle: 'dsh-invest-workbench', from: '0.2.0', to: '0.2.1', at: 1 },
      check: availableState().check,
    });
    const view = mount(createElement(UpdateButton, { update: update.face, t }));
    const button = view.query('.dsh-invest-home-update') as HTMLButtonElement;
    expect(button.textContent).toContain(DICT_ZH['update.updating']);
    await flush(() => { button.click(); });
    expect(document.querySelector('.dsh-invest-home-update-dialog')).toBeNull();
    view.unmount();
  });

  it('需重启:按钮停在该状态,点击给说明与刷新入口', async () => {
    const update = makeUpdate({
      phase: 'restart-required',
      allowed: true,
      receipt: { bundle: 'dsh-invest-workbench', from: '0.2.0', to: '0.2.1', at: 1, outcome: 'restart-required' },
    });
    const view = mount(createElement(UpdateButton, { update: update.face, t }));
    const button = view.query('.dsh-invest-home-update') as HTMLButtonElement;
    expect(button.textContent).toContain(DICT_ZH['update.restart']);
    await flush(() => { button.click(); });
    const dialog = document.querySelector('.dsh-invest-home-update-dialog');
    expect(dialog!.textContent).toContain(DICT_ZH['update.restartBody']);
    view.unmount();
  });

  it('上次失败:显示「重试更新」', () => {
    const update = makeUpdate({ phase: 'failed', allowed: true, failure: 'registry reset' });
    const view = mount(createElement(UpdateButton, { update: update.face, t }));
    expect(view.query('.dsh-invest-home-update')!.textContent).toContain(DICT_ZH['update.retry']);
    view.unmount();
  });
});

describe('UpdateBanner', () => {
  const receipt: InvestUpdateReceipt = {
    bundle: 'dsh-invest-workbench',
    from: '0.2.0',
    to: '0.2.1',
    at: 1,
    outcome: 'applied',
  };

  it('成功提示带目标版本,关掉调 dismiss', async () => {
    const update = makeUpdate({ phase: 'idle', allowed: true, receipt });
    const view = mount(createElement(UpdateBanner, { update: update.face, t }));
    expect(view.query('.dsh-invest-home-update-banner')!.textContent)
      .toContain(interpolate(DICT_ZH['update.banner.applied'], { version: '0.2.1' }));
    await flush(() => { (view.query('.dsh-invest-home-update-banner-close') as HTMLButtonElement).click(); });
    expect(update.dismiss).toHaveBeenCalledOnce();
    view.unmount();
  });

  it('失败且已回滚:说重新装回了旧版本', () => {
    const update = makeUpdate({
      phase: 'failed',
      allowed: true,
      receipt: { ...receipt, outcome: 'failed', restored: true, message: 'registry reset' },
    });
    const view = mount(createElement(UpdateBanner, { update: update.face, t }));
    expect(view.query('.dsh-invest-home-update-banner')!.textContent)
      .toContain(interpolate(DICT_ZH['update.banner.restored'], { version: '0.2.0' }));
    expect(view.query('.dsh-invest-home-update-banner')!.getAttribute('data-outcome')).toBe('failed');
    view.unmount();
  });
});
