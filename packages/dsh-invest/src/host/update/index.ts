// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 「检查插件更新」的宿主实现:问 DSH 插件管理器要答案。
 *
 * ## 为什么不再查 GitHub
 *
 * 用户装的是 npm 上的 **bundle**(实际是 `dsh-invest-workbench`),而 GitHub 的
 * release/tag 与 npm 的已发布版本是两条独立的事实;再加上核心与 bundle 版本号
 * 不同,拿 tag 去比核心版本会给出一个既不是「装了什么」也不是「能装什么」的数字。
 * 所以唯一真源是 `ctx.pluginManager`:`listBundles()` 回答「哪个已装 bundle 提供
 * 投资首页」,`listVersions()` 回答「有哪些更新的版本、当前 DSH 接不接受」。
 *
 * ## 缓存
 *
 * 自动检查一天一次:命中缓存时**仍然读一次 `listBundles()`**(纯本地,便宜),
 * 用包名+已装版本做缓存键 —— 更新完(或别处装完)那一刻缓存就自然失效,
 * 不会在界面上留下一个已经装好的「新版本」。
 *
 * 失败也缓存(`error` 是临时结论):一天内不再打扰 registry 与 pnpm。
 *
 * @module dsh-invest/host/update
 */

import { describeError } from '../../shared/errors.ts';
import {
  DEFAULT_UPDATE_CHANNEL,
  UPDATE_CHECK_TTL_MS,
  pickUpdateTarget,
  type InvestUpdateBundle,
  type InvestUpdateCheck,
  type InvestUpdateSnapshot,
  type InvestUpdateTitle,
  type InvestUpdateVersion,
  type UpdateChannel,
} from '../../shared/update.ts';

/** 提供投资首页的模块名:用它反查是哪个已装 bundle 在提供这个页面。 */
export const HOME_MODULE = 'dsh-invest-home';

/** 多个 bundle 都提供首页时的优先级(真实用户是第一个;后两个是开发/手工装)。 */
export const BUNDLE_PRIORITY: readonly string[] = ['dsh-invest-workbench', 'dsh-invest', 'dsh-invest-home'];

/** 检查服务的构造参数。 */
export interface InvestUpdateServiceOptions {
  /** 取 DSH 插件管理器服务;晚到/缺席都返回 undefined。 */
  readonly manager: () => unknown;
  /** 当前发布通道;**每次检查时现读**(偏好是 volatile,改了不重挂)。 */
  readonly channel?: () => UpdateChannel;
  /** 时钟(测试)。 */
  readonly now?: () => number;
  /** 缓存时长(测试);默认一天。 */
  readonly ttlMs?: number;
  /** 诊断出口;没有就静默。 */
  readonly warn?: (message: string) => void;
}

/** 对外只暴露一个方法:检查(可强制绕过缓存)。 */
export interface InvestUpdateService {
  /**
   * @param options - `force` 跳过 24h 缓存(手动检查)。
   * @returns 一次语义结论 + 检查时刻。
   */
  check(options?: { readonly force?: boolean }): Promise<InvestUpdateSnapshot>;
}

/** 本模块认识的 bundle 字段(其余一概不读)。 */
interface BundleLike {
  readonly name: string;
  readonly installed: string;
  readonly update?: 'registry' | 'git';
  readonly source?: string;
  readonly title?: InvestUpdateTitle;
  readonly enabled: boolean;
}

/** 一个值的普通对象视图。 */
function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
}

/** 非空字符串。 */
function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

/** `meta.title` 折成可下发的标题:字符串或语言表,其余丢掉。 */
function titleOf(meta: unknown): InvestUpdateTitle | undefined {
  const title = asRecord(meta)?.['title'];
  if (typeof title === 'string') return textOf(title);
  const record = asRecord(title);
  if (record === undefined) return undefined;
  const entries = Object.entries(record)
    .filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1].trim() !== '');
  return entries.length === 0 ? undefined : Object.fromEntries(entries);
}

/** 一个 bundle 声明的行的模块名。 */
function modulesOf(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const names: string[] = [];
  for (const row of value) {
    const name = textOf(asRecord(row)?.['moduleName']);
    if (name !== undefined) names.push(name);
  }
  return names;
}

/** 把 `listBundles()` 的一项折成 {@link BundleLike};不认识的形状返回 undefined。 */
function bundleOf(value: unknown): BundleLike | undefined {
  const record = asRecord(value);
  if (record === undefined) return undefined;
  const name = textOf(record['name']);
  const installed = textOf(record['version']);
  // `installed` 是 profile 声明;只在磁盘上存在、没被 profile 依赖的副本不能更新。
  if (name === undefined || installed === undefined || record['installed'] !== true) return undefined;
  const update = record['update'] === 'registry' || record['update'] === 'git' ? record['update'] : undefined;
  const source = textOf(record['source']);
  const title = titleOf(record['meta']);
  return {
    name,
    installed,
    ...(update === undefined ? {} : { update }),
    ...(source === undefined ? {} : { source }),
    ...(title === undefined ? {} : { title }),
    enabled: record['enabled'] !== false,
  };
}

/** 优先级序号;不认识的名字排在后面。 */
function priorityOf(name: string): number {
  const index = BUNDLE_PRIORITY.indexOf(name);
  return index === -1 ? BUNDLE_PRIORITY.length : index;
}

/**
 * 从 `listBundles()` 的结果里挑出「提供投资首页」的那个已装 bundle。
 *
 * 判据是 patch 行里的模块名而不是包名:首页将来也可能被折进别的组合包。
 * 同一份首页被两个 bundle 提供时(workbench + 单独装的核心),按
 * {@link BUNDLE_PRIORITY} 取更完整的那个;`enabled` 只用来在同优先级里挑。
 *
 * @param bundles - `listBundles()` 的原始结果。
 * @returns 命中的 bundle,或 undefined。
 */
export function pickInvestBundle(bundles: readonly unknown[]): BundleLike | undefined {
  const candidates = bundles
    .map((value) => ({ bundle: bundleOf(value), modules: modulesOf(asRecord(value)?.['rows']) }))
    .filter((entry): entry is { bundle: BundleLike; modules: string[] } =>
      entry.bundle !== undefined && entry.modules.includes(HOME_MODULE))
    .map((entry) => entry.bundle);
  if (candidates.length === 0) return undefined;
  return candidates.sort((left, right) => {
    const priority = priorityOf(left.name) - priorityOf(right.name);
    if (priority !== 0) return priority;
    return Number(right.enabled) - Number(left.enabled);
  })[0];
}

/** `listVersions()` 的解析结果。 */
type VersionsResult =
  | { readonly status: 'listed'; readonly versions: readonly InvestUpdateVersion[] }
  | { readonly status: 'refused'; readonly problem: string; readonly reason: string }
  | undefined;

/** 一个版本项;只留下挑选用得上的字段。 */
function versionOf(value: unknown): InvestUpdateVersion | undefined {
  const record = asRecord(value);
  const version = textOf(record?.['version']);
  if (record === undefined || version === undefined) return undefined;
  const deprecated = textOf(record['deprecated']);
  const incompatibleRecord = asRecord(record['incompatible']);
  const requirements = asRecord(incompatibleRecord?.['requirements']);
  const incompatible = incompatibleRecord === undefined
    ? undefined
    : {
      ...(textOf(incompatibleRecord['runtimeVersion']) === undefined
        ? {}
        : { runtimeVersion: textOf(incompatibleRecord['runtimeVersion']) }),
      ...(requirements === undefined
        ? {}
        : {
          requirements: Object.fromEntries(
            Object.entries(requirements).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
          ),
        }),
    };
  // 通道归属只看 dist-tag。缺失/畸形一律折成空表:没有 tag 的版本不属于任何通道。
  const tags = Array.isArray(record['tags'])
    ? record['tags'].filter((tag): tag is string => typeof tag === 'string' && tag.trim() !== '')
    : [];
  return {
    version,
    prerelease: record['prerelease'] === true,
    tags,
    bundle: record['bundle'] === true,
    ...(deprecated === undefined ? {} : { deprecated }),
    ...(incompatible === undefined ? {} : { incompatible }),
  };
}

/** 解析 `listVersions()`;形状不认识时 undefined。 */
function versionsOf(value: unknown): VersionsResult {
  const record = asRecord(value);
  if (record === undefined) return undefined;
  if (record['status'] === 'refused') {
    return {
      status: 'refused',
      problem: textOf(record['problem']) ?? 'unknown',
      reason: textOf(record['reason']) ?? '',
    };
  }
  if (record['status'] !== 'listed' || !Array.isArray(record['versions'])) return undefined;
  const versions: InvestUpdateVersion[] = [];
  for (const item of record['versions']) {
    const version = versionOf(item);
    if (version !== undefined) versions.push(version);
  }
  return { status: 'listed', versions };
}

/** 把异常折成可读的 `error` 结论。 */
function errorCheckOf(error: unknown): InvestUpdateCheck {
  const message = describeError(error);
  const missingPnpm = /\bpnpm\b/i.test(message) && /(ENOENT|not found|cannot find|missing|无法找到)/i.test(message);
  return { state: 'error', code: missingPnpm ? 'pnpm-missing' : 'unknown', message };
}

/** 管理器上本模块真正用到的两个方法。 */
interface ManagerLike {
  listBundles(): Promise<unknown>;
  listVersions?(name: string): Promise<unknown>;
}

/** 把服务折成 {@link ManagerLike};形状不符当没有。 */
function managerOf(value: unknown): ManagerLike | undefined {
  const record = asRecord(value);
  if (record === undefined || typeof record['listBundles'] !== 'function') return undefined;
  return record as unknown as ManagerLike;
}

/**
 * 造一个检查服务。
 * @param options - 见 {@link InvestUpdateServiceOptions}。
 * @returns 检查入口。
 */
export function createInvestUpdateService(options: InvestUpdateServiceOptions): InvestUpdateService {
  const now = options.now ?? (() => Date.now());
  const ttl = options.ttlMs ?? UPDATE_CHECK_TTL_MS;
  const warn = options.warn ?? (() => { /* 没有诊断出口时静默 */ });
  let cache: { key: string; snapshot: InvestUpdateSnapshot } | undefined;
  let inflight: Promise<InvestUpdateSnapshot> | undefined;

  /** 记一份缓存;`unavailable` 也记 —— 否则一天里每次开页面都要摸一遍管理器。 */
  const remember = (key: string, snapshot: InvestUpdateSnapshot): InvestUpdateSnapshot => {
    cache = { key, snapshot };
    return snapshot;
  };

    /** 一次真正要问管理器的检查。 */
  const run = async (force: boolean): Promise<InvestUpdateSnapshot> => {
    // 通道每次现读:偏好是 volatile,切换后下一次检查必须用新通道,缓存键也随它变。
    const channel = options.channel?.() ?? DEFAULT_UPDATE_CHANNEL;
    /** 一份结论 + 产生它的通道。 */
    const snapshot = (check: InvestUpdateCheck, cached = false, at = now()): InvestUpdateSnapshot =>
      ({ check, channel, checkedAt: at, cached });
    const manager = managerOf(options.manager());
    if (manager === undefined) {
      return snapshot({ state: 'unavailable', reason: 'host' });
    }
    let bundles: readonly unknown[];
    try {
      const listed = await manager.listBundles();
      bundles = Array.isArray(listed) ? listed : [];
    } catch (error) {
      warn(`插件更新:listBundles 失败(${describeError(error)})`);
      return snapshot(errorCheckOf(error));
    }
    const picked = pickInvestBundle(bundles);
    if (picked === undefined) {
      return snapshot({ state: 'unavailable', reason: 'missing' });
    }
    const bundle: InvestUpdateBundle = {
      name: picked.name,
      installed: picked.installed,
      ...(picked.title === undefined ? {} : { title: picked.title }),
      ...(picked.source === undefined ? {} : { source: picked.source }),
    };
    // 缓存键带通道:换通道必然冷启动,等于「切换后清掉 24h 缓存」。
    const key = `${picked.name}@${picked.installed}#${channel}`;
    if (!force && cache !== undefined && cache.key === key && now() - cache.snapshot.checkedAt < ttl) {
      return { ...cache.snapshot, cached: true };
    }
    if (picked.update !== 'registry') {
      return remember(key, snapshot({ state: 'unavailable', reason: 'install' }));
    }
    if (manager.listVersions === undefined) {
      return remember(key, snapshot({ state: 'unavailable', reason: 'host' }));
    }
    let listed: VersionsResult;
    try {
      listed = versionsOf(await manager.listVersions(picked.name));
    } catch (error) {
      warn(`插件更新:listVersions 失败(${describeError(error)})`);
      return remember(key, snapshot(errorCheckOf(error)));
    }
    if (listed === undefined) {
      return remember(key, snapshot({
        state: 'error',
        code: 'unknown',
        message: '插件管理器给出的版本列表形状不认识。',
        bundle,
      }));
    }
    if (listed.status === 'refused') {
      const check: InvestUpdateCheck = listed.problem === 'network'
        ? { state: 'error', code: 'network', message: listed.reason, bundle }
        : listed.problem === 'not-updatable'
          ? { state: 'unavailable', reason: 'install' }
          : { state: 'error', code: 'unknown', message: listed.reason === '' ? listed.problem : listed.reason, bundle };
      return remember(key, snapshot(check));
    }
    const target = pickUpdateTarget(listed.versions, channel);
    if (target.kind === 'target') {
      return remember(key, snapshot({ state: 'available', bundle, latest: target.version }));
    }
    if (target.kind === 'blocked') {
      return remember(key, snapshot({
        state: 'blocked',
        bundle,
        latest: target.version,
        ...(target.required === undefined ? {} : { required: target.required }),
        ...(target.runtimeVersion === undefined ? {} : { runtimeVersion: target.runtimeVersion }),
      }));
    }
    return remember(key, snapshot({ state: 'up-to-date', bundle }));
  };

  return {
    check({ force = false } = {}) {
      if (inflight !== undefined) return inflight;
      const promise = run(force).catch((error: unknown): InvestUpdateSnapshot => {
        warn(`插件更新:检查抛错(${describeError(error)})`);
        return {
          check: errorCheckOf(error),
          channel: options.channel?.() ?? DEFAULT_UPDATE_CHANNEL,
          checkedAt: now(),
          cached: false,
        };
      }).finally(() => {
        if (inflight === promise) inflight = undefined;
      });
      inflight = promise;
      return promise;
    },
  };
}
