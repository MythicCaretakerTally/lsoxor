/**
 * 装一遍:把刚打出来的 tarball 装进一个**一次性的消费者**,再自检。
 *
 * 这是唯一能证明"用户装得上"的检查 —— 打包目录自洽、publish 三态都对,都推不出
 * "`npm install` 能把这棵树拼起来"。最典型的失败是 workbench 的 `^x.y.z` 范围指向
 * 一个还没发出去的 provider 版本:那种错在 registry 那一侧报,和我们自己的代码无关。
 *
 * 与 DeepSeek Harness 0.2.1-rc.3 的发布脚本同结构。
 *
 * 刻意不做的事:不安装 agent 的可执行入口、不跑浏览器面。我们的包是 host 半插件,
 * 没有可执行入口;浏览器半要靠 dsh 的模块加载器,不在这里验。
 */
import { writeFileSync } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { npmCommand, runConcurrent } from './process.mjs';

/** 包都没声明 `publishConfig.registry` 时的默认源。 */
const PUBLISH_REGISTRY = 'https://registry.npmjs.org/';
import { CHANNEL_MARKER_FILE, packedIdentity, packedManifest, readChannelMarker, readPublishOrder } from './tarball.mjs';

/**
 * 自检脚本的源码。
 *
 * 只验三件装完才成立的事:每个包解析得到;每个包指向 workspace 内部成员的依赖也
 * 解析得到(有 `main` / `exports["."]` 的再 import 一次);声明了 `bin` 的包,那条
 * 命令真的落到了消费者的 `.bin/`。第三件是 CLI 唯一的"装得上"证据 —— 它没有
 * `main`,前两件对它恒真。
 * @param packages - 打包目录里的包与它们是否有宿主入口。
 * @param excluded - 不属于这条通道、装出来就不该出现的包名。
 * @param channel - 通道名(只用于报错文案)。
 * @returns 一段可以直接跑的 ESM 源码。
 */
export function probeSource(packages, excluded = [], channel = '') {
  return `// 由 scripts/release/verify-installed.mjs 生成:装完之后的解析自检。
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

const require = createRequire(import.meta.url)
const spec = ${JSON.stringify(packages, undefined, 2)}
const excluded = ${JSON.stringify(excluded)}
const internal = new Set(spec.map((one) => one.name))
const problems = []
let binCount = 0

for (const name of excluded) {
  // 别的通道的包不该被这条通道的安装树拉进来:依赖边是隔离边界,tag 不是。
  try {
    require.resolve(\`\${name}/package.json\`)
    problems.push(\`\${name} 不该出现在 \${${JSON.stringify(channel)}} 通道的安装树里\`)
  } catch {
    /* 解析不到才是对的。 */
  }
}

for (const pkg of spec) {
  let manifestPath
  try {
    manifestPath = require.resolve(\`\${pkg.name}/package.json\`)
  } catch (error) {
    problems.push(\`\${pkg.name} 解析不到:\${error.message}\`)
    continue
  }
  const manifest = require(manifestPath)
  for (const section of ['dependencies', 'optionalDependencies', 'peerDependencies']) {
    for (const dep of Object.keys(manifest[section] ?? {})) {
      if (!internal.has(dep)) continue
      try {
        require.resolve(\`\${dep}/package.json\`, { paths: [dirname(manifestPath)] })
      } catch {
        problems.push(\`\${pkg.name} 的 \${section}.\${dep} 解析不到\`)
      }
    }
  }
  if (pkg.entry) {
    try {
      await import(pkg.name)
    } catch (error) {
      problems.push(\`\${pkg.name} 的宿主半 import 失败:\${error.message}\`)
    }
  }
  const bins = typeof manifest.bin === 'string' ? { [pkg.name]: manifest.bin } : (manifest.bin ?? {})
  for (const bin of Object.keys(bins)) {
    // npm 把每个依赖的 bin 链到消费者的 .bin/;全局安装时那条链就是 PATH 上的命令。
    if (!existsSync(join(process.cwd(), 'node_modules', '.bin', bin))) {
      problems.push(\`\${pkg.name} 的 bin \${bin} 没有落到 node_modules/.bin —— 用户装完也没有这条命令\`)
    } else {
      binCount += 1
    }
  }
}

if (problems.length > 0) {
  for (const one of problems) console.error(\`  ✗ \${one}\`)
  process.exit(1)
}
console.log(\`  ✓ \${spec.length} 个包都装得上、依赖都解析得到\${spec.some((one) => one.entry) ? ',宿主半都能 import' : ''}\${binCount > 0 ? \`,\${binCount} 条命令落到了 node_modules/.bin\` : ''}\`)
`;
}

/**
 * 一次性消费者目录。
 * @param root - 仓库根。
 * @returns 绝对路径(在 `.tmp/` 下,每次整个替换)。
 */
export function consumerDirectory(root) {
  return join(root, '.tmp', 'release-consumer');
}

/**
 * 从一个打包目录装一遍并自检。
 * @param options.root - 仓库根。
 * @param options.directory - 含 `publish-order.txt` 的打包目录。
 * @param options.channel - 这条目录的发布通道;给定时必须与 `channel.json` 一致。
 * @param options.npm - npm 可执行文件。
 * @param options.log - 输出。
 */
export async function verifyInstalled({ root, directory, channel, npm = npmCommand(), log = console.log }) {
  const marker = readChannelMarker(directory);
  if (channel !== undefined) {
    if (marker === undefined) {
      throw new Error(`${directory} 里没有 ${CHANNEL_MARKER_FILE};先跑 pack --channel ${channel} 重新打包`);
    }
    if (marker.channel !== channel) {
      throw new Error(`这个目录属于 ${JSON.stringify(marker.channel)} 通道,不能用 --channel ${channel} 验证`);
    }
  }
  const resolvedChannel = channel ?? marker?.channel;
  const excluded = Array.isArray(marker?.excluded) ? marker.excluded : [];
  const order = readPublishOrder(directory);
  // 装的时候用**包自己要发布到的那一个源**:开发机的 ~/.npmrc 常指向镜像
  // (本项目实测是 registry.npmmirror.com),镜像滞后或缺包时这一步会挂在那里
  // 一动不动 —— 而我们要回答的问题是"从公开源装得上吗"。
  let registry = PUBLISH_REGISTRY;
  const packages = order.map((filename) => {
    const tarball = join(directory, filename);
    const manifest = packedManifest(tarball);
    if (typeof manifest.publishConfig?.registry === 'string') registry = manifest.publishConfig.registry;
    const entry = typeof manifest.main === 'string'
      || (manifest.exports !== null && typeof manifest.exports === 'object' && manifest.exports['.'] !== undefined);
    return { ...packedIdentity(tarball), entry };
  });

  const consumer = consumerDirectory(root);
  await rm(consumer, { recursive: true, force: true });
  await mkdir(consumer, { recursive: true });
  writeFileSync(join(consumer, 'package.json'), `${JSON.stringify({
    name: 'dsh-invest-release-consumer',
    private: true,
    type: 'module',
  }, undefined, 2)}\n`);

  log(`在 ${relative(root, consumer)} 里装 ${order.length} 个 tarball(通道 ${resolvedChannel ?? '未标记'},依赖从 ${registry} 取,会有下载)…`);
  await runConcurrent(npm, [
    'install',
    '--no-audit',
    '--no-fund',
    // 装的是别人写的包,安装脚本一律不跑:这一步验的是"装得上",不是"信任它"。
    '--ignore-scripts',
    '--package-lock=false',
    // 固定 registry,理由见上面取 `registry` 的地方。
    '--registry', registry,
    // 卡住的 registry 比失败的 registry 更糟:超时就报错,让人看见。
    '--fetch-timeout=30000',
    '--fetch-retries=2',
    ...order.map((filename) => join(directory, filename)),
  ], { cwd: consumer });

  writeFileSync(join(consumer, 'probe.mjs'), probeSource(packages, excluded, resolvedChannel ?? ''));
  log('装完了,自检:');
  await runConcurrent(process.execPath, ['probe.mjs'], { cwd: consumer });
}
