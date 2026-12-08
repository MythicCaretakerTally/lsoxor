// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 创建策略前的免责提示与它的会话级记忆。
 * @module tests/client/strategy-disclaimer
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  StrategyDisclaimer, disclaimerAcknowledged, rememberDisclaimer,
} from '../../src/client/components/strategy-disclaimer.tsx';
import { flush, mount } from './helpers/kit.ts';

const t = (key: string): string => key;

afterEach(() => { document.body.innerHTML = ''; sessionStorage.clear(); });

describe('StrategyDisclaimer', () => {
  test('lists all five risks and gates continue behind the acknowledgement', async () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    const view = mount(<StrategyDisclaimer t={t} open onCancel={onCancel} onConfirm={onConfirm} />);
    const dialog = document.body.querySelector('.dsh-invest-disclaimer')!;
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('aria-label')).toBe('trading.disclaimer.title');
    expect(dialog.querySelectorAll('.dsh-invest-disclaimer-list li')).toHaveLength(5);
    expect(dialog.textContent).toContain('trading.disclaimer.risk1');
    expect(dialog.textContent).toContain('trading.disclaimer.risk5');

    const confirm = document.body.querySelector('[data-testid="disclaimer-confirm"]') as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    await flush(() => { (document.body.querySelector('[data-testid="disclaimer-ack"]') as HTMLInputElement).click(); });
    expect(confirm.disabled).toBe(false);
    await flush(() => { confirm.click(); });
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();
    view.unmount();
  });

  test('cancel, Escape and the modal mask end the flow without confirming', async () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    const view = mount(<StrategyDisclaimer t={t} open onCancel={onCancel} onConfirm={onConfirm} />);
    await flush(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    await flush(() => { document.body.querySelector('[data-testid="stub-modal-mask"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await flush(() => { (document.body.querySelector('.dsh-invest-disclaimer-actions button') as HTMLButtonElement).click(); });
    expect(onCancel).toHaveBeenCalledTimes(3);
    expect(onConfirm).not.toHaveBeenCalled();
    view.unmount();
  });

  test('remembers the acknowledgement for the session', () => {
    expect(disclaimerAcknowledged()).toBe(false);
    rememberDisclaimer();
    expect(disclaimerAcknowledged()).toBe(true);
  });

  test('falls back to asking again when sessionStorage is unavailable', () => {
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(disclaimerAcknowledged()).toBe(false);
    expect(() => { rememberDisclaimer(); }).not.toThrow();
    get.mockRestore();
    set.mockRestore();
  });
});
