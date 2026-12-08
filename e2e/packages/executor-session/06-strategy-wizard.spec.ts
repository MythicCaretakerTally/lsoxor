// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 8:从「新建策略」向导创建一条策略。
 *
 * 轨迹是真实用户能走的那条:策略列表 → 新建策略 → 提示词与名称(同一屏) → 数据源
 * → 风险确认 → 创建。第 2 步只有数据源:账户在执行时随 Executor Session 指定，不绑定在策略上；
 * 这里的「添加数据源」打开同一个设置对话框，验证设置与向导之间的状态同步。
 */

import { expect, test } from '@playwright/test';
import { openTrading, unique } from '../../support/trading.ts';

/** 截图用:host 的深浅色由 html/body 的属性驱动,切换后等一帧让 CSS 变量生效。 */
async function setTheme(page: import('@playwright/test').Page, dark: boolean): Promise<void> {
  await page.evaluate((enabled) => {
    for (const element of [document.documentElement, document.body]) {
      if (enabled) {
        element.setAttribute('data-ds-dark-theme', '');
        element.setAttribute('data-theme', 'dark');
      } else {
        element.removeAttribute('data-ds-dark-theme');
        element.removeAttribute('data-theme');
      }
    }
  }, dark);
  await page.waitForTimeout(150);
}

test.describe('US-8 创建策略向导', () => {
  test('用提示词创建策略并出现在列表里', async ({ page }, testInfo) => {
    await openTrading(page);
    // openTrading 会停在「管理工作区」；向导在策略列表上，所以先返回列表。
    const back = page.getByTestId('manage-back');
    if (await back.isVisible().catch(() => false)) await back.click();
    await expect(page.locator('.dsh-invest-strategy-list')).toBeVisible({ timeout: 15_000 });

    await page.getByTestId('trading-new-strategy').click();
    // 第一次新建先过会话级免责提示;不勾选不能继续。
    const disclaimer = page.locator('.dsh-invest-disclaimer');
    await expect(disclaimer).toBeVisible();
    await expect(page.getByTestId('disclaimer-confirm')).toBeDisabled();
    await page.getByTestId('disclaimer-ack').check();
    await page.getByTestId('disclaimer-confirm').click();
    await expect(disclaimer).toBeHidden();

    const wizard = page.getByTestId('strategy-wizard');
    await expect(wizard).toBeVisible();
    // 第 1 步:来源、内容、名称、描述、标签与落盘路径在同一屏。
    await expect(wizard).toContainText(/名称 \/ 描述|Name \/ description/i);
    await expect(wizard.getByTestId('wizard-next')).toBeDisabled();
    // 出口始终在视口里:这是布局回归的判据,而不是「元素存在」。
    await expect(wizard.getByTestId('wizard-next')).toBeInViewport();
    await page.screenshot({ path: testInfo.outputPath('us8-1-identity.png') });
    await wizard.getByTestId('wizard-choice-prompt').click();
    await expect(wizard.getByTestId('wizard-next')).toBeDisabled();
    await expect(wizard.getByTestId('wizard-path')).toContainText(/strategies\/.*\/strategy\.md/);
    await wizard.getByTestId('wizard-prompt').fill('Buy when the 1h close breaks the prior 20-bar high, stop at the breakout level, risk 1% per trade.');
    // 提示词一填,建议名称与路径就跟着换;用户仍可改名。
    await expect(wizard.getByTestId('wizard-path')).toContainText(/strategies\/buy-when-the/);
    const name = unique('Wizard Strategy');
    await wizard.getByTestId('wizard-name').fill(name);
    // 名称生成 slug,预览必须是真实会落盘的路径。
    await expect(wizard.getByTestId('wizard-path')).toContainText(/strategies\/wizard-strategy-[a-z0-9-]+\/strategy\.md/);
    await expect(wizard.getByTestId('wizard-next')).toBeEnabled();
    await page.screenshot({ path: testInfo.outputPath('us8-1-prompt.png') });
    await wizard.getByTestId('wizard-next').click();

    // 第 2 步只有数据源:账户不绑在策略上,Next 仍可用。
    await expect(wizard).toContainText(/数据源|Data sources/i);
    await expect(wizard).not.toContainText(/交易账户|Trading accounts/i);
    await expect(wizard.getByTestId('wizard-next')).toBeEnabled();

    // 「添加数据源」指向设置的「数据」页;关掉之后向导仍停在第二步。
    await wizard.getByTestId('wizard-add-source').click();
    const settings = page.locator('.dsh-invest-dialog');
    await expect(settings).toBeVisible();
    await expect(settings.getByRole('tab', { name: /Provider settings|提供商配置/i })).toHaveAttribute('aria-selected', 'true');
    // 宿主 Modal 有 200ms 的淡入;截图要等它结束,否则会拍到半透明的中间帧。
    await expect(settings).toHaveCSS('opacity', '1');
    await page.screenshot({ path: testInfo.outputPath('us8-3-settings.png') });
    await settings.getByRole('button', { name: /^(关闭|Close)$/i }).first().click();
    await expect(settings).toBeHidden({ timeout: 10_000 });
    await expect(wizard.getByTestId('wizard-next')).toBeVisible();

    await page.screenshot({ path: testInfo.outputPath('us8-3-bindings.png') });

    // 大组默认折叠;展开后是一张带发丝分隔的列表,不是一叠卡片。
    const publicGroup = wizard.getByTestId('wizard-source-group-title-public');
    if (await publicGroup.isVisible().catch(() => false)) {
      await publicGroup.click();
      await expect(wizard.locator('[data-testid^="wizard-source-row-"]').first()).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath('us8-3-bindings-expanded.png') });
      await setTheme(page, true);
      await page.screenshot({ path: testInfo.outputPath('us8-3-bindings-dark.png') });
      await setTheme(page, false);
      await publicGroup.click();
    }
    await wizard.getByTestId('wizard-next').click();

    // 第 3 步:单选风控规则 + 硬上限;默认人类审批。
    await expect(wizard.getByTestId('wizard-rule-human-approval')).toHaveAttribute('aria-checked', 'true');
    await expect(wizard.getByTestId('wizard-rule-full-access')).toBeVisible();
    await expect(wizard.getByTestId('wizard-max-order')).toBeVisible();
    await expect(wizard.getByTestId('wizard-max-position')).toHaveValue('3000');
    await expect(wizard.getByTestId('wizard-max-daily-loss')).toHaveValue('500');
    await page.screenshot({ path: testInfo.outputPath('us8-4-risk.png') });
    await wizard.getByTestId('wizard-next').click();

    // 第 4 步:确认摘要之后才能创建。
    await expect(wizard.getByTestId('wizard-confirm-path')).toContainText(/strategies\/wizard-strategy-[a-z0-9-]+\/strategy\.md/);
    await expect(wizard.getByTestId('wizard-confirm-limits')).toContainText(/Max position/i);
    await expect(wizard.getByTestId('wizard-create')).toBeEnabled();
    await expect(wizard.getByTestId('wizard-create')).toBeInViewport();
    await page.screenshot({ path: testInfo.outputPath('us8-5-confirm.png') });

    // 矮视口:正文滚动、动作条不动。卡片整体滚动时正是这里会把出口推出屏幕。
    await page.setViewportSize({ width: 900, height: 560 });
    await expect(wizard.getByTestId('wizard-create')).toBeInViewport();
    await expect(wizard.getByTestId('wizard-step-title')).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('us8-5-small.png') });
    await page.setViewportSize({ width: 1440, height: 900 });
    await wizard.getByTestId('wizard-create').click();

    // 成功后向导关闭,列表重读并出现新行(slug 是 id 的一部分,行里同时有名字)。
    await expect(wizard).toBeHidden({ timeout: 20_000 });
    const row = page.locator('.dsh-invest-strategy-row').filter({ hasText: name }).first();
    await expect(row).toBeVisible({ timeout: 20_000 });
    await expect(row).toContainText(/Wizard Strategy|wizard-strategy-/i);
    await page.screenshot({ path: testInfo.outputPath('us8-strategy-wizard.png'), fullPage: true });
  });
});

test.describe('US-8 模板下拉', () => {
  test('选中模板自动填身份,已存在目录标红', async ({ page }, testInfo) => {
    const dismissDisclaimer = async (): Promise<void> => {
      const disclaimer = page.locator('.dsh-invest-disclaimer');
      if (!(await disclaimer.isVisible().catch(() => false))) return;
      await page.getByTestId('disclaimer-ack').check();
      await page.getByTestId('disclaimer-confirm').click();
      await expect(disclaimer).toBeHidden();
    };
    const openWizard = async (): Promise<import('@playwright/test').Locator> => {
      await page.getByTestId('trading-new-strategy').click();
      await dismissDisclaimer();
      const wizard = page.getByTestId('strategy-wizard');
      await expect(wizard).toBeVisible({ timeout: 20_000 });
      return wizard;
    };
    /** 进入策略列表(旧平铺工作区上多一步「返回策略」)。 */
    const openList = async (): Promise<void> => {
      await openTrading(page);
      const legacy = page.getByTestId('manage-back');
      if (await legacy.isVisible().catch(() => false)) await legacy.click();
      await expect(page.locator('.dsh-invest-strategy-list')).toBeVisible({ timeout: 20_000 });
    };

    await openList();

    // 先造一条带描述/标签的策略,作为下面的模板。
    const seedName = unique('Template Seed');
    const seed = await openWizard();
    await seed.getByTestId('wizard-choice-prompt').click();
    await seed.getByTestId('wizard-prompt').fill('Seed strategy for template copy.');
    await seed.getByTestId('wizard-name').fill(seedName);
    await seed.getByTestId('wizard-description').fill('Seed description');
    await seed.getByTestId('wizard-tags').fill('seed, template');
    const path = (await seed.getByTestId('wizard-path').textContent()) ?? '';
    const slug = /strategies\/([^/]+)\/strategy\.md/.exec(path)?.[1] ?? '';
    expect(slug).not.toBe('');
    await seed.getByTestId('wizard-next').click();
    await seed.getByTestId('wizard-next').click();
    await seed.getByTestId('wizard-next').click();
    await seed.getByTestId('wizard-create').click();
    await expect(seed).toBeHidden({ timeout: 30_000 });
    await expect(page.locator('.dsh-invest-strategy-row').filter({ hasText: seedName }).first()).toBeVisible({ timeout: 30_000 });

    // 再次新建:从模板下拉里选刚建的策略。
    const wizard = await openWizard();
    await wizard.getByTestId('wizard-choice-template').click();
    await wizard.getByTestId('wizard-template-trigger').click();
    await expect(wizard.getByTestId('wizard-template-panel')).toBeVisible();
    await wizard.getByTestId('wizard-template-search').fill(seedName);
    await expect(wizard.getByTestId(`wizard-template-${slug}`)).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('us8-template-dropdown.png') });
    await wizard.getByTestId(`wizard-template-${slug}`).click();

    // 身份字段、数据源与目录都跟着模板走;目录用 copy 后缀避开原策略。
    await expect(wizard.getByTestId('wizard-name')).toHaveValue(new RegExp(`^${seedName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} (copy|副本)$`, 'i'));
    await expect(wizard.getByTestId('wizard-description')).toHaveValue('Seed description');
    await expect(wizard.getByTestId('wizard-tags')).toHaveValue('seed, template');
    await expect(wizard.getByTestId('wizard-path')).toContainText(`strategies/${slug}-copy/strategy.md`);
    await page.screenshot({ path: testInfo.outputPath('us8-template-filled.png') });

    // 改回原策略名:目录已存在,红字且不能继续。
    await wizard.getByTestId('wizard-name').fill(seedName);
    await expect(wizard.getByTestId('wizard-slug-taken')).toBeVisible();
    await expect(wizard.getByTestId('wizard-next')).toBeDisabled();
    await page.screenshot({ path: testInfo.outputPath('us8-template-taken.png') });
    await setTheme(page, true);
    await page.screenshot({ path: testInfo.outputPath('us8-template-taken-dark.png') });
    await setTheme(page, false);

    await wizard.getByTestId('wizard-cancel').click();
    await wizard.getByTestId('wizard-discard').click();
    await expect(wizard).toBeHidden();
  });
});
