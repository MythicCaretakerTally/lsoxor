// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import { TimeField } from '../src/time-field.tsx';
import { flush, mount } from './helpers/render.tsx';

describe('TimeField', () => {
  it('is a labelled native time input and emits the picked value', async () => {
    const onValueChange = vi.fn();
    const view = mount(<TimeField label="At" value="09:30" onValueChange={onValueChange} />);
    await flush(() => {});
    const input = view.query('input[type="time"]') as HTMLInputElement;
    expect(input).not.toBeNull();
    expect(view.text()).toContain('At');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(input, '10:45');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    expect(onValueChange).toHaveBeenCalledWith('10:45');
    view.unmount();
  });
});
