/**
 * 上传:对着 registry 逐条决定"发还是跳过"。
 *
 * 发布与否**不看**"这次版本清单里有什么",只看 registry 对每个版本的回答 ——
 * 这是让一次发布可以重跑的原因。三种状态与 DeepSeek Harness 0.2.1-rc.3 的发布
 * 脚本一致:
 *
 *   | registry 没有这个版本        | 发                     |
 *   | 有,且 tarball 的 sha512 相同 | 跳过(重跑同一次产物)   |
 *   | 有,但 sha512 不同            | 失败(改了内容没升版本) |
 *
 * 这套规则的价值在第三种:它抓住"代码变了但版本号没动"。
 *
 * 两个 registry 行为决定怎么重试(同一个文件 `:46` 起的注释):
 *   · 连续发会跑在 registry 自己的处理前面,换来 `E409 Failed to save packument`
 *     —— 所以两次真发布之间至少隔 2 秒;
 *   · 报失败**不等于**没落地 —— 所以每次重试前都重读 registry,同 integrity 即算成功。
 */
import { attempt, attemptEchoed, npmCommand } from './process.mjs';
import {
  CHANNEL_TAGS, channelMemberDecision, dualOccupancyProblem, installDependencies, isPrerelease,
  parseChannel, tagOfChannel,
} from './channels.mjs';
import { CHANNEL_MARKER_FILE, integrityOf, packedMembers, readChannelMarker } from './tarball.mjs';

/**
 * 三态查询问哪个 registry。
 *
 * 必须显式指定:开发机的 ~/.npmrc 常把默认源指向镜像(npmjs 的镜像滞后),
 * 用默认源问"这个版本在不在"会把已发布的版本判成没有,于是真去发一次、
 * 换来 403。判定口径要与上传口径一致 —— 上传时 npm 读的是包自己的
 * `publishConfig.registry`。
 */
export const DEFAULT_REGISTRY = 'https://registry.npmjs.org/';

/**
 * registry 表示"这次写入没落地"而不是"拒绝了你发的东西"的退出码。
 * 重试有意义;`E403`(版本已存在、清单非法)重试再多次也不会变。
 */
export const TRANSIENT_PUBLISH_CODES = ['E409', 'E429', 'E500', 'E502', 'E503', 'E504', 'ETIMEDOUT', 'ECONNRESET', 'EAI_AGAIN'];

/** 一个 tarball 最多试几次。 */
export const PUBLISH_ATTEMPTS = 4;

/** 两次真发布之间的最短间隔,也是第一次重试的退避。 */
export const PUBLISH_SPACING_MS = 2_000;

/**
 * 一次要上传的成员。
 * @typedef {{ tarball: string, name: string, version: string }} PackedMember
 */

/**
 * 失败是否值得再试一次。
 * @param output - npm 的输出。
 * @returns 报了"写入未落地"时为 true。
 */
export function isTransientFailure(output) {
  return TRANSIENT_PUBLISH_CODES.some((code) => output.includes(`code ${code}`));
}

/**
 * 检查一个 dist-tag 能不能用。
 *
 * 刻意保守:拒绝空、开头是 `-`(看起来像 npm 选项)、需要 URI 编码的字符,以及
 * 形态像版本范围的字符串。判据是"错了会不会静默建成另一个 channel"。
 * @param distTag - 待检查的 tag。
 */
export function validateDistTag(distTag) {
  const looksLikeRange = /[\s~^<>=*|]/u.test(distTag) || /^v?\d/u.test(distTag);
  if (distTag === '' || distTag.startsWith('-') || encodeURIComponent(distTag) !== distTag || looksLikeRange) {
    throw new Error(`dist-tag ${JSON.stringify(distTag)} 不可用:不能为空、不能以 - 开头、不能含需编码的字符、不能是版本范围`);
  }
}

/**
 * 问 registry 一个版本在不在。
 * @param npm - npm 可执行文件。
 * @param name - 包名。
 * @param version - 版本。
 * @returns `absent`,或 `present` 及其 integrity。
 */
export function registryState(npm, name, version, registry = DEFAULT_REGISTRY) {
  const result = attempt(npm, ['view', `${name}@${version}`, 'dist.integrity', '--json', '--registry', registry]);
  if (result.status !== 0) {
    const output = `${result.stdout}${result.stderr}`;
    if (output.includes('E404') || output.includes('404 Not Found')) return { kind: 'absent' };
    throw new Error(`npm view ${name}@${version} 失败:\n${output}`);
  }
  const parsed = JSON.parse(result.stdout);
  if (typeof parsed !== 'string' || parsed === '') throw new Error(`registry 没给出 ${name}@${version} 的 dist.integrity`);
  return { kind: 'present', integrity: parsed };
}

/**
 * 读一个包当前的 dist-tag 绑定。
 * @param npm - npm 可执行文件。
 * @param name - 包名。
 * @returns tag → 版本;包还没发布过时为空表。
 */
export function registryDistTags(npm, name, registry = DEFAULT_REGISTRY) {
  const result = attempt(npm, ['dist-tag', 'ls', name, '--registry', registry]);
  if (result.status !== 0) {
    const output = `${result.stdout}${result.stderr}`;
    if (output.includes('E404') || output.includes('404 Not Found')) return new Map();
    throw new Error(`npm dist-tag ls ${name} 失败:\n${output}`);
  }
  const tags = new Map();
  for (const line of result.stdout.split(/\r?\n/u).filter((one) => one !== '')) {
    const match = /^(\S+): (\S+)$/u.exec(line);
    if (match === null) throw new Error(`npm 报的 dist-tag 行读不懂:${line}`);
    tags.set(match[1], match[2]);
  }
  return tags;
}

/**
 * 在**任何上传之前**检查这个 tag 的归属。
 *
 * tag 是可变别名,不参与版本先后。所以两种情况下必须停下来问人:tag 已经绑在别的
 * 版本上(换绑会悄悄改掉所有用这个 channel 的人),以及版本已经发布过却不带这个
 * tag(新绑一个 channel 是一次决定,不该由一次重跑顺手做掉)。
 * @param member - 成员。
 * @param distTag - 指定的 tag。
 * @param tags - 该包当前的绑定。
 * @param state - 该包的 registry 状态。
 */
function verifyDistTag(member, distTag, tags, state) {
  const bound = tags.get(distTag);
  if (bound === undefined) {
    if (state.kind === 'present') {
      throw new Error(`${member.name}@${member.version} 已发布,但没有 dist-tag ${distTag};这次不能把已发布的版本绑到新 channel`);
    }
    return;
  }
  if (bound !== member.version) {
    throw new Error(`${member.name} 的 ${distTag} 已指向 ${bound};换绑到 ${member.version} 请手工决定`);
  }
}

/**
 * 发一个 tarball,失败时按"写入没落地"重试。
 * @param member - 成员。
 * @param distTag - 可选 channel。
 * @param deps - 注入点(测试用)。
 */
async function publishTarball(member, distTag, deps) {
  const tagArgs = distTag === undefined ? [] : ['--tag', distTag];
  // provenance 要 id-token 与公开仓库,本地跑会失败 —— 所以它是 CI 传进来的开关,
  // 不是这里的默认值。
  const provenanceArgs = deps.provenance ? ['--provenance'] : [];
  for (let tries = 1; tries <= PUBLISH_ATTEMPTS; tries += 1) {
    // 不加 --access:每个包自己声明 publishConfig.access,命令行标志会盖掉清单。
    const result = deps.attempt(deps.npm, ['publish', member.tarball, ...tagArgs, ...provenanceArgs]);
    if (result.status === 0) return;

    const output = `${result.stdout}${result.stderr}`;
    const settled = deps.registry(member.name, member.version, member.registry);
    if (settled.kind === 'present' && settled.integrity === deps.integrity(member.tarball)) {
      deps.log(`  ${member.name}@${member.version} 报了失败但其实已落地,继续`);
      return;
    }
    if (tries === PUBLISH_ATTEMPTS || !isTransientFailure(output)) {
      throw new Error(`npm publish ${member.name}@${member.version} 失败:\n${output}`);
    }
    const backoff = PUBLISH_SPACING_MS * 2 ** (tries - 1);
    deps.log(`  ${member.name}@${member.version} 撞到 registry 的临时故障(第 ${tries}/${PUBLISH_ATTEMPTS} 次),${backoff}ms 后重试`);
    await deps.sleep(backoff);
  }
}

/**
 * 按顺序上传一个打包目录。
 *
 * `channel` 与 `distTag` 互斥:前者带通道判据(latest 只收非预发布版本号、next 必须
 * 高于 latest、已发布版本不能借发布挂新 tag),后者是低级逃生口。
 * @param directory - 含 `publish-order.txt` 的目录。
 * @param overrides - 注入点与选项:channel / distTag / dryRun / provenance / members / marker / npm / registry / tags / integrity / attempt / log / sleep / spacingMs / publish。
 * @returns `{published, skipped}`。
 */
export async function publishRelease(directory, overrides = {}) {
  const channel = overrides.channel === undefined ? undefined : parseChannel(overrides.channel);
  if (channel !== undefined && overrides.distTag !== undefined) {
    throw new Error('--channel 与 --dist-tag 不能同时用');
  }
  // 通道才是发布口径;显式 dist-tag 保留给演练与手工排查。
  const distTag = channel === undefined ? overrides.distTag : tagOfChannel(channel);
  if (overrides.distTag !== undefined) validateDistTag(overrides.distTag);
  const dryRun = overrides.dryRun === true;
  const spacingMs = overrides.spacingMs ?? PUBLISH_SPACING_MS;
  const log = overrides.log ?? ((line) => console.log(line));
  const sleep = overrides.sleep ?? ((ms) => new Promise((resolveSleep) => { setTimeout(resolveSleep, ms); }));
  const npm = overrides.npm ?? npmCommand();
  const integrity = overrides.integrity ?? integrityOf;
  const registry = overrides.registry ?? ((name, version, target) => registryState(npm, name, version, target));
  const tags = overrides.tags ?? ((name, target) => registryDistTags(npm, name, target));
  const deps = {
    npm, registry, integrity, log, sleep,
    provenance: overrides.provenance === true,
    attempt: overrides.attempt ?? attemptEchoed,
  };

  // 成员默认从打包目录读:发布只认那个目录,不问 checkout"这次要发什么"。
  // 测试可以注入一份,这样三态与重试的判据不必先造真 tarball 才能验。
  // 查询与上传问同一个源:包自己声明的 publishConfig.registry,没声明时用默认源。
  const members = (overrides.members ?? packedMembers(directory)).map((member) => ({
    ...member,
    registry: member.registry ?? DEFAULT_REGISTRY,
  }));

  // 通道标记与每个成员的决定,都要在任何上传之前一次性问清 —— 发到一半才发现
  // tag 冲突或成员不属于这条通道,已经发出去的那几个版本是收不回来的。
  const decisions = new Map();
  if (channel !== undefined) {
    const marker = overrides.marker ?? (overrides.members === undefined ? readChannelMarker(directory) : undefined);
    if (overrides.members === undefined && marker === undefined) {
      throw new Error(`${directory} 里没有 ${CHANNEL_MARKER_FILE};先跑 pack --channel ${channel} 重新打包`);
    }
    if (marker !== undefined && marker.channel !== channel) {
      throw new Error(`这个目录属于 ${JSON.stringify(marker.channel)} 通道,不能用 --channel ${channel} 发布`);
    }
    const excluded = Array.isArray(marker?.excluded) ? marker.excluded : [];
    if (channel === 'latest') {
      const prerelease = members.find((member) => isPrerelease(member.version));
      if (prerelease !== undefined) {
        throw new Error(`latest 通道不接受预发布版本号:${prerelease.name}@${prerelease.version}`);
      }
    }
    for (const member of members) {
      const state = registry(member.name, member.version, member.registry);
      const current = tags(member.name, member.registry);
      const dual = dualOccupancyProblem(current);
      if (dual !== undefined) throw new Error(`${member.name}: ${dual};先跑 promote 收尾`);
      const decision = channelMemberDecision({
        channel,
        version: member.version,
        tags: current,
        published: state.kind === 'present',
        dependencies: installDependencies(member.manifest),
        excluded,
      });
      if (decision.action === 'refuse') throw new Error(`${member.name}: ${decision.reason}`);
      if (decision.action === 'skip') log(`${member.name}@${member.version}: ${decision.reason}`);
      decisions.set(member.name, decision);
    }
    log(`发布通道 ${channel} → ${CHANNEL_TAGS[channel]}`);
  } else if (distTag !== undefined) {
    for (const member of members) {
      verifyDistTag(member, distTag, tags(member.name, member.registry), registry(member.name, member.version, member.registry));
    }
  }

  let published = 0;
  let skipped = 0;
  for (const [index, member] of members.entries()) {
    const progress = `[${index + 1}/${members.length}]`;
    if (decisions.get(member.name)?.action === 'skip') {
      log(`${progress} ${member.name}@${member.version} 跳过`);
      skipped += 1;
      continue;
    }
    const state = registry(member.name, member.version, member.registry);

    if (state.kind === 'present') {
      const local = integrity(member.tarball);
      if (state.integrity !== local) {
        throw new Error(
          `${member.name}@${member.version} 已发布,但内容不同 —— 版本号没升就改了东西\n`
          + `  registry: ${state.integrity}\n  packed:   ${local}\n`
          + '升版本号,或者查清构建为什么不可复现。',
        );
      }
      log(`${progress} ${member.name}@${member.version} 已在 registry 且内容一致,跳过`);
      skipped += 1;
      continue;
    }

    // 间隔是给 registry 留的处理时间,所以只计真发布;整轮都在跳过的重跑一秒都不等。
    if (published > 0 && !dryRun) await sleep(spacingMs);
    if (dryRun) {
      log(`${progress} ${member.name}@${member.version} 不在 registry —— 会发布(演练,没上传)`);
      published += 1;
      continue;
    }
    await (overrides.publish ?? ((one) => publishTarball(one, distTag, deps)))(member);
    log(`${progress} ${member.name}@${member.version} 已发布`);
    published += 1;
  }

  log(`\n${dryRun ? '演练' : '发布'}完成:${members.length} 个包,${published} ${dryRun ? '个会发布' : '已发布'},${skipped} 个已存在`);
  return { published, skipped };
}
