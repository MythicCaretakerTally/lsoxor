import { describe, expect, it, vi } from 'vitest';
import { SwipePager, decideSwipe, wheelPixels } from '../src/swipe-pager.tsx';
import { flush, mount } from './helpers/render.tsx';

/** jsdom 没有 PointerEvent 构造器；补最小字段。 */
function pointer(type: string, options: {
  clientX: number;
  clientY?: number;
  pointerId?: number;
  pointerType?: string;
}): Event {
  const event = new Event(type, { bubbles: true });
  Object.defineProperties(event, {
    clientX: { value: options.clientX },
    clientY: { value: options.clientY ?? 0 },
    pointerId: { value: options.pointerId ?? 1 },
    pointerType: { value: options.pointerType ?? 'touch' },
    button: { value: 0 },
  });
  return event;
}

describe('SwipePager', () => {
  it('keeps the swipe/wheel thresholds', () => {
    expect(decideSwipe(-80, 400, 0)).toBe(1);
    expect(decideSwipe(80, 400, 0)).toBe(-1);
    expect(decideSwipe(-20, 0, 0)).toBe(0);
    expect(wheelPixels(3, 1)).toBe(48);
  });

  it('drags horizontally and calls onShift; vertical gestures do not', async () => {
    const onShift = vi.fn();
    const view = mount(
      <SwipePager index={0} count={2} onShift={onShift}>
        <div>page</div>
      </SwipePager>,
    );
    await flush(() => {});
    const viewport = view.query('.dsh-invest-ui-swipe-pager-viewport') as HTMLElement;
    const track = view.query('.dsh-invest-ui-swipe-pager-track') as HTMLElement;
    await flush(() => { viewport.dispatchEvent(pointer('pointerdown', { clientX: 200 })); });
    await flush(() => { viewport.dispatchEvent(pointer('pointermove', { clientX: 120, clientY: 2 })); });
    expect(track.dataset['dragging']).toBe('true');
    await flush(() => { viewport.dispatchEvent(pointer('pointerup', { clientX: 120, clientY: 2 })); });
    expect(onShift).toHaveBeenCalledWith(1);
    expect(track.dataset['dragging']).toBe('false');

    await flush(() => { viewport.dispatchEvent(pointer('pointerdown', { clientX: 100, clientY: 100 })); });
    await flush(() => { viewport.dispatchEvent(pointer('pointermove', { clientX: 104, clientY: 200 })); });
    await flush(() => { viewport.dispatchEvent(pointer('pointerup', { clientX: 104, clientY: 200 })); });
    expect(onShift).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  it('鼠标拖动不翻页，留给文字选择', async () => {
    const onShift = vi.fn();
    const view = mount(
      <SwipePager index={0} count={2} onShift={onShift}>
        <div>selectable text</div>
      </SwipePager>,
    );
    await flush(() => {});
    const viewport = view.query('.dsh-invest-ui-swipe-pager-viewport') as HTMLElement;
    const track = view.query('.dsh-invest-ui-swipe-pager-track') as HTMLElement;

    await flush(() => {
      viewport.dispatchEvent(pointer('pointerdown', { clientX: 200, pointerType: 'mouse' }));
    });
    await flush(() => {
      viewport.dispatchEvent(pointer('pointermove', { clientX: 80, pointerType: 'mouse' }));
    });
    expect(track.dataset['dragging']).toBe('false');
    await flush(() => {
      viewport.dispatchEvent(pointer('pointerup', { clientX: 80, pointerType: 'mouse' }));
    });
    expect(onShift).not.toHaveBeenCalled();
    view.unmount();
  });
});
