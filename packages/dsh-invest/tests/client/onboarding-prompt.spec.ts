// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { DICT_EN, DICT_ZH, interpolate, type Translate } from '../../src/client/i18n.ts';
import { buildOnboardingPrompt, buildOnboardingTemplatePrompt } from '../../src/client/onboarding-prompt.ts';

/** 用离线字典造一个翻译函数（与没有 locale 服务时的路径一致）。 */
function translator(dict: Record<string, string>): Translate {
  return (key, params) => interpolate(dict[key] ?? key, params);
}

const zh = translator(DICT_ZH);
const en = translator(DICT_EN);

describe('引导 prompt', () => {
  it('首跑 zh：含技能名与市场显示名，不含 id/路径，最多三行', () => {
    const text = buildOnboardingPrompt({ mode: 'first', t: zh, markets: ['cn', 'crypto'], goal: 'watch' });
    expect(text).toContain('dsh-invest-onboarding');
    expect(text).toContain('A股');
    expect(text).toContain('加密');
    expect(text).not.toContain('crypto');
    expect(text).not.toContain('/Users/');
    expect(text.split('\n').length).toBeLessThanOrEqual(3);
  });

  it('首跑 en：用英文模板', () => {
    const text = buildOnboardingPrompt({ mode: 'first', t: en, markets: ['crypto'], goal: 'research' });
    expect(text).toContain('Load the `dsh-invest-onboarding` skill first');
    expect(text).toContain('Crypto');
  });

  it('重开带画像摘要，但不带 notes 自由文本', () => {
    const text = buildOnboardingPrompt({
      mode: 'rerun',
      t: zh,
      markets: ['cn'],
      goal: 'research',
      profile: {
        version: 1,
        updatedAt: '2026-11-18T00:00:00.000Z',
        markets: ['cn'],
        experience: 'some',
        notes: '账户密码是 123',
      },
    });
    expect(text).toContain('经验');
    expect(text).toContain('profile.get');
    expect(text).not.toContain('账户密码');
  });

  it('降级：不带技能名，带 list_actions 与 watchlist.add', () => {
    const text = buildOnboardingPrompt({ mode: 'fallback', t: zh, markets: ['cn'], goal: 'watch' });
    expect(text).not.toContain('dsh-invest-onboarding');
    expect(text).toContain('list_actions');
    expect(text).toContain('watchlist.add');
  });

  it('没选市场时写「未选择」，不留空占位符', () => {
    const text = buildOnboardingPrompt({ mode: 'fallback', t: zh, markets: [], goal: 'watch' });
    expect(text).toContain('未选择');
    expect(text).not.toContain('{markets}');
  });
});

describe('模板卡 prompt', () => {
  it('三张卡各自带产出物，且不夹内部 id', () => {
    const watch = buildOnboardingTemplatePrompt({ t: zh, template: 'watch' });
    expect(watch).toContain('600519');
    expect(watch).toContain('3%');

    const paper = buildOnboardingTemplatePrompt({ t: zh, template: 'paper' });
    expect(paper).toContain('paper');
    expect(paper).toContain('BTC/USDT');

    const chart = buildOnboardingTemplatePrompt({ t: zh, template: 'chart' });
    expect(chart).toContain('BB + MACD + 我画的线');

    for (const text of [watch, paper, chart]) {
      expect(text).not.toContain('onboarding.template');
      expect(text).not.toContain('/Users/');
    }
  });

  it('英文模板也不夹 key', () => {
    const text = buildOnboardingTemplatePrompt({ t: en, template: 'chart' });
    expect(text).toContain('BB + MACD + a line I drew');
    expect(text).not.toContain('onboarding.template');
  });
});
