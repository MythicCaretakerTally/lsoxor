import { afterEach, describe, expect, test, vi } from 'vitest';
import { OnboardingDialog } from '../../src/client/components/onboarding-dialog.tsx';
import { flush, mount } from './helpers/kit.ts';

/* 对话框 portal 到 body:用例之间必须清掉上一份 DOM。 */
afterEach(() => { document.body.innerHTML = ''; });

/** 只回 key：断言看的是「哪个状态被画出来」。 */
const t = (key: string): string => key;

function buttonByText(text: string): HTMLButtonElement | undefined {
  return [...document.body.querySelectorAll('button')]
    .find((node) => node.textContent?.includes(text)) as HTMLButtonElement | undefined;
}

const base = {
  t,
  workspaceLabel: 'Invest',
  workspacePath: '/tmp/invest',
  onStart: vi.fn(),
  onPickWorkspace: vi.fn(),
  onClose: vi.fn(),
};

describe('OnboardingDialog', () => {
  test('未选市场时「开始」禁用，选一个后可用', async () => {
    const view = mount(<OnboardingDialog {...base} busy={false} />);
    const start = buttonByText('onboarding.start')!;
    expect(start.disabled).toBe(true);
    await flush(() => { (buttonByText('onboarding.market.cn') as HTMLButtonElement).click(); });
    expect(buttonByText('onboarding.start')!.disabled).toBe(false);
    view.unmount();
  });

  test('市场多选；目标单选且默认先看盘', async () => {
    const view = mount(<OnboardingDialog {...base} busy={false} />);
    await flush(() => {
      for (const node of document.body.querySelectorAll('[aria-pressed]')) {
        if (node.textContent?.includes('onboarding.market.')) (node as HTMLElement).click();
      }
    });
    expect(document.body.querySelectorAll('[aria-pressed="true"]').length).toBe(5);

    const radios = [...document.body.querySelectorAll('[role="radio"]')];
    expect(radios[0]?.getAttribute('aria-checked')).toBe('true');
    await flush(() => { (radios[1] as HTMLElement).click(); });
    const after = [...document.body.querySelectorAll('[role="radio"]')];
    expect(after[0]?.getAttribute('aria-checked')).toBe('false');
    expect(after[1]?.getAttribute('aria-checked')).toBe('true');
    view.unmount();
  });

  test('右上关闭走 onClose（footer 不再放「稍后」）', () => {
    const view = mount(<OnboardingDialog {...base} busy={false} />);
    const close = document.body.querySelector('button[aria-label="onboarding.close"]') as HTMLButtonElement | null;
    close?.click();
    expect(base.onClose).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  test('工作区名与路径可见；换一个位置走 onPickWorkspace', () => {
    const view = mount(<OnboardingDialog {...base} busy={false} />);
    expect(document.body.textContent).toContain('Invest');
    expect(document.body.textContent).toContain('/tmp/invest');
    buttonByText('onboarding.workspace.pick')!.click();
    expect(base.onPickWorkspace).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  test('busy 时开始禁用；error 文本可见', async () => {
    const view = mount(<OnboardingDialog {...base} busy error="onboarding.error.prefill" />);
    await flush(() => {});
    expect(buttonByText('onboarding.start')!.disabled).toBe(true);
    expect(document.body.textContent).toContain('onboarding.error.prefill');
    view.unmount();
  });

  test('预填失败时给出可复制的兜底内容与「完成」', async () => {
    const onCopyFallback = vi.fn();
    const onFinishFallback = vi.fn();
    const view = mount(<OnboardingDialog
      {...base}
      busy={false}
      fallbackPrompt="引导正文"
      fallbackCopied={false}
      onCopyFallback={onCopyFallback}
      onFinishFallback={onFinishFallback}
    />);
    const textarea = document.body.querySelector('textarea') as HTMLTextAreaElement;
    expect(textarea.value).toBe('引导正文');
    await flush(() => { buttonByText('onboarding.fallback.copy')!.click(); });
    expect(onCopyFallback).toHaveBeenCalledTimes(1);
    await flush(() => { buttonByText('onboarding.fallback.done')!.click(); });
    expect(onFinishFallback).toHaveBeenCalledTimes(1);
    /* 兜底是收尾页：翻页条不该再把用户带去空白页。 */
    expect(document.body.querySelector('[data-testid="onboarding-pager"]')).toBeNull();
    view.unmount();
  });

  test('恢复上次选择；方向键切换目标；关闭带上当前答案', async () => {
    const onClose = vi.fn();
    const view = mount(<OnboardingDialog
      {...base}
      busy={false}
      initialMarkets={['cn', 'crypto']}
      initialGoal="research"
      onClose={onClose}
    />);
    expect(document.body.querySelector('[data-market="cn"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(document.body.querySelector('[data-goal="research"]')?.getAttribute('aria-checked')).toBe('true');

    const group = document.body.querySelector('[role="radiogroup"]')!;
    await flush(() => {
      group.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    expect(document.body.querySelector('[data-goal="paper-trade"]')?.getAttribute('aria-checked')).toBe('true');

    const close = document.body.querySelector('button[aria-label="onboarding.close"]') as HTMLButtonElement | null;
    await flush(() => { close?.click(); });
    expect(onClose).toHaveBeenCalledWith({ markets: ['cn', 'crypto'], goal: 'paper-trade' });
    view.unmount();
  });

  test('窄屏分页：没选市场不前进；选后逐页前进/后退，焦点跟页走', async () => {
    const view = mount(<OnboardingDialog {...base} busy={false} />);
    const layout = (): Element => document.body.querySelector('.dsh-invest-onboarding-layout')!;
    expect(layout().getAttribute('data-page')).toBe('0');

    const next = (): HTMLButtonElement => buttonByText('onboarding.pager.next')!;
    expect(next().disabled).toBe(true);
    await flush(() => { next().click(); });
    expect(layout().getAttribute('data-page')).toBe('0');

    await flush(() => { (document.body.querySelector('[data-market="cn"]') as HTMLButtonElement).click(); });
    expect(next().disabled).toBe(false);
    await flush(() => { next().click(); });
    expect(layout().getAttribute('data-page')).toBe('1');
    expect(document.activeElement?.textContent).toContain('onboarding.goals.label');

    await flush(() => { next().click(); });
    expect(layout().getAttribute('data-page')).toBe('2');
    expect(document.activeElement?.textContent).toContain('onboarding.startPage.title');
    expect(document.body.textContent).toContain('onboarding.profile.markets');

    await flush(() => { (buttonByText('onboarding.pager.back') as HTMLButtonElement).click(); });
    expect(layout().getAttribute('data-page')).toBe('1');
    expect(document.activeElement?.textContent).toContain('onboarding.goals.label');
    view.unmount();
  });

  test('降级说明在点之前就可见', async () => {
    const view = mount(<OnboardingDialog {...base} busy={false} hint="onboarding.hint.legacy" />);
    expect(document.body.textContent).toContain('onboarding.hint.legacy');
    view.unmount();
  });

  test('chips 是 toggle、目标组是 radiogroup；插画已移除', () => {
    const view = mount(<OnboardingDialog {...base} busy={false} />);
    expect(document.body.querySelector('[data-testid="onboarding-art"]')).toBeNull();
    expect(document.body.querySelector('[data-testid="onboarding-steps"]')).toBeNull();
    expect(document.body.querySelector('[role="radiogroup"]')).not.toBeNull();
    expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();
    view.unmount();
  });
});

test('没选市场时提示贴着市场选项，选完消失', async () => {
  const view = mount(<OnboardingDialog {...base} busy={false} />);
  await flush(() => {});
  const hint = document.body.querySelector('.dsh-invest-onboarding-need-block');
  expect(hint).not.toBeNull();
  expect(hint!.textContent).toContain('onboarding.needMarket');
  await flush(() => { (buttonByText('onboarding.market.cn') as HTMLButtonElement).click(); });
  expect(document.body.querySelector('.dsh-invest-onboarding-need-block')).toBeNull();
  view.unmount();
});

test('开始引导进模板卡；点卡才把模板 id 交给宿主；回上一屏保留选择', async () => {
  const onStart = vi.fn();
  const view = mount(<OnboardingDialog {...base} busy={false} onStart={onStart} />);
  await flush(() => { (buttonByText('onboarding.market.cn') as HTMLButtonElement).click(); });
  await flush(() => { buttonByText('onboarding.start')!.click(); });

  const templates = document.body.querySelector('[data-testid="onboarding-templates"]');
  expect(templates).not.toBeNull();
  expect(document.body.textContent).toContain('onboarding.template.watch.title');
  expect(document.body.textContent).toContain('onboarding.template.paper.blurb');
  expect(onStart).not.toHaveBeenCalled();

  await flush(() => {
    (document.body.querySelector('[data-testid="onboarding-template-chart"]') as HTMLButtonElement).click();
  });
  expect(onStart).toHaveBeenCalledWith({ markets: ['cn'], goal: 'watch', template: 'chart' });

  view.unmount();
});

test('模板卡上标出已经跑过的卡', async () => {
  const view = mount(<OnboardingDialog {...base} busy={false} completedTemplates={['paper']} />);
  await flush(() => { (buttonByText('onboarding.market.cn') as HTMLButtonElement).click(); });
  await flush(() => { buttonByText('onboarding.start')!.click(); });
  expect(document.body.querySelector('[data-testid="onboarding-template-paper"]')?.textContent)
    .toContain('onboarding.templates.done');
  expect(document.body.querySelector('[data-testid="onboarding-template-watch"]')?.textContent)
    .not.toContain('onboarding.templates.done');
  view.unmount();
});
