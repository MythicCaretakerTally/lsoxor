// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 插件更新检查的双半契约。
 *
 * 这里的「版本」是**提供投资首页的那个已装 bundle** 的版本,不是核心包的版本 ——
 * 真实用户装的是 `dsh-invest-workbench`,而它和核心各有各的版本号(0.2.0 / 0.4.0)。
 * 两个数字混着显示过一次就会让用户以为检查更新坏了,所以接口只谈 bundle。
 *
 * 安装(`updateBundle`)不在这份契约里:那是浏览器半经 DSH 插件管理器发起的动作,
 * host 只回答「有没有新版本、能不能装、要不要更新 DSH」。
 *
 * @module dsh-invest/shared/update
 */

/** 自动检查的最短间隔:一天一次。手动检查(`force`)不受它限制。 */
export const UPDATE_CHECK_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * 两条发布通道,名字就是 npm dist-tag。
 *
 * `latest` 是 npm 的默认 tag,也是 `npm install` 不带 tag 时的落点 —— 正式版只发
 * 到这里;`next` 是候选通道。两个名字必须与 `npm dist-tag ls` 逐字一致,界面不再
 * 另起「正式版 / 预览版」这种说法,否则用户要在一张对照表里做二次翻译。
 *
 * 候选通道**刻意不占 `latest`**:让预发布占住它等于让所有默认安装拿到候选版。
 */
export const UPDATE_CHANNELS = ['latest', 'next'] as const;

/** 发布通道(= npm dist-tag)。 */
export type UpdateChannel = (typeof UPDATE_CHANNELS)[number];

/** 默认通道:`latest`(正式版)。 */
export const DEFAULT_UPDATE_CHANNEL: UpdateChannel = 'latest';

/**
 * 通道 → npm dist-tag。
 *
 * 两者同名是刻意的;保留这张表是给读代码的人一个显式映射,也防止将来有人把
 * 界面名字改得和 tag 不一样。tag 才是通道的**唯一真源** —— 版本号后缀只说明它
 * 像不像预发布,不说明它属于哪条通道(晋升不改变版本号)。
 */
export const UPDATE_CHANNEL_TAGS: Readonly<Record<UpdateChannel, string>> = {
  latest: 'latest',
  next: 'next',
};

/**
 * 一个值是不是合法通道。
 * @param value - 待检查的值。
 * @returns 是 `latest` 或 `next` 时为 true。
 */
export function isUpdateChannel(value: unknown): value is UpdateChannel {
  return value === 'latest' || value === 'next';
}

/** bundle 的展示标题:宿主给的是语言表,包名兜底。 */
export type InvestUpdateTitle = string | Readonly<Record<string, string>>;

/** 一件事:哪个已装 bundle、现在什么版本、从哪装的。 */
export interface InvestUpdateBundle {
  /** profile 依赖名(= bundle 包名)。 */
  readonly name: string;
  /** 展示名(包的 locale `meta.title`);缺席时客户端退回 `name`。 */
  readonly title?: InvestUpdateTitle;
  /** 已装版本。 */
  readonly installed: string;
  /** `pnpm add` 接受的来源 spec;官方随附/安装提供的 bundle 没有。 */
  readonly source?: string;
}

/**
 * 一次检查的语义结论。
 *
 * `unavailable` 是**稳定**结论(这个安装永远不能在线更新),不是失败:界面据此
 * 永久隐藏按钮。`error` 是**临时**结论,缓存一天后重试。
 */
export type InvestUpdateCheck =
  | { readonly state: 'available'; readonly bundle: InvestUpdateBundle; readonly latest: string }
  | { readonly state: 'up-to-date'; readonly bundle: InvestUpdateBundle }
  | {
    readonly state: 'blocked';
    readonly bundle: InvestUpdateBundle;
    readonly latest: string;
    /** 不满足的 DSH 版本要求(原样来自版本元数据)。 */
    readonly required?: string;
    readonly runtimeVersion?: string;
  }
  | {
    readonly state: 'unavailable';
    /** `host`:宿主没有插件管理器/没有 listVersions;`install`:开发装或随附包;`missing`:找不到提供首页的 bundle。 */
    readonly reason: 'host' | 'install' | 'missing';
  }
  | {
    readonly state: 'error';
    readonly code: 'network' | 'pnpm-missing' | 'unknown';
    readonly message: string;
    readonly bundle?: InvestUpdateBundle;
  };

/** 路由与 store 之间传的那一份。 */
export interface InvestUpdateSnapshot {
  readonly check: InvestUpdateCheck;
  /** 产生这份结论的通道。缓存命中时是产生缓存的那条通道。 */
  readonly channel: UpdateChannel;
  /** 这次结论的时刻(epoch 毫秒);缓存命中时是**那次检查**的时刻。 */
  readonly checkedAt: number;
  /** 是否来自 host 的 24h 缓存。 */
  readonly cached: boolean;
}

/** `listVersions` 给的一个版本,只留下挑选需要的字段。 */
export interface InvestUpdateVersion {
  readonly version: string;
  /** 带 semver 预发布后缀。 */
  readonly prerelease: boolean;
  /** registry 上指向这个版本的 dist-tag;通道归属只看这个字段。 */
  readonly tags: readonly string[];
  /** registry 的弃用说明。 */
  readonly deprecated?: string;
  /** 是否声明了 `dsh.bundle`;false 的版本装上也接不进来。 */
  readonly bundle: boolean;
  /** 当前 DSH 版本不接受它时的原因。 */
  readonly incompatible?: {
    readonly runtimeVersion?: string;
    readonly requirements?: Readonly<Record<string, string>>;
  };
}

/** 选版本的结论。 */
export type InvestUpdateTarget =
  | { readonly kind: 'target'; readonly version: string }
  | { readonly kind: 'blocked'; readonly version: string; readonly required?: string; readonly runtimeVersion?: string }
  | { readonly kind: 'none' };

/** 版本号的可比较段(数字)。 */
export function versionParts(version: string): number[] {
  const parts: number[] = [];
  for (const part of version.trim().replace(/^v/i, '').split(/[.+-]/)) {
    const value = Number(part);
    if (!Number.isInteger(value) || value < 0) break;
    parts.push(value);
  }
  return parts;
}

/**
 * `latest` 是否比 `current` 新。
 * @param latest - 上游版本。
 * @param current - 当前版本。
 * @returns 严格更新时为 true;相等、更旧、或读不出版本时为 false。
 */
export function isNewer(latest: string, current: string): boolean {
  const left = versionParts(latest);
  const right = versionParts(current);
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const a = left[index] ?? 0;
    const b = right[index] ?? 0;
    if (a !== b) return a > b;
  }
  return false;
}

/** `requirements` 里第一条给人看的版本范围。 */
function requiredOf(incompatible: NonNullable<InvestUpdateVersion['incompatible']>): string | undefined {
  const requirements = incompatible.requirements ?? {};
  return requirements['engines.dsh'] ?? Object.values(requirements)[0];
}

/**
 * 从 `listVersions` 的列表里挑一个可装的版本。
 *
 * 列表已经是「比已装版本新、从新到旧」,所以只按顺序取**第一个属于本通道、未弃用、
 * 声明了 bundle、且当前 DSH 接受**的版本。跳过不兼容的更高版本是刻意的:
 * 0.3.0 要求新 DSH 而 0.2.9 兼容时,该给用户 0.2.9,而不是一句「无法更新」。
 *
 * 通道归属只看 dist-tag(`tags`),不看版本号后缀:晋升不改变版本号,后缀只说明
 * 「像不像预发布」。`latest` 通道额外防御性跳过预发布版本号 —— 正式 tag 上本不该
 * 出现它们,一旦出现宁可不报价,也不要让正式用户看到 `-rc` 号。
 *
 * @param versions - 版本列表(从新到旧)。
 * @param channel - 当前通道。
 * @returns 目标版本、被 DSH 挡住的最高版本、或没有可装的版本。
 */
export function pickUpdateTarget(
  versions: readonly InvestUpdateVersion[],
  channel: UpdateChannel,
): InvestUpdateTarget {
  const tag = UPDATE_CHANNEL_TAGS[channel];
  let blocked: Extract<InvestUpdateTarget, { kind: 'blocked' }> | undefined;
  for (const version of versions) {
    if (!version.tags.includes(tag)) continue;
    if (!version.bundle || version.deprecated !== undefined) continue;
    // 正式 tag 上本不该出现预发布版本号;出现了宁可不报价。
    if (channel === 'latest' && version.prerelease) continue;
    if (version.incompatible !== undefined) {
      blocked ??= {
        kind: 'blocked',
        version: version.version,
        ...(requiredOf(version.incompatible) === undefined ? {} : { required: requiredOf(version.incompatible) }),
        ...(version.incompatible.runtimeVersion === undefined ? {} : { runtimeVersion: version.incompatible.runtimeVersion }),
      };
      continue;
    }
    return { kind: 'target', version: version.version };
  }
  return blocked ?? { kind: 'none' };
}

/**
 * 按当前界面语言折出 bundle 的展示名。
 * @param title - host 给的语言表或字符串。
 * @param name - 包名(兜底)。
 * @param locale - 界面语言 id。
 * @returns 一句话。
 */
export function resolveUpdateTitle(
  title: InvestUpdateTitle | undefined,
  name: string,
  locale: string | undefined,
): string {
  if (typeof title === 'string') return title.trim() === '' ? name : title;
  if (title === undefined) return name;
  const preferred = locale === undefined ? undefined : title[locale];
  if (typeof preferred === 'string' && preferred.trim() !== '') return preferred;
  return title['zh'] ?? title['en'] ?? name;
}
