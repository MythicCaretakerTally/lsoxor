/**
 * 偏好对话框宿主:请求打开、停在指定页签、两个席位只画一份。
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import { createElement } from 'react';
import { PreferencesHost } from '../../../src/client/components/preferences-host.tsx';
import { createInvestPreferences } from '../../../src/client/invest/preferences.ts';
import { DEFAULT_SETTINGS, type InvestSettings } from '../../../src/shared/settings.ts';
import type { SettingsApi } from '../../../src/client/settings-api.ts';
import { flush, mount, type Mounted } from '../helpers/kit.ts';

/* 对话框 portal 到 body:用例之间必须清掉上一份 DOM。 */
afterEach(() => { document.body.innerHTML = ''; });

/** 只回 key:断言看的是「哪一页被打开」,不是翻译。 */
const t = (key: string): string => key;

/** 设置客户端替身。 */
function settingsApi(): SettingsApi {
  return {
    read: vi.fn(async () => DEFAULT_SETTINGS),
    write: vi.fn(async (next: InvestSettings) => next),
    testProxy: vi.fn(async () => ({ ok: true, latencyMs: 1, target: 'example.com' })),
  } as unknown as SettingsApi;
}

const mountedHosts: Mounted[] = [];

/** 挂一个宿主,并在用例结束时统一卸载。 */
function host(
  api = createInvestPreferences(),
  seat: 'tab' | 'main' = 'tab',
): { view: Mounted; api: ReturnType<typeof createInvestPreferences> } {
  const view = mount(createElement(PreferencesHost, { t, seat, api, settingsApi: settingsApi() }));
  mountedHosts.push(view);
  return { view, api };
}

afterEach(() => {
  while (mountedHosts.length > 0) mountedHosts.pop()?.unmount();
});

describe('PreferencesHost', () => {
  test('没有请求时什么都不画', () => {
    host();
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  });

  test('请求打开时停在指定页签', async () => {
    const { api } = host();
    await flush(() => { api.open('trading'); });
    await flush(() => undefined);

    expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();
    expect(document.body.querySelector('[role="tab"][aria-selected="true"]')?.textContent)
      .toBe('prefs.tab.trading');
  });

  test('关闭请求让所有宿主同步收起', async () => {
    const { api } = host();
    await flush(() => { api.open('trading'); });
    await flush(() => undefined);
    expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();

    await flush(() => { api.close(); });
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  });

  test('两个席位只在自己那一席画', async () => {
    const preferences = createInvestPreferences();
    host(preferences, 'tab');
    host(preferences, 'main');

    await flush(() => { preferences.open('trading', 'tab'); });
    await flush(() => undefined);
    expect(document.body.querySelectorAll('[role="dialog"]')).toHaveLength(1);

    await flush(() => { preferences.close(); });
    await flush(() => { preferences.open('general', 'main'); });
    await flush(() => undefined);
    expect(document.body.querySelectorAll('[role="dialog"]')).toHaveLength(1);
    expect(document.body.querySelector('[role="tab"][aria-selected="true"]')?.textContent)
      .toBe('prefs.tab.general');
  });
});
