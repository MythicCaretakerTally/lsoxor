/**
 * 图库的双半共享类型。
 *
 * 放在 shared 而不是 host：客户端的标签条要渲染这些摘要，而 host 侧类型带着
 * `node:fs` 的依赖 —— 让浏览器半 import host 会把文件系统拖进 bundle。
 *
 * @module dsh-invest/shared/charts
 */

import type { ChartInstrument } from './document.ts';
import { velaSymbolOf } from './invest/identity.ts';

/** 列表里一张图的摘要。`broken` 的图也必须在列表里（否则用户看不见也删不掉）。 */
export interface ChartSummary {
  slug: string;
  /**
   * 展示名。用户起过名字就是那个名字，否则是标的的名字（目录给的）或 ticker；
   * **同名已去重**（第二张起加序号，如 `BTCUSDT 2`，见 host/charts 的
   * `uniqueDisplayNames`）。序号只活在列表里，不写进 `chart.json`。
   */
  name: string;
  /**
   * 这个名字是用户起的吗。`false` 表示显示名自动跟随标的（文档里的 `name` 为空）；
   * 改名输入框据此决定预填名字还是留空。缺席按「用户起的名字」处理。
   */
  named?: boolean;
  /** 结构化标的；坏图读不出文档时缺席。 */
  instrument?: ChartInstrument;
  timeframe: string;
  revision: number;
  /** `chart.json` 的 mtime（epoch ms）；读不到时 0。 */
  updatedAt: number;
  /**
   * 文件的创建时间（epoch ms）；读不到或文件系统不提供 birthtime 时等于
   * `updatedAt`。客户端按「创建日期」排序用它。
   */
  createdAt?: number;
  source: 'file' | 'backup' | 'default';
  /** 这份文件读不出来时的可读原因。 */
  broken?: string;
}

/** 云端布局的能力开关。v1 全关，接上服务后由 Host 报告。 */
export interface ChartCapabilities {
  /** 「探索布局」：浏览/导入别人发布的工作区。 */
  explore: boolean;
  /** 「发布当前工作区」：把自己的布局发布到云端。 */
  publish: boolean;
}

/** 一次列表的结果。`charts` 是整个工作区的图库；`open`/`active` 是请求方 agent session 的 tablist。 */
export interface ChartsList {
  charts: ChartSummary[];
  open: string[];
  active: string | null;
  /**
   * 云端能力。缺席按「全关」处理 —— 老 Host 没这个字段时界面也不该冒出点了没反应的
   * 云端入口（这正是「以后实现了云端服务后再显示」的开关）。
   */
  capabilities?: ChartCapabilities;
}

/** 一个 agent session 的标签页状态：开着哪些、当前是哪个（HTTP 响应形状）。 */
export interface ChartIndex {
  schemaVersion: 1;
  open: string[];
  active: string | null;
}

/**
 * 摘要的展示标签：有结构时按 `venue:ticker` 显示，坏图退回 slug。
 * @param chart - 列表摘要。
 * @returns 展示标签。
 */
export function chartLabelOf(chart: Pick<ChartSummary, 'slug' | 'instrument'>): string {
  return chart.instrument === undefined ? chart.slug : velaSymbolOf(chart.instrument);
}

/**
 * 「打开着的」图：按 `open` 的顺序取列表里真实存在的摘要。
 *
 * 标签条、布局菜单与导航浮层共用这一条，避免三处各自过滤后个数对不上：
 * 磁盘上一份图不等于被打开的一个 tab，`open` 才是 tab 的集合。
 * @param list - 一次图库列表。
 * @returns 只含打开着的图，顺序即 tab 顺序。
 */
export function openedCharts(list: Pick<ChartsList, 'charts' | 'open'>): ChartSummary[] {
  const bySlug = new Map(list.charts.map((chart) => [chart.slug, chart]));
  return list.open.flatMap((slug) => {
    const chart = bySlug.get(slug);
    return chart === undefined ? [] : [chart];
  });
}
