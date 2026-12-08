/**
 * A 股现金市场的通用规则：代码段、ETF 交收与申报数量。
 *
 * 交易所协议不在这里；这里只放「沪深京共有的市场规则」，供 provider 在自己
 * 的标的归一化之后调用。
 *
 * @module dsh-invest-executor-paper/ashare
 */

/** 取 6 位 A 股代码；容忍 `sh600519` / `600519.SH` / `600519`。 */
export function ashareCodeOf(raw: string): string | undefined {
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 6) return undefined;
  const code = digits.slice(-6);
  return /^\d{6}$/.test(code) ? code : undefined;
}

/** 科创板：688/689 开头。 */
export function isStarMarket(raw: string): boolean {
  const code = ashareCodeOf(raw);
  return code !== undefined && /^68[89]\d{3}$/.test(code);
}

/** 创业板：300/301 开头。 */
export function isChiNext(raw: string): boolean {
  const code = ashareCodeOf(raw);
  return code !== undefined && /^(?:300|301)\d{3}$/.test(code);
}

/**
 * 沪深京申报数量：科创板 200 股起、1 股递增；北交所 100 股起、1 股递增。
 *
 * 主板/创业板仍是 100 股整手，返回 undefined 让执行器用默认值。
 */
export function ashareQuantityRuleOf(raw: string): { readonly minQty: number; readonly stepSize: number } | undefined {
  const code = ashareCodeOf(raw);
  if (code === undefined) return undefined;
  if (/^68[89]\d{3}$/.test(code)) return { minQty: 200, stepSize: 1 };
  if (/^(?:4|83|87|92)/.test(code)) return { minQty: 100, stepSize: 1 };
  return undefined;
}

/**
 * 场内基金的 T+0 判定。
 *
 * 股票 ETF 是 T+1；跨境、债券、黄金/商品、货币 ETF 是 T+0。上交所的代码段
 * 本身就分得开（513 跨境、511 债券/货币、518 黄金），深交所 159 段混在一起，
 * 只能用基金名称里的品种词。名称缺失时按 T+1 处理：宁可锁一天，不放过当天卖出。
 * @param raw - 6 位代码（容忍交易所后缀）。
 * @param name - 基金简称；深市 159 段需要它。
 */
export function ashareEtfIsT0(raw: string, name: string | undefined): boolean {
  const code = ashareCodeOf(raw);
  if (code === undefined) return false;
  if (code.startsWith('513') || code.startsWith('511') || code.startsWith('518')) return true;
  if (!code.startsWith('159')) return false;
  const text = (name ?? '').replace(/\s/g, '');
  if (text === '') return false;
  return /(?:跨境|QDII|海外|全球|国际|亚太|东南亚|沙特|印度|越南|美国|日本|韩国|德国|法国|中概|港股|恒生|纳指|标普|日经|黄金|白银|豆粕|有色|能源|原油|商品|国债|地方债|信用债|短融|政金债|债|货币|日利|添益|保证金|现金)/.test(text);
}

/** 模拟盘按股票号段校验交易所，避免把指数（例如沪市 000001）当成个股。 */
export function ashareExchangeOf(code: string): 'SH' | 'SZ' | 'BJ' | undefined {
  if (/^(?:60[0135]|68[89])\d{3}$/.test(code)) return 'SH';
  if (/^(?:00[0-3]|30[01])\d{3}$/.test(code)) return 'SZ';
  if (/^(?:[48]\d{5}|92\d{4})$/.test(code)) return 'BJ';
  return undefined;
}
