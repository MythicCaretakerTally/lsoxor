/**
 * 镜像装一遍:证明「用国内镜像的 pnpm 装得上、而且下一次还能校验」。
 *
 * 为什么单列一步:pnpm 11 在 install 前会按 `minimumReleaseAge` 校验**整份锁文件**,
 * 校验方式是向**当前配置的 registry** 要每个 `name@version` 的发布时间。镜像没同步
 * 某个版本时,这个版本查不到,校验就整体失败(ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION,
 * 理由写作 "version not present in registry manifest")。用户侧的表现是插件更新直接
 * 报错,而 npm 装的通道完全看不到这件事。
 *
 * 装法要跟用户侧同形:把 69 个 tarball 解成 workspace 成员,**我们自己的包走本地链接**,
 * 第三方依赖走镜像 —— 只有后者需要镜像同步,也只有它可能卡住用户。然后:
 *   1. `pnpm install --prod` 解析并写锁文件 —— 镜像上没有的版本在这里就红;
 *   2. `pnpm install --prod --frozen-lockfile` —— 这才是用户更新时真正跑的那条校验。
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { basename, join, relative } from 'node:path';
import { attempt, capture, runConcurrent } from './process.mjs';
import { packedIdentity, packedManifest, readChannelMarker, readPublishOrder } from './tarball.mjs';
import { probeSource } from './verify-installed.mjs';
import { readWorkspace } from './workspace.mjs';

/** 国内用户最常见的镜像;`--registry` 可换。 */
export const DEFAULT_MIRROR = 'https://registry.npmmirror.com';

/**
 * 与 pnpm 11 的默认值一致。写死而不是吃默认值:这条检查的判据必须是确定的,
 * 换 pnpm 版本不该改变它。
 */
export const MIRROR_MINIMUM_RELEASE_AGE_MINUTES = 1440;

/**
 * 一次性的镜像消费者目录。
 * @param root - 仓库根。
 * @returns 绝对路径(在 `.tmp/` 下,每次整个替换)。
 */
export function mirrorConsumerDirectory(root) {
  return join(root, '.tmp', 'release-mirror');
}

/**
 * 按 workspace 成员把 tarball 解到消费者里。
 * @param order - 上传次序里的 tarball 文件名。
 * @param directory - 打包目录。
 * @param consumer - 消费者根目录。
 * @returns 包名与宿主入口。
 */
function unpackMembers(order, directory, consumer) {
  const members = [];
  for (const filename of order) {
    const tarball = join(directory, filename);
    const manifest = packedManifest(tarball);
    const identity = packedIdentity(tarball);
    // 目录名只用来放文件;包身份以清单为准,和 npm 的 node_modules 布局无关。
    const folder = join(consumer, 'packages', identity.name.replace(/^@/u, '').replace(/\//gu, '-'));
    mkdirSync(folder, { recursive: true });
    // tar 会把 Windows 盘符里的冒号当远程主机分隔符,理由同 tarball.mjs。
    capture('tar', ['-xzf', basename(tarball), '-C', folder, '--strip-components=1'], { cwd: directory });
    // 消费者装一个包时不会装它的 devDependencies；这里的工作区会读每个成员的清单，
    // 私有的 executor 包恰好写在 dev 段里（workspace:*），不抹掉就会去镜像上找它们。
    const local = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'));
    if (local.devDependencies !== undefined) {
      delete local.devDependencies;
      writeFileSync(join(folder, 'package.json'), `${JSON.stringify(local, undefined, 2)}\n`);
    }
    const entry = typeof manifest.main === 'string'
      || (manifest.exports !== null && typeof manifest.exports === 'object' && manifest.exports['.'] !== undefined);
    members.push({ ...identity, entry });
  }
  return members;
}

/**
 * 用 pnpm 从镜像装一遍,并把锁文件再校验一遍。
 * @param options.root - 仓库根。
 * @param options.directory - 含 `publish-order.txt` 的打包目录。
 * @param options.channel - 这条目录的发布通道;给定时必须与 `channel.json` 一致。
 * @param options.registry - 依赖来源,默认国内镜像。
 * @param options.pnpm - pnpm 可执行文件。
 * @param options.log - 输出。
 */
export async function verifyMirror({
  root,
  directory,
  channel,
  registry = DEFAULT_MIRROR,
  pnpm = 'pnpm',
  log = console.log,
}) {
  const marker = readChannelMarker(directory);
  if (channel !== undefined) {
    if (marker === undefined) {
      throw new Error(`${directory} 里没有 channel.json;先跑 pack --channel ${channel} 重新打包`);
    }
    if (marker.channel !== channel) {
      throw new Error(`这个目录属于 ${JSON.stringify(marker.channel)} 通道,不能用 --channel ${channel} 验证`);
    }
  }
  const resolvedChannel = channel ?? marker?.channel;
  const excluded = Array.isArray(marker?.excluded) ? marker.excluded : [];
  const order = readPublishOrder(directory);
  const rootManifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  // 自家包由发布链自己发布与校验,不吃 24h 冷静期。全量发布时它们被 workspace
  // 链接,这条豁免无关紧要;`--only` 子集发布时依赖的组件可能刚发过,没有它
  // 镜像校验会在发布后 24 小时内一律失败。第三方包仍按 24h 校验。
  const internalNames = (await readWorkspace(root))
    .filter((member) => !member.private)
    .map((member) => member.name);

  const consumer = mirrorConsumerDirectory(root);
  await rm(consumer, { recursive: true, force: true });
  await mkdir(consumer, { recursive: true });
  const members = unpackMembers(order, directory, consumer);

  // 根只声明 workspace 成员:pnpm 会把这些包链接到消费者的 node_modules,
  // 这样 tarball 里 `^x.y.z` 的内部依赖由本地成员满足,不需要镜像上有刚发的版本。
  const dependencies = Object.fromEntries(members.map((member) => [member.name, 'workspace:*']));
  writeFileSync(join(consumer, 'package.json'), `${JSON.stringify({
    name: 'dsh-invest-release-mirror',
    private: true,
    type: 'module',
    // 让 corepack 挑仓库钉住的那个 pnpm;CI 里 `pnpm` 本身就是这个版本。
    ...(typeof rootManifest.packageManager === 'string' ? { packageManager: rootManifest.packageManager } : {}),
    dependencies,
  }, undefined, 2)}\n`);
  // pnpm 从**目录里**的 pnpm-workspace.yaml 读工作区设置;没有它时会往上找到仓库
  // 根那份,于是消费者会变成成员之一。`linkWorkspacePackages` 让 tarball 里的
  // 内部依赖范围也落到本地成员,`minimumReleaseAge` 把校验窗口钉成默认的 24h。
  writeFileSync(join(consumer, 'pnpm-workspace.yaml'), [
    'packages:',
    '  - "packages/*"',
    `minimumReleaseAge: ${MIRROR_MINIMUM_RELEASE_AGE_MINUTES}`,
    'minimumReleaseAgeExclude:',
    ...internalNames.map((name) => `  - ${JSON.stringify(name)}`),
    'linkWorkspacePackages: true',
    '',
  ].join('\n'));
  writeFileSync(join(consumer, '.npmrc'), `registry=${registry}\nfetch-timeout=60000\n`);

  log(`在 ${relative(root, consumer)} 里用 pnpm 装 ${order.length} 个 tarball(通道 ${resolvedChannel ?? '未标记'},第三方依赖从 ${registry} 取)…`);
  const env = { ...process.env, CI: 'true' };
  // `--prod`:消费者装别人的包时不会装 devDependencies,这里也必须一样,
  // 否则 tarball 清单里的 dev 边会把私有的 executor 包拉进来。
  const common = ['install', '--prod', '--ignore-scripts'];
  try {
    await runConcurrent(pnpm, common, { cwd: consumer, env });
  } catch (error) {
    throw new Error(`镜像解析失败:上面列的版本在镜像上不存在或不完整;先让镜像同步,或换一个依赖版本/镜像\n${error.message}`);
  }

  log('解析完成,再跑一次 --frozen-lockfile:');
  // 第二遍才是用户更新时真正跑的校验:`minimumReleaseAge` 会向镜像查锁文件里
  // 每个 `name@version` 的发布时间,查不到就整体失败。
  try {
    await runConcurrent(pnpm, [...common, '--frozen-lockfile'], { cwd: consumer, env });
  } catch (error) {
    throw new Error(`锁文件没过镜像的供应链校验 —— 用户更新时会看到同一条错误;上面列的版本查不到发布时间(多半是镜像没同步)\n${error.message}`);
  }

  writeFileSync(join(consumer, 'probe.mjs'), probeSource(members, excluded, resolvedChannel ?? ''));
  log('两遍都过了,自检:');
  await runConcurrent(process.execPath, ['probe.mjs'], { cwd: consumer });
}

/**
 * pnpm 在不在。缺它时给出可操作的说明,而不是让用户对着 ENOENT 猜。
 * @param pnpm - pnpm 可执行文件。
 */
export function assertPnpm(pnpm = 'pnpm') {
  const result = attempt(pnpm, ['--version']);
  if (result.status !== 0) {
    throw new Error(`找不到可用的 pnpm(${pnpm});镜像校验要用它,先装 pnpm 或把 PATH 指对`);
  }
}
