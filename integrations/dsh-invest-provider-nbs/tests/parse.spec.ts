// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { NbsError, decodeText, findPmiHref, parsePmiArticle, textOf } from '../src/host/parse.ts';
import { gbkBytes } from './gbk.ts';

/** 文章地址（载荷里的 sourceUrl）。 */
const ARTICLE_URL = 'https://www.stats.gov.cn/sj/zxfb/202611/t20261130_1965955.html';

/**
 * 三个主指标的段落。
 *
 * 正文按真实版式切成多个 span：把标签换成空格就会得到「（ PMI ）为 49.4%」。
 */
const MAIN = {
  manufacturing: '<p><span>11月份，制造业采购经理指数（</span><span>PMI</span><span>）为</span><span>49.4%</span>，比上月上升0.1个百分点。</p>',
  nonManufacturing: '<p><span>非制造业商务活动指数为</span><span>49.7%</span>，与上月持平。</p>',
  composite: '<p><span>综合PMI产出指数为</span><span>50.0%</span>，比上月上升0.3个百分点。</p>',
};

/** 一篇文章。script 里故意放一句假指标：它必须被剥掉。 */
function page(...paragraphs: readonly string[]): string {
  return [
    '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8" />',
    '<title>\n\t2026年11月中国采购经理指数运行情况 - 国家统计局\n</title>',
    '<style>.a{color:red}</style>',
    '<script>var fake = "制造业采购经理指数（PMI）为1%";</script>',
    '</head><body><div class="content">',
    ...paragraphs,
    '</div></body></html>',
  ].join('');
}

/** 主指标齐全的那几段。 */
const CORE = [MAIN.manufacturing, MAIN.nonManufacturing, MAIN.composite];

/** 取错误码（断言抛的是哪一种）。 */
function codeOf(run: () => unknown): string | undefined {
  try {
    run();
    return undefined;
  } catch (error) {
    return error instanceof NbsError ? error.code : 'not-nbs-error';
  }
}

describe('decodeText', () => {
  it('UTF-8 与 GBK 都能解', () => {
    expect(decodeText(new TextEncoder().encode('采购经理指数'))).toBe('采购经理指数');
    expect(decodeText(gbkBytes('采购经理指数'))).toBe('采购经理指数');
  });

  it('去掉 BOM', () => {
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('PMI')]);
    expect(decodeText(bytes)).toBe('PMI');
  });
});

describe('textOf', () => {
  it('删掉全部空白，而不是压成一个空格', () => {
    expect(textOf('<span>（ </span><span>PMI</span><span> ）为 49.4%</span>')).toBe('（PMI）为49.4%');
  });

  it('script / style 不参与解析', () => {
    expect(textOf('<style>.a{}</style><script>var a = 1;</script><p>正文</p>')).toBe('正文');
  });
});

describe('findPmiHref', () => {
  const list = [
    '<ul>',
    '<li><a href="./202612/t20261203_1966001.html" title="2026年11月下旬流通领域重要生产资料市场价格变动情况">生产资料</a></li>',
    '<li><a class="fl pc_1600" href="./202611/t20261130_1965955.html" target="_blank" title="2026年11月中国采购经理指数运行情况">2026年11月中国采购经理指数运行情况</a></li>',
    '<li><a class="fl pchide" href="./202611/t20261130_1965955.html" title="2026年11月中国采购经理指数运行情况">2026年11月...</a></li>',
    '</ul>',
  ].join('');

  it('取第一个标题含「采购经理指数」的链接', () => {
    expect(findPmiHref(list)).toBe('./202611/t20261130_1965955.html');
  });

  it('没有这一条时是 undefined', () => {
    expect(findPmiHref('<a href="./x.html">2026年10月份居民消费价格</a>')).toBeUndefined();
  });
});

describe('parsePmiArticle', () => {
  it('版式①：大、中、小型企业一句说完', () => {
    const payload = parsePmiArticle(page(...CORE, '<p>从企业规模看，大、中、小型企业PMI分别为50.1%、49.9%和49.3%，均高于临界点。</p>'), ARTICLE_URL);
    expect(payload).toEqual({
      period: '2026-11',
      manufacturing: 49.4,
      nonManufacturing: 49.7,
      composite: 50,
      large: 50.1,
      medium: 49.9,
      small: 49.3,
      sourceUrl: ARTICLE_URL,
    });
  });

  it('版式②：大型单说，中、小型合说', () => {
    const payload = parsePmiArticle(page(
      ...CORE,
      '<p>从企业规模看，大型企业PMI为49.6%，比上月下降0.6个百分点；中、小型企业PMI分别为49.8%和47.8%。</p>',
    ), ARTICLE_URL);
    expect(payload).toMatchObject({ large: 49.6, medium: 49.8, small: 47.8 });
  });

  it('版式③：三者各自成句', () => {
    const payload = parsePmiArticle(page(
      ...CORE,
      '<p>大型企业PMI为50.1%，比上月下降0.1个百分点；中型企业PMI为49.9%，比上月上升0.2个百分点；小型企业PMI为49.3%。</p>',
    ), ARTICLE_URL);
    expect(payload).toMatchObject({ large: 50.1, medium: 49.9, small: 49.3 });
  });

  it('分档读不到就留 null，不影响主指标', () => {
    const payload = parsePmiArticle(page(...CORE, '<p>其它指标见附表。</p>'), ARTICLE_URL);
    expect(payload).toMatchObject({ manufacturing: 49.4, large: null, medium: null, small: null });
  });

  it('核心值缺一个就是 upstream-error，不是「本月没数据」', () => {
    const html = page(MAIN.manufacturing, MAIN.nonManufacturing);
    expect(codeOf(() => parsePmiArticle(html, ARTICLE_URL))).toBe('upstream-error');
    expect(() => parsePmiArticle(html, ARTICLE_URL)).toThrow(/读不到制造业/);
  });

  it('标题里读不到月份也是 upstream-error', () => {
    const html = page(...CORE).replace('2026年11月中国采购经理指数运行情况', '中国采购经理指数运行情况');
    expect(codeOf(() => parsePmiArticle(html, ARTICLE_URL))).toBe('upstream-error');
  });

  it('空正文', () => {
    expect(() => parsePmiArticle('   ', ARTICLE_URL)).toThrow(/正文为空/);
  });
});
