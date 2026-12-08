/**
 * 把本包注册成 dsh profile 的插件(开发态)。
 *
 * 为什么先 `remove` 再 `add`:`add` 对已存在的行可能只是更新、也可能报错,取决于
 * 版本;而开发者真正想要的是「让 profile 指向我**现在**这份工作区」。先删再加
 * 让这件事与当前状态无关,重复跑也安全。删除失败是正常的(还没装过),所以忽略它。
 *
 * ## 注册的必须是**包目录**,不是仓库根
 *
 * 本仓库是 pnpm workspace,可发布的包在 `packages/dsh-invest`;仓库根只有一份
 * private 的聚合清单,**没有 `dsh` 元数据**。宿主按依赖名读到的若是仓库根,会报
 * `declares no dsh.bundle in its package.json` 并**跳过整个 bundle** —— 界面上什么
 * 都不会出现,看起来就像「装了但没生效」。
 *
 * 所以这里用脚本自己所在的目录(而不是 `.`)作为安装目标:`dsh plugin add .` 的
 * 结果取决于调用者的 cwd,而 cwd 正是最容易被换掉的东西。注册完还会回读
 * profile 的依赖 spec,指向别处就**响亮地失败**,而不是留给用户去猜。
 *
 * ## Desktop 用户的例外
 *
 * `desktop` profile 由 Electron 应用独占管理,命令行改它会被拒绝。那种情况必须走
 * 应用内的「插件」页 —— 这里只做提示(并打印本包的绝对路径),不替用户猜。
 * @module dsh-invest/scripts/register
 */

import { execFileSync } from 'node:child_process';
import { readFile, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveDshBin } from './dsh-bin.mjs';

/** 本脚本要用的 dsh（`DSH_BIN` 可覆盖）。 */
const DSH = resolveDshBin();

/** profile 名(可用 DSH_PROFILE 覆盖)。 */
const PROFILE = process.env.DSH_PROFILE ?? 'web';

/** 本包目录(绝对路径);`..` 是 scripts/ 的上一级。 */
const PACKAGE_DIR = resolve(fileURLToPath(new URL('..', import.meta.url)));

/** profile 目录 —— 与 dsh 自己的 `$DSH_HOME/profiles/<name>` 一致(desktop 不走这里)。 */
const PROFILE_DIR = join(process.env.DSH_HOME ?? join(homedir(), '.dsh'), 'profiles', PROFILE);

const pkg = JSON.parse(await readFile(join(PACKAGE_DIR, 'package.json'), 'utf8'));

try {
  const version = execFileSync(DSH, ['--version'], { encoding: 'utf8' }).trim();
  console.log(`[register] dsh: ${DSH} (${version})`);
} catch {
  console.warn(`[register] 找不到可执行的 dsh：${DSH}。用 DSH_BIN 指定路径，或先安装 @deepseek-ai/dsh。`);
}

/**
 * 跑一条 dsh 子命令。
 * @param args - 参数表。
 * @param options - `quiet` 为 true 时不回显 dsh 自己的输出。
 * @returns 退出码(命令不存在时为 undefined)。
 */
function dsh(args, { quiet = false } = {}) {
  try {
    execFileSync(DSH, args, { stdio: quiet ? 'ignore' : 'inherit' });
    return 0;
  } catch (error) {
    return typeof error.status === 'number' ? error.status : undefined;
  }
}

/**
 * 读 profile 清单里某个依赖的 spec。
 * @param name - 依赖名。
 * @returns spec 字符串;清单读不到或没有这条依赖时为 undefined。
 */
async function registeredSpec(name) {
  try {
    const manifest = JSON.parse(await readFile(join(PROFILE_DIR, 'package.json'), 'utf8'));
    const spec = manifest?.dependencies?.[name];
    return typeof spec === 'string' ? spec : undefined;
  } catch {
    return undefined;
  }
}

/**
 * 把 `link:` / `file:` spec 解析成绝对目录。
 * @param spec - profile 里记录的本地依赖 spec。
 * @returns 绝对目录。
 */
function localSpecDir(spec) {
  const rest = spec.slice(spec.indexOf(':') + 1);
  const expanded = rest.startsWith('~/') ? join(homedir(), rest.slice(2)) : rest;
  return resolve(PROFILE_DIR, expanded);
}

if (dsh(['--version'], { quiet: true }) === undefined) {
  console.error('[register] PATH 里找不到 dsh。请先安装 DeepSeek Harness,或把它的 bin 加进 PATH。');
  process.exit(1);
}

if (PROFILE === 'desktop') {
  console.error(
    '[register] desktop profile 由 Electron 应用独占管理,命令行改不了它。\n'
    + '  请改用应用内的「插件」页:添加插件 → 填下面这个**包目录** → 安装 → 立即启用。\n'
    + `    ${PACKAGE_DIR}\n`
    + '  不要填仓库根:它没有 dsh 元数据,宿主会跳过整个 bundle(declares no dsh.bundle)。',
  );
  process.exit(1);
}

// 第一次安装时 remove 必然失败 —— 那不是错误。
dsh(['plugin', '--profile', PROFILE, 'remove', pkg.name], { quiet: true });

const code = dsh(['plugin', '--profile', PROFILE, 'add', PACKAGE_DIR]);
if (code !== 0) {
  console.error(`[register] 注册失败(退出码 ${String(code)})。`);
  process.exit(code ?? 1);
}

/*
 * 回读 profile 的依赖 spec。
 *
 * `dsh plugin add` 只要退出 0 就算成功,但「加进去的是哪一份目录」它不保证 ——
 * 仓库从单包变成 workspace 之后,旧的 `link:<仓库根>` 会一直留着,而宿主读它是
 * 「没有 dsh.bundle」并跳过整个 bundle(日志一行警告,界面无变化)。所以把这条判据
 * 放在注册的**出口** —— 那是唯一能当场撞上它的地方。
 */
const spec = await registeredSpec(pkg.name);
if (spec === undefined) {
  console.error(`[register] profile "${PROFILE}" 的清单里没有 ${pkg.name} 的依赖声明。`);
  process.exit(1);
}
if (spec.startsWith('link:') || spec.startsWith('file:')) {
  const registered = localSpecDir(spec);
  const [want, got] = await Promise.all([
    realpath(PACKAGE_DIR).catch(() => PACKAGE_DIR),
    realpath(registered).catch(() => registered),
  ]);
  if (got !== want) {
    console.error(
      `[register] profile 指向的不是本包目录:\n`
      + `    期望: ${PACKAGE_DIR}\n`
      + `    实际: ${registered}\n`
      + '  仓库根只有 private 聚合清单,没有 dsh 元数据;宿主会报 declares no dsh.bundle 并跳过它。\n'
      + `  修正: dsh plugin --profile ${PROFILE} remove ${pkg.name} && dsh plugin --profile ${PROFILE} add ${PACKAGE_DIR}`,
    );
    process.exit(1);
  }
} else {
  console.log(`[register] ${pkg.name} 是按 registry spec 安装的(${spec}),本地目录不参与解析。`);
}

console.log(
  `\n[register] 已把 ${pkg.name} 注册到 profile "${PROFILE}"。\n`
  + '  下一步:重启 dsh 让 host 半加载(host 半是 Node 模块,不随页面刷新重载):\n'
  + '    pnpm dev:web\n'
  + '  然后打开启动时打印的带 token 的 URL。',
);
