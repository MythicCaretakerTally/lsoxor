/**
 * 晋升:把发布到 `next` 的**同一个版本**搬到 `latest`。
 *
 * 为什么是一条独立命令:`publish` 的判据明确拒绝「给已发布版本挂新 tag」
 * (与 DeepSeek Harness 0.2.1-rc.3 的发布脚本一致),而晋升正好就是这件事 ——
 * 塞进 publish 会让「重跑一次发布是幂等的」这条性质失效。
 *
 * 两个 tag 同时指向同一个版本只允许出现在这里,而且是同一条命令的中间态:搬完
 * `latest` 立刻删 `next`。中途失败留下两边都指向它时,再跑一次会把 `next` 删掉。
 *
 * 不重新打包:晋升必须拿当初发布的那份 tarball 目录跑,并核对 registry 上的
 * integrity —— 否则「晋升的是被验证过的那些字节」就只是说法。
 */
import { attemptEchoed, npmCommand } from './process.mjs';
import { CHANNEL_TAGS, installDependencies, promoteProblem } from './channels.mjs';
import { DEFAULT_REGISTRY, registryDistTags, registryState } from './publish.mjs';
import { CHANNEL_MARKER_FILE, integrityOf, packedMembers, readChannelMarker } from './tarball.mjs';

/**
 * 按打包目录晋升每个成员。
 * @param directory - 含 `publish-order.txt` 的目录,必须是当初发布用的那一份。
 * @param overrides - 注入点与选项:dryRun / only / members / marker / npm / registry / tags / integrity / execute / log。
 * @returns `{promoted, skipped}`;`skipped` 是不需要晋升的成员。
 */
export async function promoteRelease(directory, overrides = {}) {
  const dryRun = overrides.dryRun === true;
  const npm = overrides.npm ?? npmCommand();
  const log = overrides.log ?? ((line) => console.log(line));
  const tags = overrides.tags ?? ((name, target) => registryDistTags(npm, name, target));
  const registry = overrides.registry ?? ((name, version, target) => registryState(npm, name, version, target));
  const integrity = overrides.integrity ?? integrityOf;
  const execute = overrides.execute ?? ((args) => {
    const result = attemptEchoed(npm, args);
    if (result.status !== 0) {
      throw new Error(`npm ${args.join(' ')} 失败:\n${result.stdout}${result.stderr}`);
    }
  });
  const marker = overrides.marker ?? (overrides.members === undefined ? readChannelMarker(directory) : undefined);
  if (overrides.members === undefined && marker === undefined) {
    throw new Error(`${directory} 里没有 ${CHANNEL_MARKER_FILE};晋升要拿 pack --channel next 的那份目录`);
  }
  if (marker !== undefined && marker.channel !== 'next') {
    throw new Error(`这个目录属于 ${JSON.stringify(marker.channel)} 通道;晋升只从 next 的候选目录搬`);
  }
  const all = (overrides.members ?? packedMembers(directory)).map((member) => ({
    ...member,
    registry: member.registry ?? DEFAULT_REGISTRY,
  }));
  const only = overrides.only === undefined ? undefined : new Set(overrides.only);
  if (only !== undefined) {
    const missing = [...only].filter((name) => !all.some((member) => member.name === name));
    if (missing.length > 0) throw new Error(`--only 里有目录里没有的包:${missing.join('、')}`);
  }
  const members = only === undefined ? all : all.filter((member) => only.has(member.name));
  const byName = new Map(all.map((member) => [member.name, member]));

  // 全部成员先预检完,再动 registry:搬到一半才发现某个包不合格,已搬的那些收不回来。
  const planned = [];
  for (const member of members) {
    const current = tags(member.name, member.registry);
    const stable = current.get(CHANNEL_TAGS.latest);
    const candidate = current.get(CHANNEL_TAGS.next);
    if (stable === member.version && candidate === undefined) {
      log(`${member.name}@${member.version} 已经指向 latest,跳过`);
      continue;
    }
    if (candidate !== member.version) {
      // 目录里有全量成员,但只有发到 next 的那些才是候选;其余跳过。
      if (only?.has(member.name) === true) {
        throw new Error(`${member.name}: ${promoteProblem({ version: member.version, tags: current })}`);
      }
      log(`${member.name}@${member.version} 不在 next 上,跳过`);
      continue;
    }
    // 依赖仍是 next 上的候选时,先晋升依赖 —— 否则正式用户会被要求装一个还没晋升的包。
    for (const dependency of installDependencies(member.manifest)) {
      const target = byName.get(dependency);
      if (target === undefined) continue;
      if (tags(target.name, target.registry).get(CHANNEL_TAGS.next) !== undefined) {
        throw new Error(`${member.name} 依赖的 ${dependency} 仍是预发布(next);先晋升它`);
      }
    }
    const problem = promoteProblem({ version: member.version, tags: current });
    if (problem !== undefined) throw new Error(`${member.name}: ${problem}`);
    const state = registry(member.name, member.version, member.registry);
    if (state.kind !== 'present') {
      throw new Error(`${member.name}@${member.version} 不在 registry 上,不能晋升`);
    }
    if (state.integrity !== integrity(member.tarball)) {
      throw new Error(
        `${member.name}@${member.version} 的 registry 内容与打包目录不一致 —— 晋升的不是当初发布的那份字节\n`
        + `  registry: ${state.integrity}\n  packed:   ${integrity(member.tarball)}\n`
        + '找回当初发布用的打包目录,或者重新走一次候选发布。',
      );
    }
    planned.push(member);
  }

  let promoted = 0;
  for (const member of planned) {
    const head = `${member.name}@${member.version}: ${CHANNEL_TAGS.next} → ${CHANNEL_TAGS.latest}`;
    if (dryRun) {
      log(`${head}(演练,没动 registry)`);
      promoted += 1;
      continue;
    }
    execute(['dist-tag', 'add', `${member.name}@${member.version}`, CHANNEL_TAGS.latest, '--registry', member.registry]);
    execute(['dist-tag', 'rm', member.name, CHANNEL_TAGS.next, '--registry', member.registry]);
    const after = tags(member.name, member.registry);
    if (after.get(CHANNEL_TAGS.latest) !== member.version) {
      throw new Error(`${member.name}: 晋升后 ${CHANNEL_TAGS.latest} 没有指向 ${member.version}`);
    }
    if (after.get(CHANNEL_TAGS.next) !== undefined) {
      throw new Error(`${member.name}: 晋升后 ${CHANNEL_TAGS.next} 仍然指向 ${after.get(CHANNEL_TAGS.next)}`);
    }
    log(head);
    promoted += 1;
  }

  log(`\n${dryRun ? '演练' : '晋升'}完成:${members.length} 个候选成员,${promoted} ${dryRun ? '个会晋升' : '个已晋升'},${members.length - planned.length} 个不需要晋升`);
  return { promoted, skipped: members.length - planned.length };
}
