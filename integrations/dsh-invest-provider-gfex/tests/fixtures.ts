// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 真实响应的裁剪夹具（2026-12-04 实测，未联网）。
 *
 * 行对象逐字来自 `POST /u/interfacesWebTiDayQuotes/loadList`：期货那份 61 行里取
 * 4 行（含 1 行小计、1 行总计），期权那份 5037 行里取 3 行。非交易日夹具是
 * 2026-12-05（周六）的**完整**响应 —— 那天上游只回一列总计。
 *
 * 每个导出都是工厂函数：用例会改行做「字段缺失/格式变化」，共享一份字面量会让
 * 改动漏到下一个用例。
 */

/** 上游一天的全套字段名（期货行与期权行一致；期权多一个 `delta` 的数值）。 */
export function futuresDay(): Record<string, unknown> {
  return {
    code: '0',
    msg: '接口访问成功！',
    param: { trade_date: ['20261204'], trade_type: ['0'] },
    data: [
      {
        variety: '多晶硅', varietyEn: 'Poly Silicon', diffI: -380, high: 0, turnover: 0, diff: 0,
        delta: null, close: 33000, diff1: 0, lastClear: 33000, open: 0, matchQtySum: 0,
        delivMonth: '2612', low: 0, clearPrice: 33000, varietyOrder: 'ps', openInterest: 655, volumn: 0,
      },
      {
        variety: '多晶硅', varietyEn: 'Poly Silicon', diffI: -2404, high: 33350, turnover: 291411.0225,
        diff: -545, delta: null, close: 32900, diff1: -505, lastClear: 33445, open: 33100,
        matchQtySum: 0, delivMonth: '2701', low: 32635, clearPrice: 32940, varietyOrder: 'ps',
        openInterest: 60481, volumn: 29486,
      },
      {
        variety: '多晶硅小计', varietyEn: 'Poly Silicon SubTotal', diffI: -2045, high: null,
        turnover: 423001.1745, diff: null, delta: null, close: null, diff1: null, lastClear: null,
        open: null, matchQtySum: 0, delivMonth: '', low: null, clearPrice: null, varietyOrder: 'ps',
        openInterest: 136166, volumn: 43270,
      },
      {
        variety: '工业硅', varietyEn: 'Silicon Metal', diffI: -707, high: 0, turnover: 0, diff: 0,
        delta: null, close: 8540, diff1: 0, lastClear: 8540, open: 0, matchQtySum: 0,
        delivMonth: '2612', low: 0, clearPrice: 8540, varietyOrder: 'si', openInterest: 258, volumn: 0,
      },
      {
        variety: '总计', varietyEn: 'Total', diffI: -16148, high: null, turnover: 6414203.312,
        diff: null, delta: null, close: null, diff1: null, lastClear: null, open: null,
        matchQtySum: 0, delivMonth: '', low: null, clearPrice: null, varietyOrder: '',
        openInterest: 1125959, volumn: 735157,
      },
    ],
  };
}

/**
 * 期权那份响应。
 *
 * 真实响应里**没有** `impliedVolatility` 这个键（只有 `delta`）；这里的一行按上游
 * 的字段名补上它，用来验「给了就要原样进载荷」。
 */
export function optionDay(): Record<string, unknown> {
  return {
    code: '0',
    msg: '接口访问成功！',
    param: { trade_date: ['20261204'], trade_type: ['1'] },
    data: [
      {
        variety: '多晶硅', varietyEn: 'Poly Silicon', diffI: 0, high: 0, turnover: 0, diff: -505,
        delta: 1, close: 5940, diff1: -505, lastClear: 6445, open: 0, matchQtySum: 0,
        delivMonth: 'ps2701-C-27000', low: 0, clearPrice: 5940, varietyOrder: 'ps', openInterest: 0, volumn: 0,
      },
      {
        variety: '多晶硅', varietyEn: 'Poly Silicon', diffI: 5, high: 2498, turnover: 36.7962, diff: -577,
        delta: 0.988996, close: 2383, diff1: -516, lastClear: 2960, open: 2430, matchQtySum: 1,
        delivMonth: 'ps2701-C-30500', low: 2270, clearPrice: 2444, varietyOrder: 'ps',
        openInterest: 75, volumn: 52, impliedVolatility: 0.4213,
      },
      {
        variety: '多晶硅', varietyEn: 'Poly Silicon', diffI: 0, high: 0, turnover: 0, diff: 0,
        delta: -0.001533, close: 1, diff1: 0, lastClear: 1, open: 0, matchQtySum: 0,
        delivMonth: 'ps2701-P-27000', low: 0, clearPrice: 1, varietyOrder: 'ps', openInterest: 303, volumn: 0,
      },
      {
        variety: '多晶硅小计', varietyEn: 'Poly Silicon SubTotal', diffI: 1907, high: null,
        turnover: 10600.8765, diff: null, delta: null, close: null, diff1: null, lastClear: null,
        open: null, matchQtySum: 1, delivMonth: '', low: null, clearPrice: null, varietyOrder: 'ps',
        openInterest: 161259, volumn: 295038,
      },
    ],
  };
}

/** 非交易日（2026-12-05 周六）的完整响应：只有一列总计。 */
export function idleDay(tradeType: '0' | '1' = '0'): Record<string, unknown> {
  return {
    code: '0',
    msg: '接口访问成功！',
    param: { trade_date: ['20261205'], trade_type: [tradeType] },
    data: [
      {
        variety: '总计', varietyEn: 'Total', diffI: 0, high: null, turnover: 0, diff: null,
        delta: null, close: null, diff1: null, lastClear: null, open: null, matchQtySum: 0,
        delivMonth: '', low: null, clearPrice: null, varietyOrder: '', openInterest: 0, volumn: 0,
      },
    ],
  };
}
