// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 标的搜索的**非界面**部分:结果/provider 协议、provider 注册表,以及内置的目录
 * provider(wire 映射)。
 *
 * ## 为什么 provider 是注册表而不是直接调目录
 *
 * 首页只认识「一个能按关键词查标的的来源」。默认来源是核心的目录索引
 * (`GET /dsh-invest/catalog/search`),但社区源(viben)可以注册自己的来源覆盖它 ——
 * 用更小的 `order`。浮层永远只用一个来源(第一个),不合并结果:两份来源的行 id
 * 语义不同,合并会让「打开哪一只」变成猜测。
 *
 * ## 一次性查询
 *
 * 目录索引进度由 `warming` 回答,但搜索本身**不是**推送面:一次输入一次请求。
 * 轮询会把「标的库正在准备」变成后台刷接口,那属于发现面的职责,不是这里。
 *
 * @module dsh-invest-home/client/discover/search
 */

import { instrumentRefKey } from 'dsh-invest/client';
import type { HomeOpenTarget } from '../../shared/cards.ts';
import type { ReactNode } from 'react';

/** 一条可打开的搜索结果。 */
export interface HomeSearchResult {
  /** 结果 id(同一浮层内唯一;不等于标的 id)。 */
  readonly id: string;
  /** 主标题(代码或名称)。 */
  readonly title: string;
  /** 副标题(代码、来源、市场);缺席时不画。 */
  readonly subtitle?: string;
  /** 行首图标(可缺席)。 */
  readonly icon?: ReactNode;
  /** 打不开的结果(例如没有标的详情面),仍展示但不可选。 */
  readonly disabled?: boolean;
  /** 打开这一条;`disabled` 时实现方自己返回。 */
  open(): void;
}

/**
 * 一个搜索来源。
 *
 * `label()` 写成函数才会跟随语言;`search` 必须响应 `AbortSignal`(浮层在新查询
 * 到来时取消旧查询)。抛出的错误若带 `code: 'warming'`,浮层画「标的库正在准备」
 * 而不是失败态。
 */
export interface InvestHomeSearchProvider {
  /** 稳定 id(重复注册会被拒绝)。 */
  readonly id: string;
  /** 小的先赢;缺席按 0;平手保持注册顺序。 */
  readonly order?: number;
  /** 提供方名字(空态/诊断)。写成函数才会跟随语言。 */
  label(): string;
  /** 查询;必须响应 `AbortSignal`。 */
  search(query: string, signal: AbortSignal): Promise<readonly HomeSearchResult[]>;
}

/** 搜索来源注册表:`ctx.investHome.registerSearch` 的运行时实现。 */
export interface InvestHomeSearchHub {
  /** 注册来源;返回幂等 disposer。重复 id 抛错。 */
  register(provider: InvestHomeSearchProvider): () => void;
  /** 当前生效的来源(order 最小,平手取先注册的那条)。 */
  active(): InvestHomeSearchProvider | undefined;
  /** 监听来源变化(迟到/撤销/替换时头部要换源)。 */
  subscribe(listener: () => void): () => void;
}

/** 标的库还没准备好。浮层据此画 warming 态,而不是失败态。 */
export type SearchUnavailableCode = 'warming';

/** 一个可被浮层识别的「标的库正在准备」。 */
export class SearchUnavailable extends Error {
  readonly code: SearchUnavailableCode;

  /**
   * @param code - 目前只有 `warming`。
   * @param message - 诊断文案(不直接上界面)。
   */
  constructor(code: SearchUnavailableCode = 'warming', message = '标的库正在准备') {
    super(message);
    this.name = 'SearchUnavailable';
    this.code = code;
  }
}

/** 目录来源的 id。 */
export const CATALOG_SEARCH_PROVIDER_ID = 'catalog';

/** 一次目录搜索的行数(与契约固定值一致)。 */
export const CATALOG_SEARCH_LIMIT = 20;

/**
 * 首页注册默认目录来源时用的 order。
 *
 * 比任何正常来源都大:下游注册一条(order 缺席 = 0)就能整条替换,不用知道首页的
 * 内部常数;它只在「没有别人」时兜底。
 */
export const DEFAULT_SEARCH_ORDER = 1000;

/** 一个 order 的数字值(非法/缺席按 0)。 */
function orderOf(provider: InvestHomeSearchProvider): number {
  const order = provider.order;
  return typeof order === 'number' && Number.isFinite(order) ? order : 0;
}

/**
 * 造搜索来源注册表。
 *
 * 只留一个生效来源(最小的 order);同 id 重复注册抛错(与账号协议同一套幂等
 * 语义:disposer 只撤自己那一条)。
 * @returns 注册表。
 */
export function createSearchHub(): InvestHomeSearchHub {
  const providers = new Map<string, InvestHomeSearchProvider>();
  const listeners = new Set<() => void>();
  const notify = (): void => {
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch {
        /* 订阅者抛错不该带走注册表 */
      }
    }
  };
  const active = (): InvestHomeSearchProvider | undefined => {
    let picked: InvestHomeSearchProvider | undefined;
    for (const provider of providers.values()) {
      if (picked === undefined || orderOf(provider) < orderOf(picked)) picked = provider;
    }
    return picked;
  };
  return {
    register(provider) {
      if (typeof provider?.id !== 'string' || provider.id.trim() === '') {
        throw new Error('搜索 provider 缺少 id');
      }
      if (typeof provider.label !== 'function' || typeof provider.search !== 'function') {
        throw new Error(`搜索 provider "${provider.id}" 缺少 label/search`);
      }
      if (providers.has(provider.id)) {
        throw new Error(`搜索 provider "${provider.id}" 已经注册过了`);
      }
      providers.set(provider.id, provider);
      notify();
      return () => {
        if (providers.get(provider.id) !== provider) return;
        providers.delete(provider.id);
        notify();
      };
    },
    active,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

/** 目录 provider 的构造参数。 */
export interface CatalogSearchProviderOptions {
  /** 注入的 `fetch`(测试用);缺席时用 `globalThis.fetch`。 */
  readonly fetch?: typeof fetch;
  /**
   * 打开标的详情(核心的 `instrumentDetail.open` 封装到这里)。
   *
   * 缺席 = 当前部署没有标的详情面:结果全部 `disabled`,点了也不该假装能打开。
   */
  readonly openInstrument?: (target: HomeOpenTarget, template?: string, name?: string) => boolean;
}

/** 把未知值收窄成普通对象(数组不算)。 */
function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

/** 取一个非空字符串。 */
function textOf(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * 把一行目录映射成结果。
 * @param row - wire 行。
 * @param openInstrument - 详情面(缺席时结果 disabled)。
 * @returns 结果;行缺少身份字段时 undefined(跳过,不造假)。
 */
function resultOf(
  row: Record<string, unknown>,
  openInstrument: CatalogSearchProviderOptions['openInstrument'],
): HomeSearchResult | undefined {
  const venue = textOf(row['venue']);
  const ticker = textOf(row['ticker']);
  if (venue === '' || ticker === '') return undefined;
  const market = textOf(row['market']);
  const name = textOf(row['name']) || textOf(row['description']) || textOf(row['base']) || ticker;
  const resultKey = instrumentRefKey({ venue, ticker, ...(market === '' ? {} : { market }) });
  const subtitle = [ticker === name ? '' : ticker, venue, market]
    .filter((part) => part !== '')
    .join(' · ');
  const disabled = openInstrument === undefined;
  return {
    id: resultKey,
    title: name,
    ...(subtitle === '' ? {} : { subtitle }),
    ...(disabled ? { disabled: true } : {}),
    open() {
      if (disabled) return;
      try {
        // 命中行自带名字:详情 header 不必等目录/简况就能显示它。
        openInstrument({
          venue,
          ticker,
          ...(market === '' ? {} : { market }),
        }, undefined, name);
      } catch {
        /* 详情面自己回答失败;搜索浮层没有第二种「打不开」的画法 */
      }
    },
  };
}

/**
 * 造内置的目录来源。
 * @param options - `fetch` 与详情面。
 * @returns 一个 `search` 打一次 `GET /dsh-invest/catalog/search` 的来源。
 */
export function createCatalogSearchProvider(
  options: CatalogSearchProviderOptions = {},
): InvestHomeSearchProvider {
  return {
    id: CATALOG_SEARCH_PROVIDER_ID,
    label: () => 'Catalog',
    async search(query, signal) {
      const text = query.trim();
      if (text === '') return [];
      const fetchImpl = options.fetch ?? globalThis.fetch;
      if (typeof fetchImpl !== 'function') throw new Error('fetch 不可用,无法搜索标的目录');
      const params = new URLSearchParams({ q: text, limit: String(CATALOG_SEARCH_LIMIT) });
      const response = await fetchImpl(`/dsh-invest/catalog/search?${params.toString()}`, {
        method: 'GET',
        signal,
        headers: { accept: 'application/json' },
      });
      // 索引还没建好是「正在准备」,不是空结果 —— 两者在界面上必须不同。
      if (response.status === 503) throw new SearchUnavailable();
      if (!response.ok) throw new Error(`搜索标的目录失败(HTTP ${response.status})`);
      const payload = asRecord(await response.json());
      const rows = payload?.['rows'];
      if (!Array.isArray(rows)) throw new Error('核心返回的目录搜索结果形状不对');
      const results: HomeSearchResult[] = [];
      for (const row of rows) {
        const record = asRecord(row);
        if (record === null) continue;
        const mapped = resultOf(record, options.openInstrument);
        if (mapped !== undefined) results.push(mapped);
      }
      /*
       * 索引可用但还在建:空结果不能断言「没有找到」—— 命中的源可能只是还没进索引。
       * 已经有行时照常返回,不打断用户。
       */
      const warming = asRecord(payload?.['warming']);
      if (results.length === 0 && warming?.['running'] === true) throw new SearchUnavailable();
      return results;
    },
  };
}

/**
 * 把首页的默认目录来源注册进 hub(兜底 order)。
 * @param hub - 注册表。
 * @param options - `fetch` 与详情面。
 * @returns 撤销函数。
 */
export function registerCatalogSearch(
  hub: InvestHomeSearchHub,
  options: CatalogSearchProviderOptions = {},
): () => void {
  return hub.register({ ...createCatalogSearchProvider(options), order: DEFAULT_SEARCH_ORDER });
}
