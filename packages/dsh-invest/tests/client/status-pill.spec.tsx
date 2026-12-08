// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 状态胶囊:列表、详情、Executor Session 页共用同一种结构。
 *
 * 文案由调用方传**已翻译**的 label,所以这里只需要钉住结构(tone + dot + 文本):
 * 组件自己不知道语言,也不会把原始 i18n key 画到界面上。
 * @module tests/client/status-pill
 */

import { describe, expect, test } from 'vitest';
import { StatusPill } from '../../src/client/components/status-pill.tsx';
import { mount } from './helpers/kit.ts';

describe('StatusPill', () => {
  test('running 渲染 ok tone 与圆点', () => {
    const view = mount(<StatusPill status="running" label="Running" />);
    expect(view.query('.dsh-invest-status')?.getAttribute('data-tone')).toBe('ok');
    expect(view.query('.dsh-invest-status-dot')).not.toBeNull();
    expect(view.text()).toBe('Running');
    view.unmount();
  });

  test('每个 Executor Session 状态都有对应的 tone(0 个状态漏成空胶囊)', () => {
    const cases = [
      ['created', 'idle'],
      ['running', 'ok'],
      ['stopped', 'idle'],
      ['failed', 'error'],
    ] as const;
    for (const [status, tone] of cases) {
      const view = mount(<StatusPill status={status} label={status} />);
      expect(view.query('.dsh-invest-status')?.getAttribute('data-tone'), status).toBe(tone);
      view.unmount();
    }
  });

  test('圆点只是装饰,不参与朗读', () => {
    const view = mount(<StatusPill status="stopped" label="Stopped" />);
    expect(view.query('.dsh-invest-status-dot')?.getAttribute('aria-hidden')).toBe('true');
    view.unmount();
  });
});
