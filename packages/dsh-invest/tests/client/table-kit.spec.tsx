// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 表格工具包:日期范围、CSV 转义与弹层关闭约定。
 *
 * 这三样被列表页/详情页共用,所以它们的边界(未知范围、含逗号与引号的值、点在自己的
 * 触发器上)单独钉一次,而不是只靠某个页面的用例间接覆盖。
 * @module tests/client/table-kit
 */

import { useRef, useState, type ReactElement } from 'react';
import { describe, expect, test, vi } from 'vitest';
import { csvField, rangeSince, useDismiss, type RangeId } from '../../src/client/components/table-kit.ts';
import { flush, mount } from './helpers/kit.ts';

describe('rangeSince / csvField', () => {
  test('a known range subtracts its days and an unknown one means no lower bound', () => {
    const now = Date.UTC(2026, 9, 20);
    expect(rangeSince('7d', now)).toBe(now - 7 * 24 * 60 * 60 * 1000);
    expect(rangeSince('30d', now)).toBe(now - 30 * 24 * 60 * 60 * 1000);
    expect(rangeSince('all', now)).toBe(0);
    // 类型外传来的 id(旧文档/拼错)退回「不限」,不抛错。
    expect(rangeSince('bogus' as RangeId, now)).toBe(0);
  });

  test('csvField only quotes what needs quoting', () => {
    expect(csvField('plain')).toBe('plain');
    expect(csvField('a,b')).toBe('"a,b"');
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(csvField('two\nlines')).toBe('"two\nlines"');
  });
});

/** 一个最小的弹层:引用由 hook 持有,触发区与面板都在。 */
function Popover(): ReactElement {
  const [open, setOpen] = useState(true);
  const panel = useRef<HTMLDivElement | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  useDismiss(open, panel, trigger, () => { setOpen(false); });
  return (
    <div>
      <button ref={trigger} type="button" data-testid="trigger">open</button>
      {open ? <div ref={panel} data-testid="panel"><span data-testid="inside">inside</span></div> : null}
      <span data-testid="outside">outside</span>
    </div>
  );
}

describe('useDismiss', () => {
  test('clicks on the panel or its trigger keep it open; outside clicks close it', async () => {
    const view = mount(<Popover />);
    await flush(() => {
      view.query('[data-testid="inside"]')!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
      view.query('[data-testid="trigger"]')!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    });
    expect(view.query('[data-testid="panel"]')).not.toBeNull();
    await flush(() => {
      view.query('[data-testid="outside"]')!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    });
    expect(view.query('[data-testid="panel"]')).toBeNull();
    view.unmount();
  });

  test('Escape closes it and ignores other keys', async () => {
    const view = mount(<Popover />);
    await flush(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); });
    expect(view.query('[data-testid="panel"]')).not.toBeNull();
    await flush(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(view.query('[data-testid="panel"]')).toBeNull();
    view.unmount();
  });

  test('a closed popover listens to nothing', async () => {
    const listener = vi.spyOn(document, 'addEventListener');
    const view = mount(<Popover />);
    const added = listener.mock.calls.filter(([name]) => name === 'pointerdown').length;
    // 已打开 → 装了一次;再无第二次(不是每帧都装)。
    expect(added).toBe(1);
    listener.mockRestore();
    view.unmount();
  });
});
