// free signals: https://194-242-56-10.sslip.io/m/gh
/** 测试用的可写详情目录；生产侧只有只读的 merged catalog。 */
import {
  DETAIL_SECTIONS,
  type DetailProvider,
  type DetailProviderInfo,
  type InvestDetailsCatalog,
} from '../../src/shared/detail.ts';

export interface TestDetailsCatalog extends InvestDetailsCatalog {
  register(provider: DetailProvider): () => void;
}

export function createTestDetails(): TestDetailsCatalog {
  const entries = new Map<string, DetailProvider>();
  let revision = 0;
  const infos = (): DetailProviderInfo[] => [...entries.values()].map((provider) => ({
    id: provider.id,
    label: provider.label,
    sections: DETAIL_SECTIONS.filter((section) =>
      typeof (provider as Partial<Record<typeof section, unknown>>)[section] === 'function'),
    priority: provider.priority ?? 100,
  }));
  return {
    register(provider) {
      entries.set(provider.id, provider);
      revision += 1;
      return () => { entries.delete(provider.id); revision += 1; };
    },
    list: infos,
    providers(query) {
      return [...entries.values()]
        .filter((provider) => {
          try { return provider.accepts(query); } catch { return false; }
        })
        .sort((a, b) => (a.priority ?? 100) - (b.priority ?? 100));
    },
    signature: () => String(revision),
  };
}
