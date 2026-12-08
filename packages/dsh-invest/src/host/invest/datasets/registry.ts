/**
 * dataset provider 注册表。
 *
 * 与 venue 注册表同一套纪律（同 id 抛错、disposer 身份检查、订阅逐个隔离），但多了
 * 两件 dataset 特有的事，所以不复用 `createRegistry` 薄薄包一层就够了：
 *
 * 1. **批量注册必须全有或全无。** `provideMany` 先校验整批再提交 —— 半批提交的表现
 *    是「插件加载失败，但有一半 dataset 出现在 `/datasets` 里」，排查时看不出哪半是
 *    真的。校验项包括 id 形状与 `control` 的取值：`control` 在类型上是字面量 `true`，
 *    运行期写成 `false` 会被静默当成数据源（于是多出 5s 地板与读缓存），那正是最难
 *    发现的一类插件错误。
 * 2. **`info()` 是出站形状，必须已经取过下限。** `minIntervalMs` 对数据源 clamp 到
 *    {@link DATASET_FLOOR_MS}，对 `control` 恒为 0。核心只做一次这个决定，hub 与
 *    浏览器都读它，不各自再算一遍。
 *
 * @module dsh-invest/host/invest/datasets/registry
 */

import { describeError } from '../../../shared/errors.ts';
import {
  DATASET_FLOOR_MS,
  isDatasetId,
  type DatasetInfo,
  type DatasetProvider,
} from '../../../shared/invest/dataset.ts';
import { assertVersionDeclaration, declaredVersions, toJsonSchema } from './schema.ts';
import type { DataColumn } from '../../../shared/mux/wire.ts';

/** 注册表构造参数。 */
export interface DatasetRegistryOptions {
  /** 诊断出口。**不写 console**：核心的日志面由调用方注入。 */
  readonly warn?: (message: string) => void;
}

/** dataset provider 注册表。 */
export interface DatasetRegistry {
  /**
   * 注册一个 provider。
   * @param provider - provider。
   * @returns 撤销函数；幂等，且只在「现在挂着的还是这一项」时才删。
   */
  provide(provider: DatasetProvider): () => void;
  /**
   * 批量注册；整批校验通过才提交。
   * @param providers - 一批 provider。
   * @returns 撤销整批的撤销函数（同样按身份检查，不误删后来者）。
   */
  provideMany(providers: readonly DatasetProvider[]): () => void;
  /** 按 id 取 provider。 */
  get(id: string): DatasetProvider | undefined;
  /** 全部 provider（注册顺序 = 页面目录顺序）。 */
  list(): readonly DatasetProvider[];
  /** 出站信息（下限已取过）。 */
  info(): readonly DatasetInfo[];
  /** 订阅注册变化。 */
  subscribe(listener: () => void): () => void;
  /** 清空并通知一次；之后的 disposer 调用是无害的。 */
  dispose(): void;
}

/**
 * 数据源的最小刷新间隔。
 *
 * `control` 恒为 0（布局这类数据由它自己的写路径驱动）；其余一律不低于
 * {@link DATASET_FLOOR_MS}。声明成非有限数或负数属于坏声明，按缺省处理 ——
 * 别把 `NaN` 传进定时器（`setTimeout(NaN)` 会退化成 0ms 热循环）。
 * @param provider - 只看 `control` 与 `minIntervalMs`。
 * @returns 毫秒。
 */
export function datasetMinIntervalMs(
  provider: Pick<DatasetProvider, 'control' | 'minIntervalMs' | 'minIntervalOf'>,
  params?: Readonly<Record<string, unknown>>,
): number {
  if (provider.control === true) return 0;
  let declared: number | undefined;
  if (params !== undefined) {
    try { declared = provider.minIntervalOf?.(params); } catch { declared = undefined; }
  }
  return floorOf(false, declared ?? provider.minIntervalMs);
}

/**
 * 读缓存 TTL。
 *
 * 规则与 {@link datasetMinIntervalMs} 相同（`control` 为 0，其余 ≥5s），但它是
 * **reader 的**输入而不是出站形状的一部分 —— 单独导出，读路径与注册表就不会各维护
 * 一份 clamp。
 * @param provider - 只看 `control` 与 `cacheTtlMs`。
 * @returns 毫秒。
 */
export function datasetCacheTtlMs(
  provider: Pick<DatasetProvider, 'control' | 'cacheTtlMs'>,
): number {
  return floorOf(provider.control, provider.cacheTtlMs);
}

/**
 * 取过下限的间隔。
 * @param control - provider 的 `control` 标记。
 * @param declared - provider 声明的值。
 * @returns 毫秒。
 */
function floorOf(control: boolean | undefined, declared: number | undefined): number {
  if (control === true) return 0;
  if (declared === undefined || !Number.isFinite(declared) || declared < 0) {
    return DATASET_FLOOR_MS;
  }
  return Math.max(DATASET_FLOOR_MS, declared);
}

/**
 * 造一个 dataset 注册表。
 * @param options - 构造参数。
 * @returns 注册表。
 */
export function createDatasetRegistry(options: DatasetRegistryOptions = {}): DatasetRegistry {
  const warn = options.warn ?? ((): void => {});
  const entries = new Map<string, DatasetProvider>();
  const listeners = new Set<() => void>();

  const notify = (): void => {
    // 先复制再遍历：listener 在通知过程中注销自己（极常见）不该让迭代跳过别人；
    // 单个 listener 抛错也不许把整次通知带走（注册表是对外开放的面）。
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch (error) {
        warn(`dataset: 订阅者抛错,已隔离(${describeError(error)})`);
      }
    }
  };

  /** 校验单个 provider 的运行期形状。类型只在编译期，子插件给的是运行期值。 */
  const assertProvider = (provider: DatasetProvider): void => {
    if (typeof provider !== 'object' || provider === null) {
      throw new TypeError('dataset: provider 必须是对象');
    }
    if (!isDatasetId(provider.id)) {
      throw new Error(`dataset: id '${String(provider.id)}' 不是 <plugin>:<local> 的形状`);
    }
    if (typeof provider.read !== 'function') {
      throw new Error(`dataset: '${provider.id}' 缺少 read 函数`);
    }
    const control: unknown = provider.control;
    if (control !== undefined && control !== true) {
      throw new Error(`dataset: '${provider.id}' 的 control 只能是 true（收到 ${String(control)}）`);
    }
    if (provider.plugin !== undefined && (typeof provider.plugin !== 'string' || provider.plugin.trim() === '')) {
      throw new Error(`dataset: '${provider.id}' 的 plugin 必须是非空包名`);
    }
    const localized = (field: string, value: unknown): void => {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new Error(`dataset: '${provider.id}' 的 ${field} 必须是双语对象`);
      }
      for (const locale of ['zh', 'en'] as const) {
        const text = (value as Record<string, unknown>)[locale];
        if (typeof text !== 'string' || text.trim() === '') {
          throw new Error(`dataset: '${provider.id}' 的 ${field}.${locale} 必须是非空字符串`);
        }
      }
    };
    localized('title', provider.title);
    if (provider.description !== undefined) localized('description', provider.description);
    if (provider.delivery !== undefined && provider.delivery !== 'latest' && provider.delivery !== 'journal') {
      throw new Error(`dataset: '${provider.id}' 的 delivery 只能是 latest 或 journal`);
    }
    // 版本声明：current 必须自洽，声明了旧版本就必须能投影（见 schema.ts）。
    assertVersionDeclaration(provider);
  };

  /**
   * 批量注册的实现；`provide` 只是它的一元特例。
   * @param batch - 一批 provider。
   * @returns 撤销整批的函数。
   */
  const provideMany = (batch: readonly DatasetProvider[]): (() => void) => {
    const staged: DatasetProvider[] = [];
    const stagedIds = new Set<string>();
    for (const provider of batch) {
      assertProvider(provider);
      // 批内重复与批外重复分开报：前者是调用方拼错了列表，后者是插件重复加载。
      if (stagedIds.has(provider.id)) {
        throw new Error(`dataset: id '${provider.id}' 在这一批里出现了两次`);
      }
      if (entries.has(provider.id)) {
        throw new Error(`dataset: id '${provider.id}' 已经注册过了`);
      }
      stagedIds.add(provider.id);
      staged.push(provider);
    }
    // 到这里整批都合法：提交阶段不会再抛，所以不存在「提交了一半」的窗口。
    for (const provider of staged) entries.set(provider.id, provider);
    if (staged.length > 0) notify();

    return (): void => {
      let removed = false;
      for (const provider of staged) {
        if (entries.get(provider.id) !== provider) continue;
        entries.delete(provider.id);
        removed = true;
      }
      if (removed) notify();
    };
  };

  const infoOf = (provider: DatasetProvider): DatasetInfo => {
    const { current, versions } = declaredVersions(provider);
    const schemas: Record<number, unknown> = {};
    const columns: Record<number, readonly DataColumn[]> = {};
    let anySchema = false;
    for (const [key, declaration] of Object.entries(versions)) {
      const version = Number(key);
      const json = toJsonSchema(declaration.schema);
      if (json !== undefined) {
        schemas[version] = json;
        anySchema = true;
      }
      if (declaration.columns !== undefined) columns[version] = declaration.columns;
    }
    return {
      id: provider.id,
      current,
      versions: Object.keys(versions).map(Number).sort((a, b) => a - b),
      schemas: anySchema ? schemas : 'opaque',
      ...(Object.keys(columns).length === 0 ? {} : { columns }),
      ...(provider.plugin === undefined ? {} : { plugin: provider.plugin }),
      title: provider.title,
      control: provider.control === true,
      delivery: provider.delivery === 'journal' ? 'journal' : 'latest',
      minIntervalMs: datasetMinIntervalMs(provider),
      hasSubscribe: typeof provider.subscribe === 'function',
      // 可选字段只在有值时出现：info() 会直接出站，别把 undefined 塞进 JSON。
      ...(provider.description === undefined ? {} : { description: provider.description }),
      ...(provider.params === undefined ? {} : { params: provider.params }),
    };
  };

  return {
    provide: (provider) => provideMany([provider]),
    provideMany,
    get: (id) => entries.get(id),
    list: () => [...entries.values()],
    info: () => [...entries.values()].map(infoOf),
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose() {
      if (entries.size === 0) return;
      entries.clear();
      notify();
    },
  };
}
