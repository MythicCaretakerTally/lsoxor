/**
 * 打包:把一次要发的所有包打进**一个目录**,并按发布次序写下 `publish-order.txt`。
 *
 * 这一步是发布的边界:它不碰凭据,产出的字节就是之后要上传的字节。后续的
 * `publish` 只认这个目录,不再问 checkout"这次要发什么"—— 否则打包之后有人改了
 * 清单,上传的就和验过的不是同一份东西了。
 *
 * 与 DeepSeek Harness 0.2.1-rc.3 的发布脚本同结构。
 */
import { writeFileSync } from 'node:fs';
import { mkdir, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pnpmCommand, runConcurrent } from './process.mjs';
import {
  PUBLISH_ORDER_FILE, packedIdentity, packedManifest, tarballFiles, tarballName, tarballText,
  validateBins, validatePayload, writeChannelMarker,
} from './tarball.mjs';

/** 没写 `--out` 时的输出目录。 */
export const DEFAULT_OUTPUT = 'dist/npm';

/**
 * 打一个包,并检查它是不是我们要发的那一个。
 * @param root - 仓库根。
 * @param member - 成员。
 * @param destination - 输出目录(绝对路径)。
 * @returns tarball 文件名。
 */
async function packMember(root, member, destination) {
  const invocation = pnpmCommand();
  await runConcurrent(invocation[0], [
    ...invocation.slice(1), '--dir', join(root, member.directory), 'pack', '--pack-destination', destination,
  ]);

  const filename = tarballName(member);
  const tarball = join(destination, filename);
  if ((await stat(tarball).catch(() => undefined)) === undefined) {
    throw new Error(`${member.name} 没有产出 ${tarball}`);
  }

  // 四件事只能在**打包之后**验:发出去的到底是哪一份清单、内容有没有夹带、
  // workspace 协议有没有被改写成真版本、声明的 bin 有没有真的打进去。
  // 前两件在 checkout 里看都是对的。
  const packed = packedIdentity(tarball);
  if (packed.name !== member.name || packed.version !== member.version) {
    throw new Error(`${filename} 自称 ${packed.name}@${packed.version},清单里是 ${member.name}@${member.version}`);
  }
  const files = tarballFiles(tarball);
  validatePayload(files, member.name);

  const manifest = packedManifest(tarball);
  validateBins(files, manifest, (inside) => tarballText(tarball, inside), member.name);
  for (const section of ['dependencies', 'optionalDependencies', 'peerDependencies']) {
    for (const [target, spec] of Object.entries(manifest[section] ?? {})) {
      if (!String(spec).startsWith('workspace:')) continue;
      // pnpm 打包时应当把 workspace: 改写成真版本。没改写的话,用户 `npm install`
      // 会直接报 "unsupported URL type" —— 而这个错只有装上的人会看到。
      throw new Error(`${filename} 里 ${section}.${target} 还是 workspace: 协议(${spec}),pnpm 没有改写`);
    }
  }
  return filename;
}

/**
 * 按发布次序打包,写完顺序文件。
 * @param options.root - 仓库根。
 * @param options.plan - 已通过检查的发布计划。
 * @param options.destination - 输出目录;会被整个替换。
 * @param options.plan.channel - 打包的通道;决定成员集合与 `channel.json`。
 * @param options.log - 输出。
 * @returns 按上传次序排列的 tarball 文件名。
 */
export async function packRelease({ root, plan, destination, log = console.log }) {
  if (plan.channel === undefined) {
    throw new Error('打包必须指定发布通道(--channel latest|next):两条通道的成员集合不同,不能混进一个目录');
  }
  await rm(destination, { recursive: true, force: true });
  await mkdir(destination, { recursive: true });

  const order = [];
  for (const member of plan.ordered) {
    order.push(await packMember(root, member, destination));
    log(`  ${member.name}@${member.version} → ${order[order.length - 1]}`);
  }
  writeFileSync(join(destination, PUBLISH_ORDER_FILE), `${order.join('\n')}\n`);
  writeChannelMarker(destination, {
    channel: plan.channel,
    members: plan.ordered.map((member) => `${member.name}@${member.version}`),
    excluded: plan.excluded ?? [],
  });
  log(`\n打包完成:通道 ${plan.channel},${order.length} 个 tarball 在 ${resolve(destination)},上传次序已写进 ${PUBLISH_ORDER_FILE}`);
  return order;
}
