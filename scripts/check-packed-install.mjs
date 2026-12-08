#!/usr/bin/env node
/**
 * 把当前 checkout 的**每个可发布包**打成 tarball，装进一个空消费者，再证明
 * 「用户装出来的那棵树」里运行期依赖是齐的。
 *
 * 为什么不能靠链接目录的那套 e2e：`dsh plugin add <包目录>` 让 Node 从仓库里
 * 往上走，仓库的 devDependencies 会替缺声明的包兜底（ccxt 就这样藏了很久）。
 * 只有装 tarball 才会暴露「包声明了但没被装」和「包根本忘了声明」。
 *
 * 判据三条：
 *   1. 每个包声明的 `dependencies` 从**它自己的位置**解析得到；
 *   2. 声明了宿主入口的包，`import` 得动（静态依赖缺失会在这里炸）；
 *   3. 动态加载的 ccxt 只能靠跑一次发现来证明：curated 六个之外还有长尾。
 *
 * 用法：`pnpm run e2e:packed-install`，或 `node scripts/check-packed-install.mjs`。
 */
import { spawnSync } from 'node:child_process';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { npmCommand, pnpmCommand } from './release/process.mjs';
import { readWorkspace } from './release/workspace.mjs';

const root = resolve(import.meta.dirname, '..');
const workdir = join(root, '.tmp', 'packed-install');
const tarballDir = join(workdir, 'tarballs');
const consumerDir = join(workdir, 'consumer');
/** 装完之后的自检源码；写进消费者目录，按消费者的 node_modules 解析。 */
const PROBE = 'probe.mjs';

/** 打印一行并退出 1。 */
function fail(message) {
  console.error(`✗ ${message}`);
  process.exit(1);
}

/**
 * 跑一条命令，失败时把输出带出来。
 * @param {string} command - 可执行文件。
 * @param {readonly string[]} args - 参数。
 * @param {{ cwd?: string, quiet?: boolean }} options - 运行选项。
 */
function run(command, args, options = {}) {
  const result = spawnSync(command, [...args], {
    cwd: options.cwd ?? root,
    encoding: 'utf8',
    stdio: options.quiet === true ? 'pipe' : 'inherit',
  });
  if (result.error !== undefined) throw result.error;
  if (result.status !== 0) {
    const detail = options.quiet === true ? `\n${result.stdout ?? ''}\n${result.stderr ?? ''}` : '';
    throw new Error(`${command} ${args.join(' ')} 退出码 ${String(result.status)}${detail}`);
  }
}

/** 一个包的宿主入口是否存在。 */
function hasEntry(manifest) {
  return typeof manifest.main === 'string'
    || (manifest.exports !== null && typeof manifest.exports === 'object' && manifest.exports['.'] !== undefined);
}

/**
 * 自检源码：从消费者的 node_modules 出发，不 import 仓库里的任何东西。
 * 生成的 JSON 只放 name / deps / entry，不放路径。
 */
function probeSource(packages) {
  return `// 由 scripts/check-packed-install.mjs 生成：装完之后的运行期依赖自检。
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'

const packages = ${JSON.stringify(packages, undefined, 2)}
const problems = []

function packageDir(name, from) {
  let current = from
  for (;;) {
    const candidate = join(current, 'node_modules', ...name.split('/'))
    if (existsSync(join(candidate, 'package.json'))) return candidate
    const parent = dirname(current)
    if (parent === current) return undefined
    current = parent
  }
}

const rootDir = process.cwd()
for (const pkg of packages) {
  const installed = packageDir(pkg.name, rootDir)
  if (installed === undefined) {
    problems.push(\`\${pkg.name} 装不上\`)
    continue
  }
  for (const dep of pkg.deps) {
    if (packageDir(dep, installed) === undefined) {
      problems.push(\`\${pkg.name} 声明了 \${dep}，但装完的树里解析不到\`)
    }
  }
  if (!pkg.entry) continue
  try {
    await import(pkg.name)
  } catch (error) {
    problems.push(\`\${pkg.name} 的宿主半 import 失败：\${error instanceof Error ? error.message : String(error)}\`)
  }
}

// ccxt 是动态加载的，静态 import 与依赖解析都看不出它缺没缺；只能跑一次发现。
const ccxt = packages.find((one) => one.name === 'dsh-invest-provider-ccxt')
if (ccxt !== undefined) {
  const venues = []
  const warnings = []
  const ctx = {
    effect(callback) { return callback() },
    logger() { return { warn: (message) => warnings.push(message), info() {} } },
    invest: {
      provideVenue(manifest) {
        venues.push(manifest.id)
        const handle = () => {
          const index = venues.indexOf(manifest.id)
          if (index >= 0) venues.splice(index, 1)
        }
        handle.replace = () => {}
        return handle
      },
    },
  }
  try {
    const { applyWith } = await import('dsh-invest-provider-ccxt')
    applyWith(ctx, {})
    for (let tick = 0; tick < 600 && venues.length < 20; tick += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    if (venues.length < 20) {
      problems.push(\`ccxt 只注册了 \${venues.length} 个 venue（期望至少 20，长尾靠 ccxt 发现）\` + (warnings.length === 0 ? '' : \`；宿主警告：\${warnings.join(' | ')}\`))
    } else {
      console.log(\`  · ccxt 注册 \${venues.length} 个 venue（含长尾）\`)
    }
  } catch (error) {
    problems.push(\`ccxt 发现跑不起来：\${error instanceof Error ? error.message : String(error)}\`)
  }
}

if (problems.length > 0) {
  for (const one of problems) console.error(\`  ✗ \${one}\`)
  process.exit(1)
}
console.log(\`  ✓ \${packages.length} 个包的运行期依赖都能解析，宿主半都能 import\`)
`;
}

async function main() {
  await rm(workdir, { recursive: true, force: true });
  await mkdir(tarballDir, { recursive: true });
  await mkdir(consumerDir, { recursive: true });

  const members = (await readWorkspace(root)).filter((member) => member.private !== true);
  if (members.length === 0) fail('workspace 里没有可发布的包');

  console.log(`打包 ${members.length} 个包（.tmp/packed-install/tarballs）…`);
  const pnpm = pnpmCommand();
  for (const member of members) {
    try {
      run(pnpm[0], [
        ...pnpm.slice(1),
        '--dir', join(root, member.directory),
        'pack', '--pack-destination', tarballDir,
      ], { quiet: true });
    } catch (error) {
      fail(`${member.name} 打包失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }
  const tarballs = (await readdir(tarballDir))
    .filter((file) => file.endsWith('.tgz'))
    .sort()
    .map((file) => join(tarballDir, file));
  if (tarballs.length !== members.length) {
    fail(`打包产出 ${tarballs.length} 个 tarball，期望 ${members.length} 个`);
  }

  await writeFile(
    join(consumerDir, 'package.json'),
    `${JSON.stringify({ name: 'dsh-invest-packed-consumer', private: true, type: 'module' }, undefined, 2)}\n`,
    'utf8',
  );

  console.log('装进空消费者（npm 会把 tarball 与它们的 peer 一起铺平）…');
  const npm = npmCommand();
  try {
    run(npm, [
      'install',
      '--no-audit',
      '--no-fund',
      '--ignore-scripts',
      '--package-lock=false',
      '--registry', 'https://registry.npmjs.org/',
      '--fetch-timeout=30000',
      '--fetch-retries=2',
      ...tarballs,
    ], { cwd: consumerDir });
  } catch (error) {
    fail(`装 tarball 失败：${error instanceof Error ? error.message : String(error)}`);
  }

  const packages = members.map((member) => ({
    name: member.name,
    deps: Object.keys(member.manifest.dependencies ?? {}),
    entry: hasEntry(member.manifest),
  }));
  await writeFile(join(consumerDir, PROBE), probeSource(packages), 'utf8');
  console.log('自检：');
  run(process.execPath, [PROBE], { cwd: consumerDir });
}

main().catch((error) => {
  fail(error instanceof Error ? error.message : String(error));
});
