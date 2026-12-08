// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 后台会话要面板:批准框与待批准状态。
 *
 * 这里钉的是**顺序与后果**:批准必须先切会话、再开 tab;拒绝要进冷却,免得重试
 * 变成弹窗风暴;没有切会话的能力时不许假装成功。
 * @module tests/client/session-approval
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import { SessionApprovalDialog } from '../../src/client/components/session-approval-dialog.tsx';
import {
  approveRequest,
  declineRequest,
  getApproval,
  isDeclined,
  requestApproval,
  resetApproval,
  DECLINE_COOLDOWN_MS,
} from '../../src/client/invest/approval.ts';
import { flush, mount } from './helpers/kit.ts';

/** 回 key + 参数的翻译器:断言落在 key 与两个会话 id 上,不必维护一份文案。 */
const t = (key: string, params?: Record<string, string | number>): string => (
  params === undefined ? key : `${key} ${Object.values(params).join(' ')}`
);

afterEach(() => {
  resetApproval();
});

/*
 * 弹窗 portal 到 `document.body`(见组件注释),所以断言与查询都走 body 而不是
 * `mount()` 的容器 —— 只看容器会读到空字符串,那是测试的错,不是界面的错。
 */
function bodyText(): string {
  return document.body.textContent ?? '';
}

describe('待批准状态', () => {
  test('同一个请求只登记一次(连按两次 discovery 不该叠两个框)', () => {
    requestApproval({ caller: 'a', onScreen: 'b', kind: 'dsh-invest' });
    requestApproval({ caller: 'a', onScreen: 'b', kind: 'dsh-invest' });
    expect(getApproval()).toEqual({ caller: 'a', onScreen: 'b', kind: 'dsh-invest' });
  });

  test('拒绝之后进冷却,冷却期内 isDeclined 为真', () => {
    requestApproval({ caller: 'a', onScreen: 'b', kind: 'dsh-invest' });
    declineRequest(1_000);
    expect(getApproval()).toBeUndefined();
    expect(isDeclined('a', 1_000 + DECLINE_COOLDOWN_MS - 1)).toBe(true);
    expect(isDeclined('a', 1_000 + DECLINE_COOLDOWN_MS)).toBe(false);
    // 别的会话不受影响。
    expect(isDeclined('c', 1_000)).toBe(false);
  });

  test('批准会清掉状态(切换与开 tab 由调用方做)', () => {
    requestApproval({ caller: 'a', onScreen: 'b', kind: 'dsh-invest' });
    approveRequest();
    expect(getApproval()).toBeUndefined();
    expect(isDeclined('a')).toBe(false);
  });
});

describe('SessionApprovalDialog', () => {
  test('没有待批准请求时什么都不画', () => {
    const view = mount(<SessionApprovalDialog t={t} />);
    expect(view.query('[role="dialog"]')).toBeNull();
    view.unmount();
  });

  test('有待批准请求时画出两个会话 id 与两个按钮', () => {
    requestApproval({ caller: 'sess-a', onScreen: 'sess-b', kind: 'dsh-invest' });
    const view = mount(<SessionApprovalDialog t={t} />);
    const text = bodyText();
    expect(text).toContain('approval.title');
    expect(text).toContain('sess-a');
    expect(text).toContain('sess-b');
    expect(document.querySelector('.dsh-invest-approval-approve')?.textContent).toBe('approval.approve');
    expect(document.querySelector('.dsh-invest-approval-dismiss')?.textContent).toBe('approval.dismiss');
    view.unmount();
  });

  test('批准:先切会话,再开 tab —— 顺序反了就会把 tab 开进旧会话', async () => {
    const calls: string[] = [];
    const face = {
      canSwitch: () => true,
      switchOnScreen: async (sessionId: string) => { calls.push(`switch:${sessionId}`); return true; },
      openTab: (kind: string) => { calls.push(`open:${kind}`); },
    };
    requestApproval({ caller: 'sess-a', onScreen: 'sess-b', kind: 'dsh-invest' });

    const view = mount(<SessionApprovalDialog t={t} shell={() => face} />);
    await flush(() => {
      (document.querySelector('.dsh-invest-approval-approve') as HTMLButtonElement).click();
    });
    expect(calls).toEqual(['switch:sess-a', 'open:dsh-invest']);
    expect(getApproval()).toBeUndefined();
    view.unmount();
  });

  test('没有切会话的能力:开不了 tab,并在框里说「这个部署做不到」(不是「没生效」)', async () => {
    const openTab = vi.fn();
    const switchOnScreen = vi.fn(async () => true);
    const face = { canSwitch: () => false, switchOnScreen, openTab };
    requestApproval({ caller: 'sess-a', onScreen: 'sess-b', kind: 'dsh-invest' });

    const view = mount(<SessionApprovalDialog t={t} shell={() => face} />);
    await flush(() => {
      (document.querySelector('.dsh-invest-approval-approve') as HTMLButtonElement).click();
    });
    expect(switchOnScreen).not.toHaveBeenCalled();
    expect(openTab).not.toHaveBeenCalled();
    expect(bodyText()).toContain('approval.noCapability');
    view.unmount();
  });

  test('切不过去:不开 tab,并在框里说「切换没生效」', async () => {
    const openTab = vi.fn();
    const face = { canSwitch: () => true, switchOnScreen: async () => false, openTab };
    requestApproval({ caller: 'sess-a', onScreen: 'sess-b', kind: 'dsh-invest' });

    const view = mount(<SessionApprovalDialog t={t} shell={() => face} />);
    await flush(() => {
      (document.querySelector('.dsh-invest-approval-approve') as HTMLButtonElement).click();
    });
    expect(openTab).not.toHaveBeenCalled();
    expect(bodyText()).toContain('approval.failed');
    view.unmount();
  });

  test('拒绝:清掉状态并进冷却,不开任何东西', async () => {
    const openTab = vi.fn();
    const face = { canSwitch: () => true, switchOnScreen: async () => true, openTab };
    requestApproval({ caller: 'sess-a', onScreen: 'sess-b', kind: 'dsh-invest' });

    const view = mount(<SessionApprovalDialog t={t} shell={() => face} />);
    await flush(() => {
      (document.querySelector('.dsh-invest-approval-dismiss') as HTMLButtonElement).click();
    });
    expect(openTab).not.toHaveBeenCalled();
    expect(getApproval()).toBeUndefined();
    expect(isDeclined('sess-a')).toBe(true);
    view.unmount();
  });
});
