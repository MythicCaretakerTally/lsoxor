// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 详情 tab 的注册规格：id、模板、可见性、渲染。
 *
 * 数据来源与状态由每个 tab 自己订阅（指数类走场景，单源走 dataset）；这一层只回答
 * 「什么时候出现」。
 *
 * @module dsh-invest-market/client/detail-tabs/types
 */

import type { ReactNode } from 'react';
import type { DetailContext } from 'dsh-invest/client/service';
import type { DictKey } from '../i18n.ts';
import type { LocaleSource } from '../i18n.ts';
import type { InvestDataApi } from 'dsh-invest/client/service';

/**
 * 从详情 tab 打开另一只标的所需的字段。
 *
 * 刻意不 import 本包的 `OpenInstrumentTarget`：那个类型是行情页卡片的入口参数，
 * 含报价 hint；详情 tab 手里没有报价，只有身份。结构相同，但少几个字段。
 */
export interface DetailOpenTarget {
  /** 源侧 ticker；必填。 */
  readonly ticker: string;
  readonly venue?: string;
  readonly market?: string;
  readonly name?: string;
  readonly template?: string;
  readonly assetClass?: string;
}

/** tab 渲染拿到的依赖。 */
export interface DetailTabDeps {
  readonly data: InvestDataApi;
  readonly localeSource: LocaleSource;
  /**
   * 把标的压进页面栈（整页详情里才有）。
   *
   * 不给时 tab 退回 `ctx.openSymbol` —— 那是**原地换 target**，浮层/dock 里
   * 没有栈可压，这是唯一正确的降级。
   */
  readonly openInstrument?: (target: DetailOpenTarget) => void;
}

/** 一条 tab 注册。 */
export interface DetailTabSpec {
  /** `<plugin>:<local>`，本插件统一 `market:` 前缀。 */
  readonly id: `market:${string}`;
  readonly titleKey: DictKey;
  /** 只在这些模板下出现；核心 tab 的 `defaults.tabs` 仍由核心管。 */
  readonly templates: readonly string[];
  readonly order?: number;
  /** 额外的可见性判定（必须纯、快）。 */
  when?(ctx: DetailContext): boolean;
  render(ctx: DetailContext, deps: DetailTabDeps): ReactNode;
}
