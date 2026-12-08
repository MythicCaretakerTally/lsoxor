// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { afterEach, describe, expect, it } from 'vitest';
import { quoteSparkUri, sparkDataUri, sparkXsOf, sparkXsOfQuote } from '../../src/client/spark.ts';
import { applyColorScheme, clearColorScheme } from '../../src/client/color-scheme.ts';

afterEach(() => {
  clearColorScheme();
});

describe('sparkDataUri', () => {
  it('点数不足时画不出来', () => {
    expect(sparkDataUri([1], true)).toBeUndefined();
    expect(sparkDataUri(undefined, true)).toBeUndefined();
    expect(sparkDataUri([1, Number.NaN], true)).toBeUndefined();
  });

  it('零点参考线画在参考值上,并把参考值算进纵轴', () => {
    const svgOf = (uri: string | undefined): string => decodeURIComponent(uri!.replace(/^url\("data:image\/svg\+xml;charset=utf-8,/, '').replace(/\"\)$/, ''));
    const withReference = svgOf(sparkDataUri([1, 2, 3], true, { width: 120, height: 26, area: false, reference: 2 }));
    expect(withReference).toContain('<line x1="0" y1="13.00" x2="120" y2="13.00" stroke="#8f959e" stroke-width="1" stroke-dasharray="3 3"/>');
    const outside = svgOf(sparkDataUri([1, 2, 3], true, { width: 120, height: 26, area: false, reference: 4 }));
    expect(outside).toContain('<line x1="0" y1="0.00" x2="120" y2="0.00"');
    expect(svgOf(sparkDataUri([1, 2, 3], true, { width: 120, height: 26, area: false }))).not.toContain('<line ');
  });

  it('均价线只在长度对齐时画,面积层可以关掉', () => {
    const withAverage = sparkDataUri([1, 2, 3], true, { average: [1.5, 1.8, 2.2], area: false });
    expect(withAverage).toContain('stroke-dasharray');
    expect(withAverage).not.toContain('polygon');
    expect(sparkDataUri([1, 2, 3], true, { average: [1, 2] })).not.toContain('stroke-dasharray');
  });

  it('分时横坐标按点的真实时间算:午休与缺分钟不摊平', () => {
    const day = (h: number, m = 0): number => Date.parse(`2026-12-09T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00+08:00`);
    const windows = [[day(9, 30), day(11, 30)], [day(13), day(15)]] as const;
    expect(sparkXsOf([
      day(9, 30), day(10), day(11, 30), day(13), day(14, 57), day(15),
    ], windows)).toEqual([0, 0.125, 0.5, 0.5, 237 / 240, 1]);
    // 缺数据时按点数铺满。
    expect(sparkXsOf(undefined, windows)).toBeUndefined();
    expect(sparkXsOf([1, 2], undefined)).toBeUndefined();
  });

  it('旧宿主只发分钟轴时按 start+点数定位', () => {
    expect(sparkXsOfQuote({ spark: [1, 2, 3], sparkAxis: { start: 30, minutes: 240 } }))
      .toEqual([30 / 239, 31 / 239, 32 / 239]);
    expect(sparkXsOfQuote({ spark: [1, 2, 3] })).toBeUndefined();
  });

  it('横轴按 xs 摆点:盘中只占左边,收盘后才到右边缘', () => {
    /** 解出 data URI 里的 SVG 原文(SVG 被 encodeURIComponent 转过)。 */
    const svgOf = (uri: string | undefined): string => {
      expect(uri).toBeDefined();
      return decodeURIComponent(uri!.replace(/^url\("data:image\/svg\+xml;charset=utf-8,/, '').replace(/"\)$/, ''));
    };
    const intraday = svgOf(sparkDataUri([1, 2, 3], true, {
      width: 120,
      height: 26,
      area: false,
      xs: [0, 0.25, 0.5],
    }));
    expect(intraday).toContain('points="0.00,26.00 30.00,13.00 60.00,0.00"');
    // 没有 xs(24/7)时仍是按点数铺满。
    const continuous = svgOf(sparkDataUri([1, 2, 3], true, { width: 120, height: 26, area: false }));
    expect(continuous).toContain('points="0.00,26.00 60.00,13.00 120.00,0.00"');
  });
});

describe('quoteSparkUri', () => {
  it('没有昨收时退回分时首尾价,配色跟随全局方向', () => {
    applyColorScheme('cn');
    // 10 → 9 是下跌:cn 下用绿。
    expect(quoteSparkUri({ spark: [10, 9] })).toContain('%230ecb81');
    applyColorScheme('intl');
    // 同一个序列在 intl 下用红。
    expect(quoteSparkUri({ spark: [10, 9] })).toContain('%23f6465d');
  });

  it('有昨收时最后一点对昨收定色,首尾回落仍可算涨', () => {
    applyColorScheme('cn');
    // 12 → 11.5 按首尾是回落，昨收 11 下仍是上涨(红)。
    expect(quoteSparkUri({ spark: [12, 11, 11.5], prevClose: 11 })).toContain('%23f6465d');
    // 昨收 12 时同一段是下跌(绿)。
    expect(quoteSparkUri({ spark: [12, 11, 11.5], prevClose: 12 })).toContain('%230ecb81');
  });

  it('固定时间窗口中按 sparkTimes 放置，窗口之前的部分留空', () => {
    const svgOf = (uri: string | undefined): string => decodeURIComponent(uri!.replace(/^url\("data:image\/svg\+xml;charset=utf-8,/, '').replace(/\"\)$/, ''));
    const from = 1_000;
    const day = 86_400_000;
    const uri = quoteSparkUri({
      spark: [1, 2, 3],
      sparkTimes: [from + day / 2, from + day * 0.75, from + day],
      prevClose: 1,
    }, { window: { from, to: from + day } });
    const svg = svgOf(uri);
    expect(svg).toContain('points="48.00,');
    expect(svg).toContain(' 72.00,');
    expect(svg).toContain(' 96.00,');
    expect(svg).not.toContain('points="0.00,');
  });

  it('均价线跟着报价画,面积层不画', () => {
    const uri = quoteSparkUri({ spark: [10, 9, 11], sparkAverage: [10, 9.6, 10.2] });
    expect(uri).toContain('stroke-dasharray');
    expect(uri).not.toContain('polygon');
  });

  it('开启 zeroLine 时按昨收画参考线,缺昨收退回起点', () => {
    const svgOf = (uri: string | undefined): string => decodeURIComponent(uri!.replace(/^url\("data:image\/svg\+xml;charset=utf-8,/, '').replace(/\"\)$/, ''));
    const withPrevClose = svgOf(quoteSparkUri({ spark: [1, 2, 3], prevClose: 2 }, { zeroLine: true }));
    expect(withPrevClose).toContain('<line x1="0" y1="13.00" x2="96" y2="13.00"');
    const withoutPrevClose = svgOf(quoteSparkUri({ spark: [1, 2, 3] }, { zeroLine: true }));
    expect(withoutPrevClose).toContain('<line x1="0" y1="26.00" x2="96" y2="26.00"');
    expect(svgOf(quoteSparkUri({ spark: [1, 2, 3], prevClose: 2 }))).not.toContain('<line ');
  });

  it('没有分时就没有走势', () => {
    expect(quoteSparkUri(undefined)).toBeUndefined();
    expect(quoteSparkUri({ spark: [10] })).toBeUndefined();
  });
});
