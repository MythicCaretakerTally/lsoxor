/**
 * 发布计划的静态检查。
 *
 * 这一层只读清单,不碰文件内容、不跑命令:凡是"清单自己就能判错"的事都在这里,
 * 且每条失败都必须给出**怎么改**。因为发布链上后面的每一步(pack / publish)都会
 * 把这些错放大成"用户装不上",而到那时报错在 registry 那一侧,和我们自己的代码
 * 没有关系。
 */
import {
  CHANNELS, channelDeclarationProblem, declaredChannels, parseChannel,
} from './channels.mjs';

/**
 * 只取形态合法的通道声明;不合法时按「两条都发」继续算,失败清单里已经有它了。
 * @param manifest - 包的清单。
 * @returns 通道列表。
 */
function plannedChannels(manifest) {
  return channelDeclarationProblem(manifest) === undefined ? declaredChannels(manifest) : [...CHANNELS];
}
import { INSTALL_SECTIONS, PEER_SECTIONS, internalEdges, publishOrder } from './order.mjs';

/** 能被 npm 接受的版本形态。 */
const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u;

/**
 * 检查一个 workspace 能不能发,并算出顺序。
 *
 * 通道成员来自每个包清单的 `dsh.releaseChannels`(缺省两条都发)。两条与通道有关的
 * 不变式在这里判,而不是留给发布现场:
 *  · 一个包的发布通道必须是它全部依赖的通道的**子集** —— 否则它在某条通道上的
 *    安装会依赖一个不在同一通道的包(依赖边才是隔离边界,dist-tag 不是)。
 * @param members - workspace 的全部成员。
 * @param options - `channel` 给定时只保留该通道的成员与顺序。
 * @param options.only - 给定时只保留这些包名;依赖仍按完整候选集排序后再筛。
 * @returns 全部成员、失败清单、该通道的可发布成员,以及(失败清单为空时才有的)发布顺序。
 */
export function planRelease(members, options = {}) {
  const channel = options.channel === undefined ? undefined : parseChannel(options.channel);
  const only = options.only === undefined ? undefined : [...options.only];
  const failures = [];
  const byName = new Map(members.map((member) => [member.name, member]));
  const publishable = members.filter((member) => !member.private)
    .sort((left, right) => left.name.localeCompare(right.name));

  for (const member of publishable) {
    const problem = channelDeclarationProblem(member.manifest);
    if (problem !== undefined) failures.push(`${member.name}: ${problem}`);
  }

  // 依赖的通道必须覆盖使用者的通道:通道是子集的语义,不是标签。
  for (const member of publishable) {
    const channels = plannedChannels(member.manifest).filter((one) => CHANNELS.includes(one));
    for (const dependency of internalEdges(member, [...INSTALL_SECTIONS, ...PEER_SECTIONS], byName)) {
      const target = dependency.target;
      if (target.private) continue; // 私有的“不能被依赖”由下面的检查报
      const targetChannels = plannedChannels(target.manifest).filter((one) => CHANNELS.includes(one));
      const missing = channels.filter((one) => !targetChannels.includes(one));
      if (missing.length > 0) {
        failures.push(
          `${member.name}: ${dependency.section}.${target.name} 的发布通道 ${JSON.stringify(targetChannels)} 不覆盖 ${JSON.stringify(missing)} —— 依赖边是通道隔离的边界`,
        );
      }
    }
  }

  for (const member of members) {
    if (typeof member.version !== 'string' || !VERSION.test(member.version)) {
      failures.push(`${member.name}: 版本号不可发布(${member.version ?? '缺失'})`);
    }

    for (const section of [...INSTALL_SECTIONS, ...PEER_SECTIONS]) {
      for (const [target, spec] of Object.entries(member.manifest[section] ?? {})) {
        if (!byName.has(target)) continue;
        if (String(spec).startsWith('workspace:')) continue;
        // 写成普通 semver 时 pnpm 会去 registry 找 —— 找到的是已发布的旧版,
        // 于是同一个进程里跑起两份实现(两份注册表、两套状态)。
        failures.push(`${member.name}: ${section}.${target} 没写 workspace: 协议(${spec})`);
      }
    }

    if (!member.private && member.manifest.publishConfig?.access !== 'public') {
      failures.push(`${member.name}: 没有 publishConfig.access: public —— 补上它,或把包设成 private: true`);
    }

    if (member.private) {
      const consumers = members.filter((other) => other.name !== member.name
        && internalEdges(other, INSTALL_SECTIONS, byName).some((edge) => edge.target.name === member.name));
      if (consumers.length > 0) {
        failures.push(`${member.name}: 是 private,却仍被 ${consumers.map((one) => one.name).join('、')} 安装依赖`);
      }
    }
  }

  const eligible = channel === undefined
    ? publishable
    : publishable.filter((member) => plannedChannels(member.manifest).includes(channel));
  const excluded = publishable
    .filter((member) => !eligible.includes(member))
    .map((member) => member.name);
  const eligibleNames = new Set(eligible.map((member) => member.name));
  if (only !== undefined) {
    if (only.length === 0) failures.push('--only 至少要点名一个包');
    for (const name of only) {
      if (!byName.has(name)) failures.push(`--only 里的 ${name} 不在 workspace 里`);
      else if (!eligibleNames.has(name)) {
        failures.push(`--only 里的 ${name} 不在${channel === undefined ? '' : ` ${channel} 通道的`}可发布成员里`);
      }
    }
  }

  if (failures.length > 0) {
    return {
      members,
      failures,
      publishable: eligible,
      ordered: [],
      dropped: [],
      excluded,
      ...(only === undefined ? {} : { only }),
      ...(channel === undefined ? {} : { channel }),
    };
  }

  try {
    const { ordered: allOrdered, dropped } = publishOrder(eligible, byName);
    const onlyNames = only === undefined ? undefined : new Set(only);
    const ordered = onlyNames === undefined
      ? allOrdered
      : allOrdered.filter((member) => onlyNames.has(member.name));
    const selected = onlyNames === undefined
      ? eligible
      : eligible.filter((member) => onlyNames.has(member.name));
    return {
      members,
      failures,
      publishable: selected,
      ordered,
      dropped,
      excluded,
      ...(only === undefined ? {} : { only }),
      ...(channel === undefined ? {} : { channel }),
    };
  } catch (error) {
    failures.push(error.message);
    return {
      members,
      failures,
      publishable: eligible,
      ordered: [],
      dropped: [],
      excluded,
      ...(only === undefined ? {} : { only }),
      ...(channel === undefined ? {} : { channel }),
    };
  }
}

/**
 * 要求计划可用,否则带着全部失败一起抛。
 * @param members - workspace 的全部成员。
 * @param options - 同 {@link planRelease}。
 * @returns 可用的计划。
 * @throws 计划里有任何一条失败。
 */
export function requirePlan(members, options = {}) {
  const plan = planRelease(members, options);
  if (plan.failures.length > 0) {
    throw new Error(`发布计划不成立(${plan.failures.length} 项):\n${plan.failures.map((one) => `  ✗ ${one}`).join('\n')}`);
  }
  return plan;
}
