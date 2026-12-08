// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { UI_PRIMITIVES_CSS, UI_PRIMITIVES_STYLE_ID, ensureUiPrimitivesStyles } from '../src/styles.ts';

describe('UI primitives stylesheet', () => {
  it('never branches on viewport width', () => {
    expect(UI_PRIMITIVES_CSS).not.toMatch(/@media[^{]*\((?:max|min)-width/);
  });

  it('keeps the depth bar width transition (no entry animation)', () => {
    expect(UI_PRIMITIVES_CSS).toMatch(/\.dsh-invest-ui-book-bar\s*\{[^}]*transition:\s*width/);
    expect(UI_PRIMITIVES_CSS).not.toContain('dsh-invest-ui-book-in');
    expect(UI_PRIMITIVES_CSS).not.toContain('dsh-invest-ui-tape-in');
  });

  it('keeps feature font weight <= 500', () => {
    const weights = [...UI_PRIMITIVES_CSS.matchAll(/font-weight:\s*(\d+)/g)].map((match) => Number(match[1]));
    expect(weights.length).toBeGreaterThan(0);
    expect(Math.max(...weights)).toBeLessThanOrEqual(500);
  });

  it('keeps coarse-pointer touch targets and input floor', () => {
    const coarse = UI_PRIMITIVES_CSS.slice(UI_PRIMITIVES_CSS.indexOf('@media (pointer: coarse)'));
    expect(coarse).toContain('font-size: 16px');
    expect(coarse).toContain('min-height: 40px');
    expect(coarse).toContain('height: 40px');
  });

  it('only targets .dsh-invest-ui-* selectors', () => {
    const selectors = [...UI_PRIMITIVES_CSS.matchAll(/^\s*([^{@\n][^{\n]*)\{/gm)]
      .flatMap((match) => (match[1] ?? '').split(','))
      .map((selector) => selector.trim())
      // keyframe 的 from/to/百分比不是选择器。
      .filter((selector) => selector !== '' && selector !== 'from' && selector !== 'to' && !/^\d+(?:\.\d+)?%$/.test(selector));
    expect(selectors.length).toBeGreaterThan(20);
    for (const selector of selectors) {
      expect(selector.startsWith('.dsh-invest-ui-'), `selector: ${selector}`).toBe(true);
    }
  });

  it('injects once per CSS version and removes only its own tag', () => {
    const dispose = ensureUiPrimitivesStyles(document);
    const first = document.getElementById(UI_PRIMITIVES_STYLE_ID);
    expect(first).not.toBeNull();
    const secondDispose = ensureUiPrimitivesStyles(document);
    expect(document.querySelectorAll(`#${UI_PRIMITIVES_STYLE_ID}`)).toHaveLength(1);
    secondDispose();
    expect(document.getElementById(UI_PRIMITIVES_STYLE_ID)).toBe(first);
    dispose();
    expect(document.getElementById(UI_PRIMITIVES_STYLE_ID)).toBeNull();
  });

  it('gives a different version a different tag so an older consumer cannot hide it', () => {
    const other = document.createElement('style');
    other.id = 'dsh-invest-ui-primitives-styles-old';
    document.head.appendChild(other);
    const dispose = ensureUiPrimitivesStyles(document);
    expect(document.getElementById('dsh-invest-ui-primitives-styles-old')).toBe(other);
    expect(document.getElementById(UI_PRIMITIVES_STYLE_ID)).not.toBeNull();
    dispose();
    other.remove();
  });
});
