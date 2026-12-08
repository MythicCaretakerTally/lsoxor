/**
 * 用户故事 US-17e：行情页的场景账本在真实 DSH 里可读、可排除、下次换人。
 *
 * 这一条不依赖页面上的某个数字：打开行情页后，用页面自己的会话调
 * `/dsh-invest/scenes`，断言应用场景、详情与 bars 平面都在；再把 A 股指数的
 * 先验主源（腾讯）排除，下一次读数里它被标记为 excluded 且 next 不再是它。
 *
 * 这是 §10.3 的 API 半段；断源 → degraded → breaker 的画面仍由单测/集成覆盖。
 */

import { expect, test } from '@playwright/test';
import { openMarket, openMarketTab } from '../../support/market.ts';

interface SceneCandidate {
  readonly source: string;
  readonly excluded: boolean;
}

interface SceneReport {
  readonly id: string;
  readonly next: string | null;
  readonly candidates: readonly SceneCandidate[];
}

interface ScenesBody {
  readonly ok: boolean;
  readonly data: { readonly scenes: readonly SceneReport[]; readonly mode: string };
}

/** 从页面 origin 读一次（带宿主的登录/Cookie）。 */
async function readScenes(page: import('@playwright/test').Page): Promise<ScenesBody> {
  return page.evaluate(async () => (await fetch('/dsh-invest/scenes')).json() as Promise<ScenesBody>);
}

/** 从页面 origin 写一次排除项。 */
async function exclude(
  page: import('@playwright/test').Page,
  source: string,
  excluded: boolean,
): Promise<boolean> {
  return page.evaluate(async ({ source: value, excluded: flag }) => {
    const response = await fetch('/dsh-invest/scenes/market%3Aa-share-indices/exclude', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ source: value, excluded: flag }),
    });
    return response.ok;
  }, { source, excluded });
}

test.describe('US-17e 场景选择诊断', () => {
  test('场景账本可读；排除 A 股指数主源后 next 换人', async ({ page }) => {
    test.setTimeout(180_000);
    await openMarket(page);

    const before = await readScenes(page);
    expect(before.ok).toBe(true);
    expect(before.data.mode).toBe('auto');
    const ids = before.data.scenes.map((scene) => scene.id);
    expect(ids).toEqual(expect.arrayContaining([
      'market:global',
      'market:a-share-indices',
      // 详情场景按 section × 平面拆开：A 股资讯与加密资讯不是一个候选组。
      'detail:news:stock:cn',
      'detail:news:crypto:spot',
      // 原先直连的卡片迁入场景后，每个槽位至少两家候选。
      'market:headlines',
      'market:flash',
      'market:hotspots',
      'market:hot-sectors',
      'market:turnover',
      'market:capital-flow',
    ]));
    expect(ids.some((id) => id.startsWith('bars:history'))).toBe(true);

    for (const id of [
      'market:headlines', 'market:flash', 'market:hotspots',
      'market:hot-sectors', 'market:turnover', 'market:capital-flow',
    ]) {
      const scene = before.data.scenes.find((one) => one.id === id);
      expect(scene, id).toBeDefined();
      expect(scene!.candidates.length, id).toBeGreaterThanOrEqual(2);
    }

    const aShare = before.data.scenes.find((scene) => scene.id === 'market:a-share-indices');
    expect(aShare).toBeDefined();
    if ((aShare?.candidates.length ?? 0) < 2) {
      test.skip(true, '这个部署只装了 A 股指数的一个候选，无法验证换源');
    }
    const primary = aShare!.candidates[0]!.source;

    try {
      expect(await exclude(page, primary, true)).toBe(true);
      const after = await readScenes(page);
      const scene = after.data.scenes.find((one) => one.id === 'market:a-share-indices')!;
      expect(scene.candidates.find((one) => one.source === primary)?.excluded).toBe(true);
      expect(scene.next).not.toBe(primary);
    } finally {
      // 即使断言失败也还原，避免污染同一份 profile 的后续故事。
      await exclude(page, primary, false).catch(() => false);
    }
  });
});


test.describe('US-17f 未配置的估值卡', () => {
  test('估值双源都没配 Token 时卡片不出现', async ({ page }) => {
    const configured = [process.env.LIXINGER_TOKEN, process.env.TUSHARE_TOKEN]
      .some((value) => value !== undefined && value !== '');
    test.skip(configured, '环境里配了估值 Token，估值卡应该出现');
    test.setTimeout(180_000);
    await openMarket(page);
    const aShare = await openMarketTab(page, 'a-share');
    // 大盘段先出指数，证明页面本身已经就绪。
    await expect(aShare.locator('section[data-section="indices"]')).toBeVisible({ timeout: 20_000 });
    await expect(aShare.locator('.dsh-invest-market-loading')).toHaveCount(0, { timeout: 90_000 });
    // 估值场景的候选（理杏仁）没有 Token / 没装 provider：整段默认隐藏，不画错误卡。
    await expect(aShare.locator('section[data-section="valuation"]')).toHaveCount(0);
  });
});
