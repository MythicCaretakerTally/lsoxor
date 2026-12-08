/**
 * 首次引导的 e2e 状态面：它现在既是页面栈整页、也可能是宽档弹窗，还要落
 * `$DSH_HOME/invest/onboarding.json` 与浏览器里的兜底键。所有套件原先各抄了一份，
 * 这里收成一处，只回答三个问题：
 *
 *  - **它在不在**：{@link onboardingPage} / {@link onboardingDialog} / {@link onboardingMounted}；
 *  - **怎么让它别来**：{@link suppressOnboarding}（导航前写本地兜底）与
 *    {@link seedOnboardingDismissed}（直接写状态文件）；
 *  - **怎么让它走**：{@link closeOnboarding}（Later/Close/Back，走的是产品自己的
 *    dismissed 路径，会把状态落盘）。
 *
 * 「过宿主启动门」不在这里 —— 那是宿主的模态，见 `./gates.ts`。
 *
 * @module e2e/support/onboarding
 */

import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { dshHome } from './env.ts';

/** 浏览器侧的「本机已处理过引导」兜底键（与 `client/onboarding-host.tsx` 的 DONE_KEY 同一个）。 */
export const ONBOARDING_DONE_KEY = 'dsh-invest:onboarding:done:v1';

/** 引导标题（`onboarding.title` 的两份字典；末一个是改名前的旧文案，旧产物也能认）。 */
export const ONBOARDING_TITLE = /欢迎使用大烧货投资|欢迎使用 DSH Invest|Welcome to DSH Invest/u;

/** 窄档的引导整页（页面栈里的一页）。 */
export function onboardingPage(page: Page): Locator {
  return page.locator('[data-testid="onboarding-page"]');
}

/** 宽档的引导弹窗。 */
export function onboardingDialog(page: Page): Locator {
  return page.locator('[role="dialog"]').filter({ hasText: ONBOARDING_TITLE });
}

/** 引导此刻是否以任一形态挂在页面上。 */
export async function onboardingMounted(page: Page): Promise<boolean> {
  if (await onboardingPage(page).isVisible().catch(() => false)) return true;
  return onboardingDialog(page).isVisible().catch(() => false);
}

/**
 * 在页面脚本之前把「引导已处理」写进 localStorage。
 *
 * 引导会自动打开，靠事后点 Back 是在跟它赛跑；导航前先把兜底键写下去，
 * 面板挂载时 `localDone()` 就会挡住 auto-open。**测引导本身的故事不要调它**。
 * @param page - Playwright 页面。
 */
export async function suppressOnboarding(page: Page): Promise<void> {
  await page.addInitScript((key: string) => {
    try { localStorage.setItem(key, '1'); } catch { /* 隐私模式 */ }
  }, ONBOARDING_DONE_KEY);
}

/**
 * 让下一次读到的引导状态就是 `dismissed`（直接写隔离 home 的状态文件）。
 *
 * 比点按钮稳：关掉它的按钮文案随语言变、还要求先选市场；这里只是把「已经引导过」
 * 这个前提摆好。宿主每次读 `/onboarding` 都重读文件。
 */
export async function seedOnboardingDismissed(): Promise<void> {
  const home = dshHome();
  if (home === undefined) return;
  const dir = join(home, 'invest');
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'onboarding.json'), JSON.stringify({
    version: 1,
    status: 'dismissed',
    at: new Date().toISOString(),
  }), 'utf8');
}

/** 删掉引导状态，让下一次打开面板回到「没引导过」。 */
export async function forgetOnboarding(): Promise<void> {
  const home = dshHome();
  if (home === undefined) return;
  await rm(join(home, 'invest', 'onboarding.json'), { force: true });
}

/**
 * 把引导标成 `dismissed`：页面侧写一次状态（幂等），并给后续导航种下本地兜底。
 *
 * 用在「不管此刻看不看得见，都从已引导过的状态开始」的套件（mux 的传输层故事）；
 * 只是想过门的故事用 {@link suppressOnboarding} 或 {@link closeOnboarding} 就够。
 * @param page - Playwright 页面。
 */
export async function markOnboardingDismissed(page: Page): Promise<void> {
  await suppressOnboarding(page);
  await page.evaluate(async () => {
    try {
      await fetch('/dsh-invest/onboarding', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ status: 'dismissed' }),
      });
    } catch {
      /* 写不进去时本地兜底键仍然挡住下一次自动打开。 */
    }
  }).catch(() => undefined);
}

/**
 * 关掉引导弹窗（宽档）。
 *
 * 优先点弹窗里的跳过类按钮（它会把 dismissed 落盘），没有就点 X / Esc ——
 * 两条路在实现里都走同一个 `onClose`。
 * @param page - Playwright 页面。
 * @returns 这一次是否真的关了一个面。
 */
export async function closeOnboardingDialog(page: Page): Promise<boolean> {
  const dialog = onboardingDialog(page);
  if (!(await dialog.isVisible().catch(() => false))) return false;
  const skip = dialog.getByRole('button', { name: /Later|稍后|Just look around|随便看看/iu }).first();
  if (await skip.isVisible().catch(() => false) && await skip.isEnabled().catch(() => false)) {
    await skip.click({ timeout: 4_000 }).catch(() => undefined);
  } else {
    const close = dialog.getByRole('button', { name: /^Close$|^关闭$/u }).first();
    if (await close.isVisible().catch(() => false)) await close.click({ timeout: 4_000 }).catch(() => undefined);
    else await page.keyboard.press('Escape');
  }
  await dialog.waitFor({ state: 'detached', timeout: 3_000 }).catch(() => undefined);
  await page.waitForTimeout(300);
  return true;
}

/**
 * 关掉引导整页（窄档）。
 *
 * 页面 header 的返回就是跳过：它会写 dismissed 再退栈，所以这是唯一会落盘的动作。
 * @param page - Playwright 页面。
 * @returns 这一次是否真的关了一个面。
 */
export async function closeOnboardingPage(page: Page): Promise<boolean> {
  const stack = onboardingPage(page);
  if (!(await stack.isVisible().catch(() => false))) return false;
  const back = stack.locator('.dsh-invest-page-back').first();
  if (await back.isVisible().catch(() => false)) await back.click({ timeout: 4_000 }).catch(() => undefined);
  else await page.keyboard.press('Escape');
  await stack.waitFor({ state: 'detached', timeout: 3_000 }).catch(() => undefined);
  await page.waitForTimeout(300);
  return true;
}

/**
 * 把当前挂着的引导面都关掉（弹窗或整页，可能是先弹窗后整页）。
 * @param page - Playwright 页面。
 */
export async function closeOnboarding(page: Page): Promise<void> {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    if (await closeOnboardingDialog(page)) continue;
    if (await closeOnboardingPage(page)) continue;
    return;
  }
}
