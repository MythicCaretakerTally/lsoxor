// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Vela 的语言面:宿主语言 id ↔ Vela 的 BCP 47 标签,随包语言包,以及交给 Vela
 * 界面显示的我们自己的文案。
 *
 * 为什么需要这一层:Vela 从 0.9 起把界面文案做成消息(`msg()`),语言由 chart /
 * workspace 的 `locale` 选项决定,**不跟随 document 的 lang**。宿主的语言服务
 * 晚到、或在运行时切语言时,只有把新标签送进 `setLocale()` 才会重绘 Vela 自己的
 * 菜单、设置面板、内置指标与画线工具 —— 否则它们永远停在首帧的语言上。
 *
 * 语言包注册是**全局**的,而且只在注册之后设置的 locale 才读得到翻译。所以每个
 * 建图入口都要在构造 Vela 之前调 {@link ensureVelaLocales}。
 * @module dsh-invest/client/chart/vela-locale
 */

import zhHans from '@luxalgo/vela/locales/zh-Hans';
import { msg, registerLocale } from '@luxalgo/vela/plugin';
import { DICT_EN, DICT_ZH } from '../i18n.ts';
import type { LocaleId } from '../../shared/locale.ts';

/**
 * 宿主语言 id → Vela 标签。
 *
 * `zh` 映射到 `zh-Hans`(简体):本插件只随包两种语言,`zh` 就是它的简体字典;
 * Vela 的 `zh-Hant` 包存在,但宿主说繁体时本插件其余界面仍是简体,混用更难读。
 * @param locale - 宿主语言 id。
 * @returns Vela 的 BCP 47 标签。
 */
export function velaLocaleOf(locale: LocaleId): string {
  /*
   * 用 Record 而不是三元表达式:加语言时这里**编译不过**,而不是悄悄把新语言
   * 映射成英文。Vela 的标签不一定等于宿主的 id(繁简、地区都在这里收口)。
   */
  const tags: Record<LocaleId, string> = { zh: 'zh-Hans', en: 'en' };
  return tags[locale];
}

/**
 * 我们交给 Vela chrome 显示的文案。
 *
 * 只放**注册时交给 Vela、由它长期持有并渲染**的字段(动作 label、面板 title、
 * legend tooltip)。面板内部那些打开时才求值的文案仍走桥上的 `copy()`:它们由
 * 我们自己的 DOM 渲染,`msg()` 管不到。
 */
export const VELA_MESSAGES = {
  layout: msg('dsh-invest.vela.layout', DICT_EN['vela.action.layout']),
  indicators: msg('dsh-invest.vela.indicators', DICT_EN['vela.action.indicators']),
  outbox: msg('dsh-invest.vela.outbox', DICT_EN['vela.action.outbox']),
  replay: msg('dsh-invest.vela.replay', DICT_EN['vela.action.replay']),
  replayFromHere: msg('dsh-invest.vela.replayFromHere', DICT_EN['vela.action.replayFromHere']),
  panels: msg('dsh-invest.vela.panels', DICT_EN['vela.action.panels']),
  indicatorSource: msg('dsh-invest.vela.indicatorSource', DICT_EN['vela.legend.indicatorSource']),
  orders: msg('dsh-invest.vela.orders', DICT_EN['vela.panel.orders']),
  pine: msg('dsh-invest.vela.pine', DICT_EN['vela.panel.pine']),
  detail: msg('dsh-invest.vela.detail', DICT_EN['vela.panel.detail']),
  overlay: msg('dsh-invest.vela.overlay', DICT_EN['vela.panel.overlay']),
  intraday: msg('dsh-invest.vela.intraday', DICT_EN['chart.intraday.title']),
  intradayKline: msg('dsh-invest.vela.kline', DICT_EN['chart.intraday.kline']),
  intradayPrice: msg('dsh-invest.vela.intraday.price', DICT_EN['chart.intraday.price']),
  intradayAverage: msg('dsh-invest.vela.intraday.average', DICT_EN['chart.intraday.average']),
  intradayPrevClose: msg('dsh-invest.vela.intraday.prevClose', DICT_EN['chart.intraday.prevClose']),
  intradayOpen: msg('dsh-invest.vela.intraday.open', DICT_EN['chart.intraday.open']),
  intradayHigh: msg('dsh-invest.vela.intraday.high', DICT_EN['chart.intraday.high']),
  intradayLow: msg('dsh-invest.vela.intraday.low', DICT_EN['chart.intraday.low']),
  intradayVolume: msg('dsh-invest.vela.intraday.volume', DICT_EN['chart.intraday.volume']),
  settings: msg('dsh-invest.vela.settings', 'Chart settings'),
  drawTools: msg('dsh-invest.vela.drawTools', 'Drawing tools'),
} as const;

/** 我们的消息的中文译文;英文就是每个 `msg()` 的 defaultMessage。 */
const ZH: Readonly<Record<string, string>> = {
  'dsh-invest.vela.layout': DICT_ZH['vela.action.layout'],
  'dsh-invest.vela.indicators': DICT_ZH['vela.action.indicators'],
  'dsh-invest.vela.outbox': DICT_ZH['vela.action.outbox'],
  'dsh-invest.vela.replay': DICT_ZH['vela.action.replay'],
  'dsh-invest.vela.replayFromHere': DICT_ZH['vela.action.replayFromHere'],
  'dsh-invest.vela.panels': DICT_ZH['vela.action.panels'],
  'dsh-invest.vela.indicatorSource': DICT_ZH['vela.legend.indicatorSource'],
  'dsh-invest.vela.orders': DICT_ZH['vela.panel.orders'],
  'dsh-invest.vela.pine': DICT_ZH['vela.panel.pine'],
  'dsh-invest.vela.detail': DICT_ZH['vela.panel.detail'],
  'dsh-invest.vela.overlay': DICT_ZH['vela.panel.overlay'],
  'dsh-invest.vela.intraday': DICT_ZH['chart.intraday.title'],
  'dsh-invest.vela.kline': DICT_ZH['chart.intraday.kline'],
  'dsh-invest.vela.intraday.price': DICT_ZH['chart.intraday.price'],
  'dsh-invest.vela.intraday.average': DICT_ZH['chart.intraday.average'],
  'dsh-invest.vela.intraday.prevClose': DICT_ZH['chart.intraday.prevClose'],
  'dsh-invest.vela.intraday.open': DICT_ZH['chart.intraday.open'],
  'dsh-invest.vela.intraday.high': DICT_ZH['chart.intraday.high'],
  'dsh-invest.vela.intraday.low': DICT_ZH['chart.intraday.low'],
  'dsh-invest.vela.intraday.volume': DICT_ZH['chart.intraday.volume'],
  'dsh-invest.vela.settings': '图表设置',
  'dsh-invest.vela.drawTools': '画线工具',
};

let registered = false;

/**
 * 注册 Vela 的简体中文包与我们的文案;重复调用是空操作。
 *
 * 必须幂等:一张页面上会先后建主图 workspace、详情图、权益图,而重复注册同一个
 * 包会让「后注册的赢」规则把包表越堆越大。
 */
export function ensureVelaLocales(): void {
  if (registered) return;
  registered = true;
  registerLocale(zhHans);
  registerLocale({ locale: 'zh-Hans', messages: ZH });
}

/** 测试用:读我们的 message id → 中文译文(证明中英两侧的 id 集合一致)。 */
export function velaMessagesZh(): Readonly<Record<string, string>> {
  return ZH;
}
