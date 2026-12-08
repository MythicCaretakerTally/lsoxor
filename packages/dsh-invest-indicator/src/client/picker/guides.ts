// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 指标详情的说明、公式、用法、场景与注意事项。
 *
 * 原生指标没有远程说明文件：这里给常用类型一组人工整理的说明，其余按 family
 * 回退到通用解读。指标库条目用来源索引里的中英说明，并可从 Pine 源码提取参数。
 *
 * @module dsh-invest-indicator/client/picker/guides
 */

import type { IndicatorFamily, LibraryEntry, NativeEntry, PickerEntry } from './types.ts';

/** 双语文本。 */
type L = { readonly zh: string; readonly en: string };

/** 解析后的说明。 */
export interface ResolvedGuide {
  readonly summary: string;
  readonly formula?: string;
  readonly usage: readonly string[];
  readonly scenarios: readonly string[];
  readonly cautions: readonly string[];
  readonly params: readonly { readonly name: string; readonly value: string; readonly description?: string }[];
}

/** 原生说明。 */
interface NativeGuide {
  readonly summary: L;
  readonly formula?: L;
  readonly usage: readonly L[];
  readonly scenarios: readonly L[];
  readonly cautions?: readonly L[];
  readonly params?: readonly { readonly name: L; readonly value: string; readonly description: L }[];
}

const P = (zh: string, en: string): L => ({ zh, en });

const NATIVE_GUIDES: Readonly<Record<string, NativeGuide>> = {
  'moving-average': {
    summary: P('用一段窗口内的收盘均价平滑价格，判断方向与支撑阻力。', 'Smooths price with a moving average to show direction and dynamic support or resistance.'),
    formula: P('MA = (P₁ + P₂ + … + Pₙ) / n；EMA 用平滑系数 α = 2/(n+1) 递推。', 'MA = (P₁ + P₂ + … + Pₙ) / n; EMA recurses with α = 2/(n+1).'),
    usage: [
      P('价格在均线上方视为多头环境，下方视为空头环境。', 'Above the average is a bullish context; below is bearish.'),
      P('短均线上穿长均线是金叉，下穿是死叉。', 'A fast average crossing above a slow one is a golden cross; below is a death cross.'),
    ],
    scenarios: [P('趋势跟随与回踩入场。', 'Trend following and pullback entries.'), P('多周期均线确认方向。', 'Multi-timeframe trend confirmation.')],
    cautions: [P('横盘时均线会频繁交叉，信号噪声高。', 'In ranges the average whipsaws and produces noise.')],
    params: [
      { name: P('长度', 'Length'), value: '9 / 20 / 50 / 200', description: P('窗口越长越平滑，滞后越大。', 'Longer windows smooth more and lag more.') },
      { name: P('来源', 'Source'), value: 'close', description: P('参与计算的价格序列。', 'Price series used in the calculation.') },
    ],
  },
  'bollinger-bands': {
    summary: P('均线上下按滚动标准差展开通道，衡量波动与相对高低位。', 'A moving average with bands at rolling standard-deviation multiples, measuring volatility and relative price.'),
    formula: P('中轨 = SMA(n)；上/下轨 = 中轨 ± k × σ(n)。', 'Middle = SMA(n); upper/lower = middle ± k × σ(n).'),
    usage: [P('价格触及上轨表示短期偏强，触及下轨表示短期偏弱。', 'Touching the upper band is short-term strength; the lower band is weakness.'), P('带宽收缩代表波动压缩，扩张代表波动释放。', 'Squeezed width means compressed volatility; expansion means a volatility release.')],
    scenarios: [P('区间交易与突破前观察。', 'Range trading and pre-breakout observation.'), P('波动率压缩后的方向选择。', 'Direction selection after volatility compression.')],
    cautions: [P('强趋势里价格可以长时间贴上轨或下轨，不能单独作为反转信号。', 'In strong trends price can ride a band for a long time; do not use it alone as a reversal signal.')],
    params: [
      { name: P('长度', 'Length'), value: '20', description: P('均线与标准差窗口。', 'Window for the average and deviation.') },
      { name: P('倍数', 'Multiplier'), value: '2', description: P('通道宽度，常用 2。', 'Band width, commonly 2.') },
    ],
  },
  rsi: {
    summary: P('把一段时间内的上涨与下跌力度归一化到 0–100，衡量超买超卖与动能。', 'Normalizes recent gains and losses to 0–100 to gauge overbought/oversold conditions and momentum.'),
    formula: P('RSI = 100 − 100 / (1 + 平均涨幅 / 平均跌幅)。', 'RSI = 100 − 100 / (1 + average gain / average loss).'),
    usage: [P('70 以上常视为超买，30 以下常视为超卖。', 'Above 70 is commonly overbought; below 30 oversold.'), P('价格与 RSI 背离提示动能减弱。', 'Divergence between price and RSI hints at weakening momentum.')],
    scenarios: [P('逆势寻找衰竭点。', 'Finding exhaustion points against a move.'), P('趋势中的回调确认。', 'Confirming pullbacks inside a trend.')],
    cautions: [P('趋势行情里 RSI 可以长期钝化，超买不等于立即下跌。', 'RSI can stay overbought for long stretches in a trend; overbought does not mean an immediate top.')],
    params: [
      { name: P('长度', 'Length'), value: '14', description: P('常用 14，越短越敏感。', '14 is common; shorter is more sensitive.') },
      { name: P('来源', 'Source'), value: 'close', description: P('计算所用的价格。', 'Price used in the calculation.') },
    ],
  },
  macd: {
    summary: P('用快慢指数均线之差与信号线观察趋势动能和交叉。', 'Uses the spread between fast and slow EMAs plus a signal line to read trend momentum and crossovers.'),
    formula: P('DIF = EMA(12) − EMA(26)；DEA = EMA(DIF, 9)；柱 = (DIF − DEA) × 2。', 'DIF = EMA(12) − EMA(26); DEA = EMA(DIF, 9); histogram = (DIF − DEA) × 2.'),
    usage: [P('DIF 上穿 DEA 为多头动能增强，下穿为空头动能增强。', 'DIF crossing above DEA strengthens bullish momentum; below strengthens bearish momentum.'), P('柱体由负转正、由正转负是动能拐点。', 'The histogram crossing zero marks a momentum shift.')],
    scenarios: [P('趋势启动与动能延续。', 'Trend initiation and momentum continuation.'), P('多周期共振。', 'Multi-timeframe confluence.')],
    cautions: [P('震荡市里交叉频繁，滞后于价格。', 'Crossovers are frequent in ranges and lag price.')],
    params: [
      { name: P('快线', 'Fast'), value: '12', description: P('快速 EMA 长度。', 'Fast EMA length.') },
      { name: P('慢线', 'Slow'), value: '26', description: P('慢速 EMA 长度。', 'Slow EMA length.') },
      { name: P('信号', 'Signal'), value: '9', description: P('DEA 平滑长度。', 'DEA smoothing length.') },
    ],
  },
  'average-true-range': {
    summary: P('衡量每根 K 线的真实波幅，是止损距离与仓位 sizing 的常用尺子。', 'Measures true range per bar and is a common yardstick for stops and position sizing.'),
    formula: P('TR = max(H−L, |H−C₋₁|, |L−C₋₁|)；ATR = TR 的平均。', 'TR = max(H−L, |H−C₋₁|, |L−C₋₁|); ATR is the average of TR.'),
    usage: [P('止损常设为 1.5–3 倍 ATR。', 'Stops are often placed 1.5–3 ATR away.'), P('ATR 上升代表波动扩大。', 'Rising ATR means expanding volatility.')],
    scenarios: [P('波动率止损与仓位管理。', 'Volatility stops and position sizing.'), P('突破确认。', 'Breakout confirmation.')],
    cautions: [P('ATR 只描述波动，不判断方向。', 'ATR describes volatility, not direction.')],
    params: [{ name: P('长度', 'Length'), value: '14', description: P('TR 平均窗口。', 'TR averaging window.') }],
  },
  vwap: {
    summary: P('按成交量加权的日内均价，常作为机构成本线与日内多空分界。', 'Volume-weighted average price for the session, widely used as an institutional cost line and intraday bias.'),
    formula: P('VWAP = Σ(典型价 × 成交量) / Σ成交量。', 'VWAP = Σ(typical price × volume) / Σ volume.'),
    usage: [P('价格在 VWAP 上方偏多，下方偏空。', 'Above VWAP leans bullish; below leans bearish.'), P('回踩 VWAP 常被视为日内入场参考。', 'A pullback to VWAP is often used as an intraday entry reference.')],
    scenarios: [P('日内交易与执行成本比较。', 'Intraday trading and execution cost comparison.'), P('判断均价附近的承接。', 'Reading support around the average price.')],
    cautions: [P('日线以上周期没有日内 VWAP 的意义；锚点不同结果也不同。', 'VWAP is not meaningful above daily bars; different anchors give different lines.')],
    params: [{ name: P('锚点', 'Anchor'), value: 'Session', description: P('重置周期：交易日、周、月等。', 'Reset period: session, week, month, etc.') }],
  },
  supertrend: {
    summary: P('用 ATR 通道给趋势方向，翻轨时给出多空切换。', 'Uses an ATR channel to define trend direction and flips when price crosses the band.'),
    formula: P('上轨 = (H+L)/2 + k×ATR；下轨 = (H+L)/2 − k×ATR；趋势线随价格与 ATR 移动。', 'Upper = (H+L)/2 + k×ATR; lower = (H+L)/2 − k×ATR; the trend line trails with price and ATR.'),
    usage: [P('价格在趋势线上方持多，下方持空。', 'Hold long above the trend line, short below it.'), P('翻轨是止损或反手的参考。', 'A flip is a reference for stopping out or reversing.')],
    scenarios: [P('趋势跟随。', 'Trend following.'), P('移动止损。', 'Trailing stops.')],
    cautions: [P('震荡市会反复翻轨。', 'It flips repeatedly in ranges.')],
    params: [
      { name: P('ATR 长度', 'ATR Length'), value: '10', description: P('ATR 窗口。', 'ATR window.') },
      { name: P('倍数', 'Multiplier'), value: '3', description: P('通道宽度。', 'Channel width.') },
    ],
  },
  stochastic: {
    summary: P('比较收盘价在近期高低区间中的位置，衡量短期超买超卖。', 'Places the close within the recent high-low range to gauge short-term overbought/oversold conditions.'),
    formula: P('%K = 100 × (C − Lₙ) / (Hₙ − Lₙ)；%D = %K 的均线。', '%K = 100 × (C − Lₙ) / (Hₙ − Lₙ); %D is a moving average of %K.'),
    usage: [P('80 以上超买、20 以下超卖。', 'Above 80 overbought, below 20 oversold.'), P('%K 上穿 %D 是短线转强。', '%K crossing above %D is short-term strengthening.')],
    scenarios: [P('区间反转与短线择时。', 'Range reversals and short-term timing.'), P('趋势回调。', 'Pullbacks within a trend.')],
    cautions: [P('强趋势中会持续钝化。', 'It can stay pinned in strong trends.')],
    params: [
      { name: P('K 周期', 'K Period'), value: '14', description: P('高低区间窗口。', 'High-low window.') },
      { name: P('D 周期', 'D Period'), value: '3', description: P('%K 平滑。', '%K smoothing.') },
    ],
  },
  'ichimoku-cloud': {
    summary: P('用两条先行 span 构成云层，综合趋势、支撑阻力与未来价格区间。', 'Two leading spans form a cloud that combines trend, support/resistance and a future price zone.'),
    formula: P('转换线 = (H₉+L₉)/2；基准线 = (H₂₆+L₂₆)/2；先行 span 取两者中点并前移。', 'Conversion = (H₉+L₉)/2; base = (H₂₆+L₂₆)/2; leading spans average them and shift forward.'),
    usage: [P('价格在云上偏多，云下偏空。', 'Above the cloud is bullish; below is bearish.'), P('云层厚度代表支撑阻力强度。', 'Cloud thickness represents support/resistance strength.')],
    scenarios: [P('趋势过滤。', 'Trend filtering.'), P('寻找未来支撑阻力。', 'Finding future support and resistance.')],
    cautions: [P('参数多、视觉复杂，新手容易过度解读。', 'Many parameters and visual complexity invite over-reading.')],
  },
  'keltner-channels': {
    summary: P('用 EMA 与 ATR 构成通道，顺势观察突破与回踩。', 'An EMA with ATR bands for trend breakouts and pullbacks.'),
    formula: P('中轨 = EMA(n)；上/下轨 = 中轨 ± k×ATR。', 'Middle = EMA(n); upper/lower = middle ± k×ATR.'),
    usage: [P('突破上轨视为强势，跌破下轨视为弱势。', 'A break above the upper band is strength; below the lower band is weakness.'), P('中轨常作为回踩参考。', 'The middle line is a common pullback reference.')],
    scenarios: [P('趋势突破。', 'Trend breakouts.'), P('通道回踩。', 'Channel pullbacks.')],
    cautions: [P('低波动时通道收窄，突破容易失败。', 'Narrow channels in low volatility produce failed breakouts.')],
  },
  adx: {
    summary: P('衡量趋势强度，不判断方向；常与 +DI/−DI 一起用。', 'Measures trend strength without direction; usually read with +DI/−DI.'),
    formula: P('ADX = 平滑后的 DX 均值；DX = 100×|+DI−−DI|/(+DI+−DI)。', 'ADX = smoothed average of DX; DX = 100×|+DI−−DI|/(+DI+−DI).'),
    usage: [P('ADX 高于 25 常表示趋势明确，低于 20 表示震荡。', 'ADX above 25 often means a trend; below 20 means range.'), P('+DI 在上偏多，−DI 在上偏空。', '+DI above −DI is bullish; the reverse is bearish.')],
    scenarios: [P('趋势过滤器。', 'Trend filter.'), P('判断震荡与趋势切换。', 'Regime switching.')],
    cautions: [P('ADX 上升只说明趋势增强，不说明方向。', 'Rising ADX means stronger trend, not direction.')],
  },
  obv: {
    summary: P('按涨跌方向累加成交量，观察资金流向。', 'Accumulates volume by price direction to track money flow.'),
    formula: P('收盘上涨加成交量，下跌减成交量，累加得到 OBV。', 'Add volume on up closes, subtract on down closes, then accumulate.'),
    usage: [P('OBV 与价格同向确认趋势。', 'OBV moving with price confirms the trend.'), P('背离提示资金流与价格不一致。', 'Divergence shows money flow disagreeing with price.')],
    scenarios: [P('量价确认。', 'Volume-price confirmation.'), P('寻找背离。', 'Finding divergences.')],
    cautions: [P('成交量缺失或质量差时信号不可靠。', 'Signals are unreliable when volume is missing or poor quality.')],
  },
  volume: {
    summary: P('每根 K 线的成交量，用于确认突破与观察参与度。', 'Volume per bar, used to confirm breakouts and gauge participation.'),
    formula: P('成交量 = 该周期内成交的数量。', 'Volume is the quantity traded in the period.'),
    usage: [P('放量突破比缩量突破更可信。', 'Breakouts on expanding volume are more credible than on shrinking volume.'), P('极端放量常伴随情绪高潮。', 'Extreme volume often marks emotional peaks.')],
    scenarios: [P('突破确认。', 'Breakout confirmation.'), P('量价背离。', 'Volume-price divergence.')],
    cautions: [P('不同市场的成交量口径不同，跨市场比较没有意义。', 'Volume definitions differ by market; cross-market comparison is meaningless.')],
  },
};

const FAMILY_GUIDE: Readonly<Record<IndicatorFamily, NativeGuide>> = {
  trend: {
    summary: P('用价格平滑或方向系统描述趋势，帮助判断顺势方向。', 'Describes trend with smoothing or a directional system to help trade with the trend.'),
    usage: [P('先看方向，再看入场；趋势指标不擅长安稳的震荡市。', 'Read direction first, then entries; trend tools struggle in quiet ranges.')],
    scenarios: [P('趋势跟随。', 'Trend following.'), P('多周期方向确认。', 'Multi-timeframe direction confirmation.')],
    cautions: [P('滞后是趋势指标的固有代价。', 'Lag is an inherent cost of trend tools.')],
  },
  channel: {
    summary: P('用均线与波动带构造价格通道，观察相对高低位与突破。', 'Builds a price channel with an average and volatility bands to read relative position and breakouts.'),
    usage: [P('通道边缘用于观察衰竭，突破用于观察波动释放。', 'Channel edges show exhaustion; breaks show volatility release.')],
    scenarios: [P('区间交易。', 'Range trading.'), P('突破观察。', 'Breakout watching.')],
    cautions: [P('强趋势会沿通道持续运行。', 'Strong trends can ride the channel for long stretches.')],
  },
  momentum: {
    summary: P('比较涨跌速度或力度，判断动能强弱与拐点。', 'Compares the speed or strength of moves to gauge momentum and turning points.'),
    usage: [P('动能与价格同向时信号更可靠，背离时提高警惕。', 'Signals are stronger when momentum agrees with price; be cautious on divergence.')],
    scenarios: [P('短线择时。', 'Short-term timing.'), P('趋势中的回调。', 'Pullbacks in a trend.')],
    cautions: [P('震荡市与强趋势里都容易钝化。', 'It can stay pinned in both ranges and strong trends.')],
  },
  volatility: {
    summary: P('描述价格波动幅度，常用于止损、仓位与突破确认。', 'Describes price range, commonly used for stops, sizing and breakout confirmation.'),
    usage: [P('波动上升时放宽止损，波动下降时收紧风险预算。', 'Widen stops when volatility rises and tighten risk when it falls.')],
    scenarios: [P('风险管理。', 'Risk management.'), P('突破确认。', 'Breakout confirmation.')],
    cautions: [P('波动指标不判断方向。', 'Volatility tools do not judge direction.')],
  },
  volume: {
    summary: P('把成交量或量价关系画成曲线，观察参与度与资金流。', 'Plots volume or volume-price relationships to read participation and flow.'),
    usage: [P('量价同向确认趋势，背离提示参与度不足。', 'Volume agreeing with price confirms trend; divergence warns of weak participation.')],
    scenarios: [P('突破确认。', 'Breakout confirmation.'), P('资金流观察。', 'Money-flow observation.')],
    cautions: [P('成交量口径因市场而异。', 'Volume definitions vary by market.')],
  },
  statistics: {
    summary: P('用回归、相关或标准化等统计量描述价格结构。', 'Uses regression, correlation or standardization to describe price structure.'),
    usage: [P('统计量适合做过滤与相对比较，不直接给出买卖点。', 'Statistics are filters and relative comparisons, not direct entry signals.')],
    scenarios: [P('多标的相对强弱。', 'Relative strength across instruments.'), P('异常值观察。', 'Outlier observation.')],
    cautions: [P('样本窗口变化会显著改变读数。', 'Changing the sample window materially changes readings.')],
  },
  cycle: {
    summary: P('用周期与相位工具寻找价格的节律与转折窗口。', 'Uses cycle and phase tools to find rhythm and turning windows.'),
    usage: [P('周期窗口用于观察，不单独作为交易依据。', 'Cycle windows are observational and should not stand alone as trade signals.')],
    scenarios: [P('时间窗口研究。', 'Timing-window research.'), P('周期与趋势共振。', 'Cycle and trend confluence.')],
    cautions: [P('周期会漂移，历史节律不保证未来重复。', 'Cycles drift; historical rhythm does not guarantee repetition.')],
  },
  other: {
    summary: P('按指标自身定义计算，用于补充价格、波动或量能信息。', 'Computed from its own definition to supplement price, volatility or volume information.'),
    usage: [P('结合价格结构与风险规则使用，不单独依赖单一指标。', 'Use with price structure and risk rules; do not rely on one indicator alone.')],
    scenarios: [P('辅助确认。', 'Secondary confirmation.')],
    cautions: [P('先确认指标口径与适用市场。', 'Confirm the definition and the market it applies to.')],
  },
};

/** 取本地化文本。 */
function pick(text: L, locale: 'zh' | 'en'): string {
  return locale === 'en' ? text.en : text.zh;
}

/** 解析 Pine 里的 input 声明。 */
export function pineInputs(source: string): readonly { name: string; value: string; description?: string }[] {
  const out: { name: string; value: string; description?: string }[] = [];
  const pattern = /^([A-Za-z_]\w*)\s*=\s*input(?:\.(?:int|float|bool|string|source|timeframe|symbol|session|color|price))?\s*\(\s*([^,\n)]*)\s*(?:,\s*(["'])(.*?)\3)?/gm;
  for (const match of source.matchAll(pattern)) {
    const name = match[1] ?? '';
    const fallback = (match[2] ?? '').trim();
    const title = (match[4] ?? '').trim();
    if (name === '') continue;
    out.push({ name: title === '' ? name : title, value: fallback === '' ? '—' : fallback });
    if (out.length >= 12) break;
  }
  return out;
}

/** 给条目生成详情说明。 */
export function guideOf(entry: PickerEntry, locale: 'zh' | 'en', source?: string): ResolvedGuide {
  if (entry.kind === 'native') {
    return resolveNative(entry, locale);
  }
  return resolveLibrary(entry, locale, source);
}

function resolveNative(entry: NativeEntry, locale: 'zh' | 'en'): ResolvedGuide {
  const guide = NATIVE_GUIDES[entry.type] ?? FAMILY_GUIDE[entry.family];
  const actual = entry.inputs ?? [];
  return {
    summary: pick(guide.summary, locale),
    ...(guide.formula === undefined ? {} : { formula: pick(guide.formula, locale) }),
    usage: guide.usage.map((one) => pick(one, locale)),
    scenarios: guide.scenarios.map((one) => pick(one, locale)),
    cautions: (guide.cautions ?? []).map((one) => pick(one, locale)),
    params: actual.length === 0
      ? (guide.params ?? []).map((param) => ({
        name: pick(param.name, locale),
        value: param.value,
        description: pick(param.description, locale),
      }))
      : actual.map((input) => ({
        name: input.title || input.key,
        value: input.defaultValue === undefined ? '—' : String(input.defaultValue),
        ...(input.tooltip === undefined ? {} : { description: input.tooltip }),
      })),
  };
}

function resolveLibrary(entry: LibraryEntry, locale: 'zh' | 'en', source?: string): ResolvedGuide {
  const family = FAMILY_GUIDE[entry.family];
  const description = locale === 'en'
    ? (entry.descriptionEn || entry.description || '')
    : (entry.descriptionZh || entry.description || '');
  const summary = description !== '' && description !== entry.title && description !== entry.nameZh
    ? description
    : pick(family.summary, locale);
  const params = source === undefined ? [] : pineInputs(source);
  return {
    summary,
    usage: [
      locale === 'en'
        ? 'Read the outputs together with price structure; a single line is rarely a complete signal.'
        : '把输出与价格结构一起看，单条线很少构成完整信号。',
      ...family.usage.map((one) => pick(one, locale)),
    ],
    scenarios: family.scenarios.map((one) => pick(one, locale)),
    cautions: [
      ...(family.cautions ?? []).map((one) => pick(one, locale)),
      ...(entry.source === 'thirdparty'
        ? [locale === 'en'
          ? 'Third-party Pine runs in the chart engine. Check the source and license before relying on it.'
          : '第三方 Pine 会在图表引擎里执行；依赖前先核对源码与许可。']
        : []),
    ],
    params,
  };
}

/** 同族相关指标，最多 4 条。 */
export function relatedOf(entry: PickerEntry, entries: readonly PickerEntry[]): PickerEntry[] {
  return entries
    .filter((candidate) => candidate.id !== entry.id && candidate.family === entry.family)
    .slice(0, 4);
}
