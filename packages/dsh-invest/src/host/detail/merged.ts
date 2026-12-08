/**
 * 详情 provider 的只读合并视图（全部来自 manifest 的 detail 切面）。
 *
 * 没有直接注册表；providers 每次读时现取，因此 replace/dispose 立刻可见。
 *
 * @module dsh-invest/host/detail/merged
 */

import {
  DETAIL_SECTIONS,
  type DetailProvider,
  type DetailProviderInfo,
  type DetailQuery,
  type InvestDetailsCatalog,
} from '../../shared/detail.ts';

/** 构造参数。 */
export interface MergedDetailOptions {
  /** manifest 投影的 provider（每次读时现取）。 */
  readonly providers: () => readonly DetailProvider[];
  /** 注册面版本号；replace 同 id 时签名也要变。 */
  readonly revision?: () => number;
}

/** 一个 provider 的 wire 投影。 */
function infoOf(provider: DetailProvider): DetailProviderInfo {
  return {
    id: provider.id,
    label: provider.label,
    sections: DETAIL_SECTIONS.filter((section) =>
      typeof (provider as Partial<Record<typeof section, unknown>>)[section] === 'function'),
    priority: provider.priority ?? 100,
    ...(provider.planes === undefined ? {} : { planes: [...provider.planes] }),
  };
}

/**
 * 造合并详情目录。
 * @param options - manifest 投影。
 * @returns 只读目录。
 */
export function createMergedDetailRegistry(options: MergedDetailOptions): InvestDetailsCatalog {
  const { providers, revision } = options;

  /** manifest 侧的 provider；同 id 直接报错，避免静默覆盖。 */
  const extras = (): readonly DetailProvider[] => {
    const list = providers();
    const seen = new Set<string>();
    for (const provider of list) {
      if (seen.has(provider.id)) {
        throw new Error(`详情 provider id '${provider.id}' 在 manifest 投影里重复`);
      }
      seen.add(provider.id);
    }
    return list;
  };

  return {
    list() {
      return extras().map(infoOf);
    },

    providers(query) {
      const accepted: Array<{ provider: DetailProvider; index: number }> = [];
      extras().forEach((provider, index) => {
        try {
          if (provider.accepts(query)) accepted.push({ provider, index });
        } catch {
          // accepts 抛错按不认处理；没有 provider 时也不该让面板崩掉。
        }
      });
      accepted.sort((a, b) => {
        const priority = (a.provider.priority ?? 100) - (b.provider.priority ?? 100);
        return priority !== 0 ? priority : a.index - b.index;
      });
      return accepted.map((candidate) => candidate.provider);
    },

    signature() {
      return `${revision?.() ?? 0}:${extras().map((provider) => provider.id).join(',')}`;
    },
  };
}
