// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * `/dsh-invest/provider-status` 的双半共享形状。
 *
 * 回答的是「这个包现在在运行什么、配好了没有」——不是「它有没有被启用」。
 * 一个被停用的 provider 不会注册任何 venue 或配置后端，所以它根本不出现在
 * 列表里；把「不在列表里」读成「已停用 / 未加载」是唯一诚实的解释。
 *
 * @module dsh-invest/shared/provider-status
 */

/** 按 venue 计的「在用」次数。 */
export interface ProviderUsageCounts {
  /** venue → 图库文档里引用它的张数。 */
  readonly charts: Readonly<Record<string, number>>;
  /** venue → 自选条目里引用它的条数。 */
  readonly watchlist: Readonly<Record<string, number>>;
}

/** 一个包最近一次成功/失败（按 venue 取最值）。 */
export interface ProviderHealth {
  /** 最近一次成功的时间（epoch ms）。 */
  readonly lastSuccess?: number;
  /** 最近一次失败；`venue` 是哪个源失败了。 */
  readonly lastError?: {
    readonly at: number;
    readonly message: string;
    readonly venue: string;
  };
}

/** 一个 provider 包的运行归属。 */
export interface ProviderStatusEntry {
  /** 提供它的 npm 包名（manifest 的 `plugin` 或配置后端的 `plugin`）。 */
  readonly package: string;
  /** 它注册的 venue / detail id。 */
  readonly venues: readonly string[];
  /** 它注册的配置后端 id。 */
  readonly configs: readonly string[];
  /** 它注册的 dataset id（榜单/快照这类没有 venue 的源）。 */
  readonly datasets: readonly string[];
  /** 至少一个配置项已配置（没有配置项的包为 false）。 */
  readonly configured: boolean;
  /** 有配置项、且全部接受写入。 */
  readonly writable: boolean;
  /** 图库与自选里引用它的条数（按 venue 汇总）。 */
  readonly inUse: {
    readonly charts: number;
    readonly watchlist: number;
  };
  /** 最近一次读上游的成功/失败；没有记录时缺席。 */
  readonly health?: ProviderHealth;
}

/** 一次状态读取的结果。 */
export interface ProviderStatusList {
  /** 配置注册表的 revision；只用于诊断。 */
  readonly revision: number;
  readonly providers: readonly ProviderStatusEntry[];
  /** 读某个配置后端失败的原因；一个失败不带走整张表。 */
  readonly errors: readonly { readonly id: string; readonly message: string }[];
}
