// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 详情 section 与场景选择的接缝。
 *
 * 详情 provider 不是通过 `provideSceneBinding` 自荐的：它们本来就是 manifest 的
 * `detail` 切面，`accepts(query)` 已经回答了「这个标的归不归我」。所以这里把
 * 「按 priority 排好的候选」交给仲裁器重排/记账，再按顺序回退；不新增注册面。
 *
 * `profile` 是合并式 section（多源段落拼接），不参与「选一个」；`live` 是推送，
 * 也不在这里。两者保持原行为。
 *
 * @module dsh-invest/host/detail/selection
 */

import type { DetailProvider, DetailSection, DetailSelectionRef } from '../../shared/detail.ts';
import type { SceneSample } from '../../shared/invest/scene.ts';
import type { ScenePlane, SceneSourceInput } from '../invest/scenes/arbiter.ts';

/** core-owned 详情场景的版本；section 载荷形状变化时 +1。 */
export const DETAIL_SCENE_VERSION = 1;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * 详情载荷的基本形状校验。
 *
 * 详情 provider 的返回值是 `unknown`；没有这一层，`{ok:true,data:{}}` 也会被当成功
 * 并缓存。只查**渲染必需**的字段，不复制 provider 的完整模型：字段更细的错误由面板
 * 的渲染兜底，这里只拦「整份不像 NewsFeed/DepthSnapshot」的载荷。
 * @param section - 详情 section。
 * @param data - provider 返回的 data。
 * @returns `true` 或一句话说明。
 */
export function validateDetailPayload(section: DetailSection, data: unknown): true | string {
  if (section === 'profile') return true;
  if (!isRecord(data)) return '载荷不是对象';
  if (section === 'news' || section === 'announcements') {
    if (!Array.isArray(data['items'])) return 'items 不是数组';
    for (const item of data['items']) {
      if (!isRecord(item)) return 'items 的元素不是对象';
      if (typeof item['id'] !== 'string' || item['id'].trim() === '') return 'item.id 不是非空字符串';
      if (typeof item['title'] !== 'string' || item['title'].trim() === '') return 'item.title 不是非空字符串';
      if (typeof item['source'] !== 'string' || item['source'].trim() === '') return 'item.source 不是非空字符串';
      if (typeof item['publishedAt'] !== 'number' || !Number.isFinite(item['publishedAt'])) {
        return 'item.publishedAt 不是有限数';
      }
    }
    return true;
  }
  return true;
}

/** 参与「选一个」的 section 的展示名；profile 是合并式，不在场景里。 */
const SECTION_LABEL: Readonly<Record<'news' | 'announcements', { zh: string; en: string }>> = {
  news: { zh: '资讯', en: 'News' },
  announcements: { zh: '公告', en: 'Announcements' },
};

/**
 * 一次详情读取落在哪个平面。
 *
 * 候选自报优先（`planeOf` 能按 ticker 分出 A 股/ETF、现货/永续），声明了单一
 * 平面的源直接用它；都没有时返回 undefined，调用方回落到未分平面的旧 id。
 * @param providers - 这次读的候选（已按 accepts 过滤）。
 * @param query - venue / ticker。
 * @returns 平面键，如 `stock:cn`；未知时 undefined。
 */
export function detailPlaneOf(
  providers: readonly DetailProvider[],
  query: DetailSelectionRef,
): string | undefined {
  for (const provider of providers) {
    let plane: string | undefined;
    try {
      plane = provider.planeOf?.(query);
    } catch {
      // 平面解析是纯函数，但 provider 是别人写的：未知按「不分面」处理。
      plane = undefined;
    }
    if (typeof plane === 'string' && plane.trim() !== '') return plane.trim();
    const declared = provider.planes;
    if (declared?.length === 1) return declared[0];
  }
  return undefined;
}

/**
 * 三个「选一个」的 section 的场景身份；profile 返回 undefined。
 * @param section - 详情 section。
 * @param plane - 平面键；缺省 = 未分平面（`detail:<section>`，旧 provider 的落点）。
 * @returns 场景身份。
 */
export function detailSceneOf(section: DetailSection, plane?: string): ScenePlane | undefined {
  if (section === 'profile') return undefined;
  const base = SECTION_LABEL[section];
  const key = plane?.trim();
  const suffix = key === undefined || key === '' ? '' : ` · ${key}`;
  return {
    id: suffix === '' ? `detail:${section}` : `detail:${section}:${key}`,
    version: DETAIL_SCENE_VERSION,
    title: { zh: `${base.zh}${suffix}`, en: `${base.en}${suffix}` },
    validate: (data) => validateDetailPayload(section, data),
  };
}

/** 服务只需要仲裁器的这三件事；测试可以只给这三件。 */
export interface DetailSelection {
  order(
    plane: ScenePlane,
    sources: readonly SceneSourceInput[],
    options: { readonly topic: string; readonly workspace?: string },
  ): readonly string[];
  /** 手动指定的候选；有它时不再补其余候选（pin 排他）。 */
  pinned?(plane: ScenePlane, workspace?: string): string | undefined;
  record(plane: ScenePlane, source: string, sample: SceneSample, retryAfterMs?: number): void;
  setIncumbent(topic: string, source: string, at?: number): void;
  failover?(scene: string, from: string, to: string, code: string): void;
}

/**
 * 按场景重排候选；没有仲裁器或 section 不参与时保持原顺序。
 * @param section - 详情 section。
 * @param providers - 已按 priority 排好的候选。
 * @param selection - 仲裁器；缺省时不改顺序。
 * @param options - topic 与工作区。
 * @returns 重排后的候选（只含原对象）。
 */
export function orderDetailProviders(
  section: DetailSection,
  plane: string | undefined,
  providers: readonly DetailProvider[],
  selection: DetailSelection | undefined,
  options: { readonly topic: string; readonly workspace?: string },
): readonly DetailProvider[] {
  const scene = detailSceneOf(section, plane);
  if (scene === undefined || selection === undefined || providers.length < 2) return providers;
  const byId = new Map(providers.map((provider) => [provider.id, provider]));
  const sources = providers.map((provider, order) => ({ source: provider.id, order }));
  const ordered = selection.order(scene, sources, options);
  const result: DetailProvider[] = [];
  for (const id of ordered) {
    const provider = byId.get(id);
    if (provider !== undefined && !result.includes(provider)) result.push(provider);
  }
  // 手动指定是排他的：冷却中 order 为空，这就是「不换源」的表达。
  if (selection.pinned?.(scene, options.workspace) !== undefined) return result;
  // 仲裁器只返回它认识的候选；没返回的（理论上不会）不丢，按原顺序补在后面。
  for (const provider of providers) {
    if (!result.includes(provider)) result.push(provider);
  }
  return result;
}

/** 记一次详情上游尝试。 */
export function noteDetailAttempt(
  section: DetailSection,
  plane: string | undefined,
  providerId: string,
  sample: SceneSample,
  selection: DetailSelection | undefined,
  retryAfterMs?: number,
): void {
  const scene = detailSceneOf(section, plane);
  if (scene === undefined || selection === undefined) return;
  selection.record(scene, providerId, sample, retryAfterMs);
}

/** 成功后的订阅现任。 */
export function noteDetailIncumbent(
  topic: string,
  providerId: string,
  selection: DetailSelection | undefined,
): void {
  selection?.setIncumbent(topic, providerId);
}
