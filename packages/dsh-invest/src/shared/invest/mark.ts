// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 标的图标的类别标记。
 *
 * 只读结构化字段（资产类别 + 区域 + venue），**不看 ticker**。目录边界把区域算一次
 * 写进 `ChartInstrument.region`，图表/状态栏只消费它；没有区域的老文档才退回
 * 从 venue 文本认（venue 是结构字段，不是标的串）。
 *
 * @module dsh-invest/shared/invest/mark
 */

/** 图标的类别标记。`key` 决定底色，`label` 是圆里的字。 */
export interface InstrumentMark {
  readonly key: string;
  readonly label: string;
}

/** 标记的底色；与 `styles.ts` 的 `.dsh-invest-asset-mark.mark-*` 同一组值。 */
export const MARK_TONES: Readonly<Record<string, string>> = {
  'a-share': '#b23a48',
  hk: '#7f3fbf',
  us: '#2c5f9e',
  'hk-us': '#6a4f9e',
  jp: '#9b3b3b',
  kr: '#2f6f6a',
  tw: '#466b8a',
  in: '#a5642a',
  sg: '#2f6f6a',
  etf: '#0f8f7a',
  crypto: '#d9822b',
  future: '#8a5a2b',
  fx: '#2f8f4e',
  index: '#5b6b7a',
  bond: '#6b5b95',
  prediction: '#6a4c93',
  commodity: '#8a6a3b',
  equity: '#3b4a5a',
  other: '#4a4f57',
};

/** 从 venue / 市场字段认区域；不碰 ticker。 */
function regionOfVenue(venue: string, market: string): string | undefined {
  const text = `${venue} ${market}`.toLowerCase();
  if (/(港美股|hk\s*\/\s*us|longbridge)/u.test(text)) return 'hkUs';
  if (/(港股|hong\s*kong|\bhk\b|futu\.hk|\.hk\b)/u.test(text)) return 'hk';
  if (/(美股|us\s+equities|united\s+states|\bus\b|nasdaq|nyse|futu\.us|\.us\b|fmp|polygon|alpaca|finnhub|tiingo|twelvedata|yahoo)/u.test(text)) return 'us';
  if (/(a\s*股|a-shares|china\s+a|沪市|深市|北交所|\bcn\b|\bsse\b|\bszse\b|\bbse\b|tencent|eastmoney|cninfo|tushare|sina|ths|tdx|xueqiu|futu\.sh|futu\.sz)/u.test(text)) return 'cn';
  if (/(日股|japan|\bjp\b|jpx|tse)/u.test(text)) return 'jp';
  if (/(印股|india|\bin\b|nse)/u.test(text)) return 'in';
  if (/(韩股|korea|\bkr\b|krx)/u.test(text)) return 'kr';
  if (/(台股|taiwan|\btw\b|twse)/u.test(text)) return 'tw';
  if (/(新加坡|singapore|\bsg\b)/u.test(text)) return 'sg';
  return undefined;
}

/**
 * 结构化字段 → 图标标记。
 * @param input - 资产类别 / 区域 / venue / 市场。
 * @returns 标记；判不出时 `other`。
 */
export function markOfInstrument(input: {
  readonly venue?: string;
  readonly market?: string;
  readonly type?: string;
  readonly assetClass?: string;
  readonly region?: string;
}): InstrumentMark {
  const asset = (input.assetClass ?? input.type ?? '').toLowerCase();
  const market = (input.market ?? '').toLowerCase();
  if (asset === 'etf' || asset === 'fund' || market === 'etf' || market === 'fund') return { key: 'etf', label: 'ETF' };
  if (asset === 'crypto') return { key: 'crypto', label: 'C' };
  if (asset === 'future' || asset === 'futures' || asset === 'option') return { key: 'future', label: 'F' };
  if (asset === 'fx' || asset === 'forex') return { key: 'fx', label: 'FX' };
  if (asset === 'prediction') return { key: 'prediction', label: 'P' };
  if (asset === 'index') return { key: 'index', label: 'I' };
  if (asset === 'bond' || asset === 'convertible') return { key: 'bond', label: 'B' };
  const given = input.region?.trim() ?? '';
  const region = given !== '' && given !== 'equity' && given !== 'other'
    ? given
    : regionOfVenue(input.venue ?? '', input.market ?? '');
  if (region === 'cn') return { key: 'a-share', label: 'A' };
  if (region === 'hk') return { key: 'hk', label: 'HK' };
  if (region === 'us') return { key: 'us', label: 'US' };
  if (region === 'hkUs') return { key: 'hk-us', label: 'HK/US' };
  if (region === 'jp') return { key: 'jp', label: 'JP' };
  if (region === 'kr') return { key: 'kr', label: 'KR' };
  if (region === 'tw') return { key: 'tw', label: 'TW' };
  if (region === 'in') return { key: 'in', label: 'IN' };
  if (region === 'sg') return { key: 'sg', label: 'SG' };
  if (region === 'etf' || region === 'fund') return { key: 'etf', label: 'ETF' };
  if (region === 'crypto') return { key: 'crypto', label: 'C' };
  if (region === 'futures') return { key: 'future', label: 'F' };
  if (region === 'fx') return { key: 'fx', label: 'FX' };
  if (region === 'prediction') return { key: 'prediction', label: 'P' };
  if (region === 'index') return { key: 'index', label: 'I' };
  if (region === 'bond') return { key: 'bond', label: 'B' };
  if (asset === 'equity' || asset === 'stock') return { key: 'equity', label: 'STK' };
  return { key: 'other', label: '?' };
}
