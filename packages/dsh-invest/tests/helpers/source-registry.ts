// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/** 测试用的可写源表；生产侧只有只读投影。 */
import type { InvestSourcesRegistry } from '../../src/host/sources/contracts.ts';
import type { PluginSourceInfo } from '../../src/shared/sources.ts';
import type { Venue } from '../../src/host/feed/venues.ts';

/** 测试里注册的一条源：展示描述 + 取数 venue。 */
export interface TestSource {
  readonly descriptor: Omit<PluginSourceInfo, 'venue'>;
  readonly venue?: Venue;
}

export interface TestSourcesRegistry extends InvestSourcesRegistry {
  register(source: TestSource): () => void;
  signature(): string;
}

/** 与本包 `sourceInfoOf` 的 wire 投影同形；测试只关心 id/label 与 venue。 */
function infoOf(source: TestSource): PluginSourceInfo {
  return { ...source.descriptor, ...(source.venue === undefined ? {} : { venue: source.venue }) } as PluginSourceInfo;
}

export function createTestSources(): TestSourcesRegistry {
  const entries = new Map<string, TestSource>();
  let revision = 0;
  return {
    register(source) {
      const id = source.descriptor.id.trim();
      if (entries.has(id)) throw new Error(`数据源 ${id} 已经注册`);
      entries.set(id, source);
      revision += 1;
      return () => {
        if (entries.get(id) !== source) return;
        entries.delete(id);
        revision += 1;
      };
    },
    list(): readonly PluginSourceInfo[] {
      return [...entries.values()].map(infoOf);
    },
    source(id: string): PluginSourceInfo | undefined {
      const found = entries.get(id);
      return found === undefined ? undefined : infoOf(found);
    },
    venues(): readonly Venue[] {
      return [...entries.values()].flatMap((one) => one.venue === undefined ? [] : [one.venue]);
    },
    signature: () => String(revision),
  };
}
