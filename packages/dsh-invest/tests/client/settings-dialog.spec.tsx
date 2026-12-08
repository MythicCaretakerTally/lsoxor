// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { afterEach, describe, expect, test, vi } from 'vitest';
import { SettingsDialog } from '../../src/client/components/settings-dialog.tsx';
import type { SettingsApi } from '../../src/client/settings-api.ts';
import { DEFAULT_SETTINGS, type InvestSettings } from '../../src/shared/settings.ts';
import { flush, mount } from './helpers/kit.ts';

/* 对话框 portal 到 body:用例之间必须清掉上一份 DOM。 */
afterEach(() => { document.body.innerHTML = ''; });

/** 只回 key:断言看的是「哪个状态被画出来」,不是翻译。 */
const t = (key: string): string => key;

/** 设置客户端的替身;每个方法都能被单独换掉。 */
function settingsApi(read: () => Promise<InvestSettings> = async () => DEFAULT_SETTINGS) {
  const api = {
    read: vi.fn(read),
    write: vi.fn(async (next: InvestSettings) => next),
  };
  return { client: api as unknown as SettingsApi, ...api };
}

describe('SettingsDialog', () => {
  test('reads settings and opens on the requested tab', async () => {
    const stub = settingsApi();
    const view = mount(<SettingsDialog t={t} initialTab="trading" api={stub.client} onClose={vi.fn()} />);
    await flush(() => {});
    expect(stub.read).toHaveBeenCalledTimes(1);
    // 打开时停在交易账户页,而不是默认的「通用」。
    expect(document.body.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe('prefs.tab.trading');
    view.unmount();
  });

  test('a failed read is retryable and the dialog recovers in place', async () => {
    let attempts = 0;
    const stub = settingsApi(async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('settings down');
      return DEFAULT_SETTINGS;
    });
    const view = mount(<SettingsDialog t={t} initialTab="providers" api={stub.client} onClose={vi.fn()} />);
    await flush(() => {});

    expect(document.body.textContent).toContain('prefs.loadFailed');
    await flush(() => { (document.body.querySelector('.dsh-invest-dialog-state button') as HTMLButtonElement).click(); });
    await flush(() => {});

    expect(stub.read).toHaveBeenCalledTimes(2);
    // 读到之后画的是设置内容,不是「读取失败」。
    expect(document.body.querySelector('[data-testid="provider-config"]')).not.toBeNull();
    view.unmount();
  });

  test('renders nothing when the deployment has no settings client', async () => {
    const view = mount(<SettingsDialog t={t} initialTab="trading" onClose={vi.fn()} />);
    await flush(() => {});
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    view.unmount();
  });
});
