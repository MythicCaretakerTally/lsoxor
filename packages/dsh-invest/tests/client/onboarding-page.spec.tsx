import { afterEach, describe, expect, test, vi } from 'vitest';
import { OnboardingPageView } from '../../src/client/pages/onboarding-page.tsx';
import {
  setOnboardingFlow,
  type OnboardingFlowValue,
} from '../../src/client/onboarding-surface.ts';
import { flush, mount } from './helpers/kit.ts';

/* 页面渲染到共享 DOM；用例之间清掉投影与 DOM。 */
afterEach(() => {
  setOnboardingFlow(undefined);
  document.body.innerHTML = '';
});

/** 只回 key：断言看的是「哪个状态被画出来」。 */
const t = (key: string): string => key;

function flow(overrides: Partial<OnboardingFlowValue> = {}): OnboardingFlowValue {
  return {
    t,
    busy: false,
    workspaceLabel: 'Invest',
    workspacePath: '/tmp/invest',
    onStart: vi.fn(),
    onPickWorkspace: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  };
}

describe('OnboardingPage', () => {
  test('有 header 和同一份表单；header 返回走 onClose', async () => {
    const value = flow();
    setOnboardingFlow(value);
    const view = mount(<OnboardingPageView params={{}} back={vi.fn()} t={t} />);

    expect(document.body.querySelector('[data-testid="onboarding-page"]')).not.toBeNull();
    expect(document.body.textContent).toContain('onboarding.title');
    expect(document.body.querySelector('.dsh-invest-onboarding-form')).not.toBeNull();

    const back = document.body.querySelector('.dsh-invest-page-back') as HTMLButtonElement | null;
    await flush(() => { back?.click(); });
    expect(value.onClose).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  test('Esc 先被页面接管，写状态而不是直接退栈', async () => {
    const value = flow();
    setOnboardingFlow(value);
    const view = mount(<OnboardingPageView params={{}} back={vi.fn()} t={t} />);
    const root = document.body.querySelector('[data-testid="onboarding-page"]')!;
    await flush(() => {
      root.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(value.onClose).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  test('没有宿主投影时什么都不画', () => {
    const view = mount(<OnboardingPageView params={{}} back={vi.fn()} t={t} />);
    expect(document.body.querySelector('[data-testid="onboarding-page"]')).toBeNull();
    view.unmount();
  });
});
