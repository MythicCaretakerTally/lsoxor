// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 阶段模型的**不变量**。
 *
 * 这些断言把界面与路由依赖的那些性质钉住:
 *  · id 序列是对外契约(界面、路由、将来的持久化都按它引用);
 *  · 每一段文案两种语言都得在(界面按语言取字段,缺一种就是一块空白);
 *  · 英文文案在同一个列表里**唯一** —— 界面用 `key={artifact.en}`,
 *    重复会让 React 在同一层丢失/复用错误的节点。
 * @module tests/shared/stages
 */

import { describe, expect, test } from 'vitest';
import { INVEST_IDENTITY, LIFECYCLE_STAGES } from '../../src/shared/stages.ts';
import { DEFAULT_LOCALE, SUPPORTED_LOCALES } from '../../src/shared/locale.ts';

/** 本文件反复用到的「双语字段非空」判据。 */
function expectLocalized(value: { zh: string; en: string }, what: string): void {
  for (const locale of SUPPORTED_LOCALES) {
    expect(typeof value[locale], `${what} 的 ${locale}`).toBe('string');
    expect(value[locale].trim(), `${what} 的 ${locale}`).not.toBe('');
  }
}

describe('阶段 id 序列', () => {
  test('是 discover → research → trade', () => {
    expect(LIFECYCLE_STAGES.map((one) => one.id)).toEqual([
      'discover',
      'research',
      'trade',
    ]);
  });

  test('已收回的 review 不再出现(生命周期是三段)', () => {
    expect(LIFECYCLE_STAGES.map((one) => one.id)).not.toContain('review');
  });

  test('已合并的阶段 id 不再出现', () => {
    const ids = LIFECYCLE_STAGES.map((one) => one.id);
    for (const gone of ['decide', 'entry', 'hold']) {
      expect(ids).not.toContain(gone);
    }
  });

  test('slug 与 id 一致(路由参数与文件名都按 slug 引用)', () => {
    for (const stage of LIFECYCLE_STAGES) {
      expect(stage.slug).toBe(stage.id);
    }
  });

  test('id 唯一', () => {
    const ids = LIFECYCLE_STAGES.map((one) => one.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('双语文案完整性', () => {
  test('每个阶段的标题与核心问题都有两种语言', () => {
    for (const stage of LIFECYCLE_STAGES) {
      expectLocalized(stage.title, `${stage.id}.title`);
      expectLocalized(stage.question, `${stage.id}.question`);
    }
  });

  test('每个阶段的产出物与常见错误都有两种语言', () => {
    for (const stage of LIFECYCLE_STAGES) {
      expect(stage.artifacts.length).toBeGreaterThan(0);
      expect(stage.pitfalls.length).toBeGreaterThan(0);
      stage.artifacts.forEach((one, index) => expectLocalized(one, `${stage.id}.artifacts[${index}]`));
      stage.pitfalls.forEach((one, index) => expectLocalized(one, `${stage.id}.pitfalls[${index}]`));
    }
  });

  test('英文文案在同一个列表里唯一(界面用它做 React key)', () => {
    for (const stage of LIFECYCLE_STAGES) {
      for (const [field, list] of [['artifacts', stage.artifacts], ['pitfalls', stage.pitfalls]] as const) {
        const keys = list.map((one) => one.en);
        expect(new Set(keys).size, `${stage.id}.${field}`).toBe(keys.length);
      }
    }
  });

  test('默认语言在双语字段上都取得到值(界面用 resolveText 取它)', () => {
    for (const stage of LIFECYCLE_STAGES) {
      expect(stage.title[DEFAULT_LOCALE]).not.toBe('');
      expect(stage.question[DEFAULT_LOCALE]).not.toBe('');
    }
  });
});

describe('trade 是合并来的那一段', () => {
  const trade = LIFECYCLE_STAGES.find((one) => one.id === 'trade');

  test('保留了原来三段的产出物', () => {
    const zh = (trade?.artifacts ?? []).map((one) => one.zh);
    for (const artifact of ['买入理由与失效条件', '目标仓位', '分批计划', '跟踪清单']) {
      expect(zh).toContain(artifact);
    }
  });

  test('保留了原来三段的常见错误', () => {
    const zh = (trade?.pitfalls ?? []).map((one) => one.zh);
    for (const pitfall of ['仓位由情绪而不是风险决定', '一次性满仓', '计划外的追高']) {
      expect(zh).toContain(pitfall);
    }
  });

  test('比其余三段都厚(合并没把内容丢掉)', () => {
    const others = LIFECYCLE_STAGES.filter((one) => one.id !== 'trade');
    for (const other of others) {
      expect((trade?.artifacts.length ?? 0)).toBeGreaterThan(other.artifacts.length);
      expect((trade?.pitfalls.length ?? 0)).toBeGreaterThan(other.pitfalls.length);
    }
  });
});

describe('INVEST_IDENTITY', () => {
  test('身份与包名一致', () => {
    expect(INVEST_IDENTITY.name).toBe('dsh-invest');
    expect(INVEST_IDENTITY.version).toMatch(/^\d+\.\d+\.\d+/);
  });

  test('tagline 是双语的', () => {
    expectLocalized(INVEST_IDENTITY.tagline, 'tagline');
  });
});
