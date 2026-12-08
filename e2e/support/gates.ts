// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 「启动门」的 e2e 公共动作：干净 `DSH_HOME` 首屏会盖住界面、吃掉点击的那几层。
 *
 * 一共三层，来历不同、出口也不同，别再把它们揉成一份复制粘贴：
 *
 *  1. **宿主自己的门**：登录/「Get started」模态、API key 引导的「稍后配置」、
 *     预览说明的「继续」。{@link dismissHostGates}
 *  2. **投资插件的首启引导**：宽档是弹窗，窄档是页面栈整页。{@link closeOnboarding}
 *     （见 `./onboarding.ts`）
 *  3. 两者都要清的那一步：{@link dismissStartupGates}
 *
 * 顺序是有讲究的：登录模态必须最先（它不关，后面的按钮即使存在也点不动），
 * 投资引导的弹窗要在「稍后配置 / 继续」之前（那几个按钮可能被它压在后面）。
 *
 * 测引导本身的故事**不能**用 2/3 的完整版 —— 它们会把被测对象关掉。那是
 * `dismissHostGates` 存在的理由。
 *
 * @module e2e/support/gates
 */

import type { Locator, Page } from '@playwright/test';
import {
  closeOnboarding,
  closeOnboardingDialog,
  closeOnboardingPage,
  markOnboardingDismissed,
  onboardingMounted,
} from './onboarding.ts';

/** 关宿主登录/「Get started」模态。 */
async function closeLoginGate(page: Page): Promise<boolean> {
  const login = page.getByRole('dialog', { name: /Get started|开始使用/u });
  if (!(await login.isVisible().catch(() => false))) return false;
  const close = login.getByRole('button', { name: /^Close$|^关闭$/u }).first();
  if (await close.isVisible().catch(() => false)) await close.click({ timeout: 4_000 }).catch(() => undefined);
  else await page.keyboard.press('Escape');
  // 关闭有动画；遮罩没散尽就点下一处仍是白等。
  await page.waitForTimeout(500);
  return true;
}

/** 点 API key 引导的「稍后配置」。 */
async function closeConfigureLater(page: Page): Promise<boolean> {
  const later = page.getByRole('button', { name: /^(Configure later|Later|稍后配置|稍后)$/u }).first();
  if (!(await later.isVisible().catch(() => false))) return false;
  await later.click({ timeout: 4_000 }).catch(() => undefined);
  await page.waitForTimeout(400);
  return true;
}

/** 点预览说明的「继续」；被更后面的模态压住而 disabled 时只等下一拍。 */
async function closePreview(page: Page): Promise<boolean> {
  const preview = page.getByRole('button', { name: /^Continue$|^继续$/u }).first();
  if (!(await preview.isVisible().catch(() => false))) return false;
  if (await preview.isEnabled().catch(() => false)) await preview.click({ timeout: 4_000 }).catch(() => undefined);
  await page.waitForTimeout(400);
  return true;
}

/** 一步一个面；每一步返回「这次有没有动到东西」。 */
type GateStep = (page: Page) => Promise<boolean>;

/**
 * 按顺序反复关，直到一圈下来什么都没关掉。
 * @param page - Playwright 页面。
 * @param steps - 单步。
 * @param attempts - 上限。
 */
async function drain(page: Page, steps: readonly GateStep[], attempts: number): Promise<void> {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    let acted = false;
    for (const step of steps) {
      if (await step(page)) {
        acted = true;
        break;
      }
    }
    if (!acted) return;
  }
}

/**
 * 只关宿主自己的启动门（登录 / API key / 预览）。
 *
 * 测投资引导的故事用它：投资插件的首启引导是**被测对象**，不能顺手关掉。
 * @param page - Playwright 页面。
 */
export async function dismissHostGates(page: Page): Promise<void> {
  await drain(page, [closeLoginGate, closeConfigureLater, closePreview], 8);
}

/**
 * 过宿主门 + 投资引导**弹窗**（不碰页面栈整页）。
 *
 * `openChart` 在导航途中用的就是这一档：窄档的引导整页是 `openChart` 之后才挂上来的，
 * 在这里关它会和自动打开赛跑；抑制靠 `openChart` 在导航前写本地兜底键。
 * @param page - Playwright 页面。
 */
export async function passModalGates(page: Page): Promise<void> {
  await drain(page, [closeLoginGate, closeOnboardingDialog, closeConfigureLater, closePreview], 12);
}

/**
 * 点一个可能被宿主启动门挡住的控件。
 *
 * 预览说明 / 登录门会在导航后过一拍才挂上来；每次尝试前先过一遍门，点不动就退避再试。
 * @param page - Playwright 页面。
 * @param target - 要点的控件。
 * @param options - 重试次数与单次点击超时。
 */
export async function clickThroughGates(
  page: Page,
  target: Locator,
  options: { readonly attempts?: number; readonly timeout?: number } = {},
): Promise<void> {
  let lastError: unknown;
  for (let attempt = 0; attempt < (options.attempts ?? 8); attempt += 1) {
    await passModalGates(page);
    try {
      await target.click({ timeout: options.timeout ?? 3_000 });
      return;
    } catch (error) {
      lastError = error;
      await page.waitForTimeout(400);
    }
  }
  throw lastError instanceof Error ? lastError : new Error('clickThroughGates: target was not clickable');
}

/**
 * 关掉所有会盖住界面的启动门：宿主门 + 投资引导（弹窗或整页）。
 * @param page - Playwright 页面。
 */
export async function dismissStartupGates(page: Page): Promise<void> {
  await drain(page, [closeLoginGate, closeOnboardingDialog, closeConfigureLater, closeOnboardingPage, closePreview], 10);
}

/**
 * 从「已经引导过、门都关完」的状态开始：先把状态写死，再收掉当前挂着的面。
 *
 * 与 {@link dismissStartupGates} 的区别是**不依赖此刻能不能点到按钮**：状态先落盘/
 * 落本地，退不掉就重载一次。传输层那类「只看请求」的故事用它。
 * @param page - Playwright 页面。
 */
export async function dismissOnboarding(page: Page): Promise<void> {
  await markOnboardingDismissed(page);
  await dismissHostGates(page);
  await closeOnboarding(page);
  if (!(await onboardingMounted(page))) return;
  // 兜底：一整页退不掉就重载一次，状态已经落盘。
  await page.reload({ waitUntil: 'domcontentloaded' });
  await dismissHostGates(page);
  await closeOnboarding(page);
}
