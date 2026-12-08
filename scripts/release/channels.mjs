/**
 * 发布通道的判据 —— 纯函数,不碰 git / npm / registry。
 *
 * 通道名字就是 npm dist-tag,界面也直接显示这两个词:
 *
 *   | 通道     | 谁在装它                       |
 *   | `latest` | npm 不带 tag 的安装(默认目标) |
 *   | `next`   | 主动选过候选通道的人            |
 *
 * 候选通道不占 `latest`:那是 `npm install` 的默认落点,让候选版占住它等于让所有
 * 默认安装拿到候选版。
 *
 * 版本号与通道是两件事:晋升就是把同一个版本从 `next` 搬到 `latest`,版本号不变。
 * 因此通道归属只看 dist-tag,不看 `-rc` 后缀。
 *
 * 判据对齐 DeepSeek Harness 0.2.1-rc.3 的发布脚本(已发布版本不能绑到新 channel、
 * tag 已绑别处不接受),并补上上游记录为已知缺口的「往回挪」。
 */

import { INSTALL_SECTIONS } from './order.mjs';

/** 通道名(= npm dist-tag)。 */
export const CHANNELS = ['latest', 'next'];

/** 通道 → npm dist-tag;两者同名,保留映射是为了让「通道」这个概念在代码里可见。 */
export const CHANNEL_TAGS = { latest: 'latest', next: 'next' };

/**
 * 校验并归一化一个通道名。
 * @param value - 命令行给的值。
 * @returns `latest` 或 `next`。
 */
export function parseChannel(value) {
  if (value === 'latest' || value === 'next') return value;
  throw new Error(`不认识的发布通道 ${JSON.stringify(value)};可用:latest | next`);
}

/**
 * 通道对应的 npm dist-tag。
 * @param channel - 通道。
 * @returns `latest` 或 `next`。
 */
export function tagOfChannel(channel) {
  return CHANNEL_TAGS[parseChannel(channel)];
}

/** 另一个通道。 */
function otherChannel(channel) {
  return channel === 'latest' ? 'next' : 'latest';
}

/**
 * 版本号是不是 semver 预发布(带 `-` 后缀)。
 * @param version - 版本号。
 * @returns 带后缀时为 true。
 */
export function isPrerelease(version) {
  return parseVersion(version).prerelease.length > 0;
}

/** 拆版本号;形态不合法直接抛,发布链不接受"读不出大小"的版本。 */
function parseVersion(version) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/u.exec(String(version));
  if (match === null) throw new Error(`版本号形态不认识:${JSON.stringify(version)}`);
  return {
    numbers: [Number(match[1]), Number(match[2]), Number(match[3])],
    prerelease: match[4] === undefined ? [] : match[4].split('.'),
  };
}

/** 数字段,或非数字的预发布标识。 */
function identifier(value) {
  return /^\d+$/u.test(value) ? { numeric: true, value: Number(value) } : { numeric: false, value };
}

/**
 * 比较两个版本号(SemVer 优先级)。
 * @param left - 左值。
 * @param right - 右值。
 * @returns 左小于右 -1,相等 0,大于 1。
 */
export function compareVersions(left, right) {
  const a = parseVersion(left);
  const b = parseVersion(right);
  for (let index = 0; index < 3; index += 1) {
    if (a.numbers[index] !== b.numbers[index]) return a.numbers[index] < b.numbers[index] ? -1 : 1;
  }
  if (a.prerelease.length === 0 && b.prerelease.length === 0) return 0;
  // 有预发布后缀的低于同版本号的正式版。
  if (a.prerelease.length === 0) return 1;
  if (b.prerelease.length === 0) return -1;
  for (let index = 0; index < Math.max(a.prerelease.length, b.prerelease.length); index += 1) {
    const leftPart = a.prerelease[index];
    const rightPart = b.prerelease[index];
    if (leftPart === undefined) return -1;
    if (rightPart === undefined) return 1;
    const one = identifier(leftPart);
    const two = identifier(rightPart);
    if (one.value === two.value) continue;
    // 数字标识低于字母标识。
    if (one.numeric !== two.numeric) return one.numeric ? -1 : 1;
    return one.value < two.value ? -1 : 1;
  }
  return 0;
}

/**
 * 一个包声明的发布通道。
 *
 * 缺省 = 两条都发;`dsh.releaseChannels: ["next"]` 表示只发预发布。这是清单事实,
 * 不是脚本参数 —— 发版脚本的成员集合从它派生。
 * @param manifest - 包的清单。
 * @returns 通道列表(未声明时为全部)。
 */
export function declaredChannels(manifest) {
  const value = manifest?.dsh?.releaseChannels;
  return value === undefined ? [...CHANNELS] : value;
}

/**
 * 校验 `dsh.releaseChannels` 的形态。
 * @param manifest - 包的清单。
 * @returns 不符合时的可读原因;符合时为 undefined。
 */
export function channelDeclarationProblem(manifest) {
  const value = manifest?.dsh?.releaseChannels;
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length === 0) {
    return 'dsh.releaseChannels 必须是非空数组(latest / next)';
  }
  const unknown = value.filter((one) => !CHANNELS.includes(one));
  if (unknown.length > 0) return `dsh.releaseChannels 里有不认识的通道:${unknown.join('、')}`;
  if (new Set(value).size !== value.length) return 'dsh.releaseChannels 有重复项';
  return undefined;
}

/**
 * 清单里会随安装被拉取的依赖名。
 * @param manifest - 包的清单。
 * @returns 依赖包名。
 */
export function installDependencies(manifest) {
  const names = [];
  for (const section of INSTALL_SECTIONS) {
    names.push(...Object.keys(manifest?.[section] ?? {}));
  }
  return names;
}

/**
 * 一个版本在这个通道上的处理决定。
 *
 * 三种结果:
 *  · `publish` —— 发;
 *  · `present` —— 目标 tag 已经指向它,发布链按 integrity 幂等跳过;
 *  · `skip` —— 这个成员不属于本次要动的东西(已发布到别的通道、或依赖仅预发布的包),
 *    日志说明后继续;
 *  · `refuse` —— 整批停下(任何一条 refuse 都不上传)。
 *
 * @param input - 通道、版本、该包当前 tag 表、registry 上有没有它、依赖名、被排除的包名。
 * @returns 决定与可读原因。
 */
export function channelMemberDecision({
  channel, version, tags, published, dependencies = [], excluded = [],
}) {
  const tag = CHANNEL_TAGS[channel];
  const other = CHANNEL_TAGS[otherChannel(channel)];
  const bound = tags.get(tag);
  const boundOther = tags.get(other);
  const refuse = (reason) => ({ action: 'refuse', reason });
  const skip = (reason) => ({ action: 'skip', reason });

  if (channel === 'latest' && isPrerelease(version)) {
    return refuse(`${version} 是预发布版本号,不能发到 ${tag};预发布走 ${other}`);
  }
  if (boundOther === version) {
    return refuse(`${version} 已经在 ${other} 上,不能同时占两个通道;晋升请用 promote`);
  }
  // 幂等:tag 已经指向它,发布链会按 integrity 跳过。
  if (bound === version) return { action: 'present' };
  if (channel === 'latest' && excluded.length > 0) {
    const tainted = dependencies.filter((name) => excluded.includes(name));
    if (tainted.length > 0) {
      return skip(`依赖仅预发布的 ${tainted.join('、')},这次不上正式通道`);
    }
  }
  if (published) {
    // next 是滚动线:已发布到别处的成员不重绑,直接跳过;latest 换通道必须 promote。
    return channel === 'next'
      ? skip(`已发布但不在 ${tag} 上,跳过(不重绑)`)
      : refuse(`${version} 已发布但没有 ${tag};发布只发新版本,给已发布版本换 tag 请用 promote`);
  }
  if (bound !== undefined && compareVersions(version, bound) < 0) {
    return refuse(`${tag} 当前指向更高的 ${bound},不允许往回挪到 ${version}`);
  }
  if (channel === 'next') {
    const stable = tags.get(CHANNEL_TAGS.latest);
    if (stable !== undefined && compareVersions(version, stable) <= 0) {
      return refuse(`候选版本 ${version} 必须高于 ${CHANNEL_TAGS.latest} 上的 ${stable}`);
    }
  }
  return { action: 'publish' };
}

/**
 * 一个版本能不能从预览通道晋升到正式通道。
 *
 * 只接受正被 `next` 命名的同一版本;已经晋升过(两边都指向它)时允许收尾 ——
 * 那是上一条命令搬到一半的现场。
 * @param input - 待晋升版本与当前 tag 表。
 * @returns 不行时的可读原因;可以时为 undefined。
 */
export function promoteProblem({ version, tags }) {
  if (isPrerelease(version)) return `${version} 是预发布版本号,不能晋升到 ${CHANNEL_TAGS.latest}`;
  const candidate = tags.get(CHANNEL_TAGS.next);
  const stable = tags.get(CHANNEL_TAGS.latest);
  if (candidate !== version) {
    return `${version} 不在 ${CHANNEL_TAGS.next} 上,只能晋升 ${CHANNEL_TAGS.next} 发布过的同一版本`;
  }
  if (stable !== undefined && compareVersions(version, stable) < 0) {
    return `${CHANNEL_TAGS.latest} 当前指向更高的 ${stable},不允许往回挪到 ${version}`;
  }
  return undefined;
}

/**
 * 同一个版本不能同时被两个通道命名。
 * @param tags - 一个包的 tag 表。
 * @returns 违规原因;没有时为 undefined。
 */
export function dualOccupancyProblem(tags) {
  const stable = tags.get(CHANNEL_TAGS.latest);
  const candidate = tags.get(CHANNEL_TAGS.next);
  if (stable === undefined || candidate === undefined || stable !== candidate) return undefined;
  return `${stable} 同时被 ${CHANNEL_TAGS.latest} 与 ${CHANNEL_TAGS.next} 命名;只有 promote 的收尾窗口允许这样`;
}
