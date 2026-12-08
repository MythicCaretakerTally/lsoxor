// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 详情：说明、公式、参数、场景、Pine 高亮与相关指标。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { flush, mount } from './helpers/kit.ts';
import { translatorFor } from '../../src/client/i18n.ts';
import { IndicatorDetails } from '../../src/client/picker/details.tsx';
import { guideOf, pineInputs, relatedOf } from '../../src/client/picker/guides.ts';
import { highlightPine } from '../../src/client/picker/code.tsx';
import type { LibraryEntry, NativeEntry } from '../../src/client/picker/types.ts';

const t = translatorFor('zh');

const native = (type: string): NativeEntry => ({
  kind: 'native', source: 'native', id: `native:${type}`, type, title: type,
  family: 'momentum', overlay: false, supported: true, multiInstance: true, presentCount: 0,
});

const script = (): LibraryEntry => ({
  kind: 'script', source: 'official', id: 'u1', sourceId: 's1',
  sourceSlug: 'dsh-invest-official-indicators', sourceName: '官方指标库',
  externalKey: 'trends-fir/hma', title: 'Hull Moving Average', nameZh: '赫尔均线',
  family: 'trend', overlay: true, description: 'HMA 说明', descriptionZh: 'HMA 说明',
  descriptionEn: 'HMA description', version: '1.0.0', sourceHash: 'a'.repeat(64),
  updatedAt: '2026-12-12T00:00:00Z', favorite: false, presentCount: 0, scope: 'global',
  plots: [{ id: 'hma', title: { zh: 'HMA', en: 'HMA' } }],
});

afterEach(() => { document.body.innerHTML = ''; vi.unstubAllGlobals(); });

describe('指标详情内容', () => {
  it('原生 rsi 有公式、参数、读法与场景', () => {
    const guide = guideOf(native('rsi'), 'zh');
    expect(guide.summary).toContain('0–100');
    expect(guide.formula).toContain('RSI');
    expect(guide.params.map((param) => param.name)).toContain('长度');
    expect(guide.usage.length).toBeGreaterThan(1);
    expect(guide.scenarios.length).toBeGreaterThan(0);
    expect(guide.cautions.length).toBeGreaterThan(0);
  });

  it('Pine input 解析出名称、默认值和标题', () => {
    const inputs = pineInputs('length = input.int(20, "Length", minval=1)\nsrc = input.source(close, "Source")');
    expect(inputs).toEqual([
      { name: 'Length', value: '20' },
      { name: 'Source', value: 'close' },
    ]);
  });

  it('Pine 高亮分出注释、字符串与关键字', () => {
    const nodes = highlightPine('// hello\nindicator("EMA", overlay=true)\nplot(close)');
    const classes = nodes.flatMap((node) => typeof node === 'object' && node !== null && 'props' in node
      ? [(node.props as { className?: string }).className] : []);
    expect(classes).toContain('tok-comment');
    expect(classes).toContain('tok-string');
    expect(classes).toContain('tok-keyword');
  });

  it('相关指标取同族且不含自己', () => {
    const rows = [native('rsi'), native('stochastic'), native('macd')];
    expect(relatedOf(rows[0]!, rows).map((one) => one.id)).toEqual(['native:stochastic', 'native:macd']);
  });

  it('来源元信息两行，不展示 hash', async () => {
    const view = mount(createElement(IndicatorDetails, {
      entry: script(), t, locale: 'zh', relatedEntries: [script(), native('rsi')],
      onOpenSource: () => {}, favorite: false, onFavorite: () => {}, onSelectRelated: () => {},
    }));
    await flush(() => {});
    const text = document.body.textContent ?? '';
    expect(text).toContain('赫尔均线');
    expect(text).toContain('官方指标库');
    expect(text).toContain('trends-fir/hma');
    expect(text).toContain('v1.0.0');
    expect(text).toContain('全局');
    expect(text).not.toContain('a'.repeat(12));
    expect(document.querySelectorAll('.dsh-invest-indicator-meta-row')).toHaveLength(2);
    expect(document.querySelector('.dsh-invest-indicator-badge.is-official')).not.toBeNull();
    view.unmount();
  });

  it('源码折叠按钮能展开并请求源码', async () => {
    let requests = 0;
    const view = mount(createElement(IndicatorDetails, {
      entry: script(), t, locale: 'zh', relatedEntries: [],
      sourceText: 'plot(close)', onOpenSource: () => { requests += 1; },
      favorite: false, onFavorite: () => {}, onSelectRelated: () => {},
    }));
    await flush(() => {});
    const toggle = document.querySelector<HTMLButtonElement>('.dsh-invest-indicator-code-toggle');
    expect(toggle?.getAttribute('aria-expanded')).toBe('false');
    await flush(() => { toggle?.click(); });
    expect(requests).toBe(1);
    expect(toggle?.getAttribute('aria-expanded')).toBe('true');
    expect(document.querySelector('.dsh-invest-indicator-pine')).not.toBeNull();
    view.unmount();
  });

  it('“还有 n 项”可以展开和收起', async () => {
    const source = Array.from({ length: 9 }, (_, index) => `p${index} = input.int(${index + 1}, "P${index}")`).join('\n');
    const view = mount(createElement(IndicatorDetails, {
      entry: script(), t, locale: 'zh', relatedEntries: [], sourceText: source,
      onOpenSource: () => {}, favorite: false, onFavorite: () => {}, onSelectRelated: () => {},
    }));
    await flush(() => {});
    expect(document.querySelectorAll('.dsh-invest-indicator-param')).toHaveLength(6);
    const more = document.querySelector<HTMLButtonElement>('.dsh-invest-indicator-more button');
    expect(more?.textContent).toContain('还有 3 项');
    await flush(() => { more?.click(); });
    expect(document.querySelectorAll('.dsh-invest-indicator-param')).toHaveLength(9);
    expect(more?.getAttribute('aria-expanded')).toBe('true');
    expect(more?.textContent).toContain('收起');
    await flush(() => { more?.click(); });
    expect(document.querySelectorAll('.dsh-invest-indicator-param')).toHaveLength(6);
    view.unmount();
  });

  it('参数值可以快速复制', async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    const view = mount(createElement(IndicatorDetails, {
      entry: native('rsi'), t, locale: 'zh', relatedEntries: [],
      onOpenSource: () => {}, favorite: false, onFavorite: () => {}, onSelectRelated: () => {},
    }));
    await flush(() => {});
    const button = document.querySelector<HTMLButtonElement>('.dsh-invest-indicator-param-copy');
    await flush(() => { button?.click(); });
    expect(writeText).toHaveBeenCalledWith('14');
    expect(button?.getAttribute('aria-label')).toBe('已复制');
    expect(button?.classList.contains('is-copied')).toBe(true);
    view.unmount();
  });
});
