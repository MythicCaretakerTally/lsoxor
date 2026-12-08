/**
 * 包可用性验证(发布前必跑,与 `scripts/verify.mjs` 分工不同)。
 *
 * `verify.mjs` 回答「代码接对了没有」(行为);本脚本回答
 * **「用户从 registry 装上之后能装上、加载得起来吗」**(包装)。两者都要过才能发布:
 * 行为全对但 `files` 漏了入口,用户装到的是一个加载不了的包。
 *
 * 四组判据:
 *  1. **清单自洽** —— `main` / `exports` / `dsh.bundle.patch` 指向的文件真的存在;
 *  2. **宿主契约** —— `lib/client.js` 的 ModuleLoader id == 包名(Desktop 就是这么校验的),
 *     且 `cordis.patch.yml` 指向本包;
 *  3. **运行时依赖已声明** —— 两个产物里的**外部** import/require 都在
 *     dependencies/peerDependencies 里。这条抓的正是「本地 node_modules 齐全、
 *     用户机器上却加载失败」;
 *  4. **打包内容** —— `pnpm pack` 的清单完整(两个入口 + patch + 图标 + 文档),
 *     且**不含** sourcemap 与源码(map 内嵌全部源码,只该留在本机)。
 * @module dsh-invest/scripts/verify-plugin
 */

import { readFile, readdir, stat } from 'node:fs/promises';
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { builtinModules } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const failures = [];

/**
 * 记录一条断言结果。
 * @param ok - 是否通过。
 * @param label - 断言的可读描述。
 * @param detail - 失败时的现场。
 */
function check(ok, label, detail = '') {
  if (ok) {
    console.log(`  ✓ ${label}`);
    return;
  }
  console.error(`  ✗ ${label}${detail === '' ? '' : ` —— ${detail}`}`);
  failures.push(label);
}

/** 文件存在且是普通文件。 */
async function exists(path) {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

const pkg = JSON.parse(await readFile('package.json', 'utf8'));

// ---------- 1) 清单自洽 ----------

console.log('清单自洽:');
check(await exists(pkg.main), `main 指向的文件存在(${pkg.main})`);

/*
 * 字符串导出也算一条类型面：`import type { X } from 'pkg/sub'` 时 TypeScript 会先
 * 在相邻位置找 `.d.ts`，找不到就报「没有声明文件」。白名单里只放**没有类型面**
 * 的导出（浏览器半由宿主 loader 消费，消费者不会 import 它的类型）。
 */
const EXPORT_TYPES_EXEMPT = new Set(['./client']);

for (const [key, target] of Object.entries(pkg.exports ?? {})) {
  // 通配导出(`./locale/*.json`)没有可 stat 的字面量目标,改由下面的 locale 检查覆盖。
  if (key.includes('*')) continue;
  if (typeof target === 'string') {
    if (target.includes('*')) continue;
    check(await exists(target), `exports["${key}"] 指向的文件存在(${target})`);
    if (!EXPORT_TYPES_EXEMPT.has(key) && target.endsWith('.js')) {
      const types = target.replace(/\.js$/, '.d.ts');
      check(await exists(types), `exports["${key}"] 的相邻类型声明存在(${types})`);
    }
    continue;
  }
  if (target === null || typeof target !== 'object') continue;
  for (const [condition, path] of Object.entries(target)) {
    if (typeof path !== 'string' || path.includes('*')) continue;
    check(await exists(path), `exports["${key}"].${condition} 指向的文件存在(${path})`);
  }
}
const patchPath = pkg.dsh?.bundle?.patch;
check(typeof patchPath === 'string', '声明了 dsh.bundle.patch', String(patchPath));
if (typeof patchPath === 'string') {
  check(await exists(patchPath), `bundle patch 文件存在(${patchPath})`);
}
check(pkg.dsh?.client?.platform === 'web', '声明了 dsh.client.platform = web', String(pkg.dsh?.client?.platform));
check(
  pkg.exports?.['./client'] !== undefined,
  '声明了 exports["./client"] —— 缺了它 client-modules 会拒绝这份 dsh.client 声明',
);

/*
 * 插件展示元数据。
 *
 * `icon` 必须是真文件:插件管理页读的是 manifest 的 `icon` 字段(而不是「包根有个
 * icon.svg」这个巧合),所以文件在、字段没写,界面上就是没有图标。
 * 256 KiB 上限来自 harness 的 manifest 契约(`DshPackageManifest.icon`)。
 */
const iconPath = pkg.icon;
check(typeof iconPath === 'string' && iconPath !== '', '声明了 icon 字段(插件管理页据此显示图标)', String(iconPath));
if (typeof iconPath === 'string' && iconPath !== '') {
  check(await exists(iconPath), `icon 指向的文件存在(${iconPath})`);
  try {
    const size = (await stat(iconPath)).size;
    check(size > 0 && size <= 256 * 1024, 'icon 非空且不超过 256 KiB', `${size} bytes`);
  } catch {
    check(false, 'icon 体积可读', iconPath);
  }
}

/*
 * locale 字典。
 *
 * harness 的 `dictionariesOf` 会 `readdirSync(locale/)`,然后**逐个走 exports map**
 * 解析每个 `.json`。于是两种失败都会当场炸掉元数据读取:文件在但没导出;或
 * 导出了但文件名不是语言 id。英文是锚点,缺了整块元数据都不读。
 */
console.log('locale 字典:');
let localeFiles = [];
try {
  localeFiles = (await readdir('locale')).filter((one) => one.endsWith('.json')).sort();
} catch {
  check(false, 'locale/ 目录存在', 'locale/');
}
check(localeFiles.includes('en.json'), 'locale/en.json 存在(harness 的元数据锚点)', localeFiles.join(', '));
for (const file of localeFiles) {
  const exported = pkg.exports?.['./locale/*.json'] !== undefined;
  check(exported, `locale/${file} 通过 exports["./locale/*.json"] 可解析(否则元数据读取会抛错)`);
  const language = file.slice(0, -5);
  check(/^[A-Za-z][A-Za-z0-9-]*$/.test(language), `locale/${file} 的文件名是语言 id`, language);
  try {
    const parsed = JSON.parse(await readFile(`locale/${file}`, 'utf8'));
    const meta = parsed?.meta ?? {};
    const blank = ['title', 'description'].filter((key) => key in meta
      && (typeof meta[key] !== 'string' || meta[key].trim() === ''));
    check(blank.length === 0, `locale/${file} 的 meta 字段非空(harness 对空串直接抛错)`, blank.join(', '));
  } catch (error) {
    check(false, `locale/${file} 是合法 JSON`, String(error).slice(0, 200));
  }
}


// ---------- 2) 宿主契约 ----------

console.log('宿主契约:');
const clientJs = await readFile('lib/client.js', 'utf8');
const expectedId = `window.__ModuleLoader__.load({ id: ${JSON.stringify(pkg.name)},`;
check(clientJs.startsWith(expectedId), `lib/client.js 的 ModuleLoader id 等于包名(${pkg.name})`);

const patch = await readFile(patchPath, 'utf8');
check(patch.includes(pkg.name), `cordis.patch.yml 里出现包名(${pkg.name})`);
// insert 行的 name 必须是完整包名(未加 scope 时就是包名本身)。
check(
  new RegExp(`name:\\s*['"]?${pkg.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['"]?\\s*$`, 'm').test(patch),
  'cordis.patch.yml 的 insert 行 name 是完整包名',
);

// ---------- 3) 运行时依赖已声明 ----------

console.log('运行时依赖:');
const hostJs = await readFile(pkg.main, 'utf8');
/**
 * 从产物里抽出外部模块请求(相对路径与 node 内置不算)。
 *
 * 两种产物形态分开扫,因为**字符串里也会出现 `from '...'`**:Vela 的报错文案里就有
 * 一句 `import { LwcRenderer } from 'vela/renderers/lwc'`,而注释里还出现过
 * `from "NOTHING lower exists"` —— 按 `from x` 通扫会把这些散文当成未声明的依赖。
 * `lib/client.js` 是 CJS factory,实际的外部请求只可能是 `require(...)`;`lib/index.js`
 * 是 ESM,才有 `from "..."`。判据因此各按自己的形态扫,而不是放宽成"看起来像包名就查"。
 * @param source - 产物源码。
 * @param mode - `'cjs'`(只扫 require)或 `'esm'`(require 与 from 都扫)。
 * @returns 外部模块名(去重,保持出现顺序)。
 */
function externalsOf(source, mode) {
  // CJS 产物里的模块请求是 `require(...)`;动态 `import(...)` 在 bundle 里也可能
  // 幸存(未拆分的懒加载),一并扫。
  const pattern = mode === 'cjs'
    ? /(?:require\(|import\()["']([^"']+)["']/g
    : /(?:require\(|from\s+|import\()["']([^"']+)["']/g;
  const out = new Set();
  for (const m of source.matchAll(pattern)) {
    const spec = m[1];
    if (spec.startsWith('.') || spec.startsWith('/') || spec.startsWith('node:')) continue;
    if (builtinModules.includes(spec)) continue;
    out.add(spec);
  }
  return [...out];
}
const declared = new Set([
  ...Object.keys(pkg.dependencies ?? {}),
  ...Object.keys(pkg.peerDependencies ?? {}),
]);
/** 判据要认子路径:`react/jsx-runtime` 由 `react` 这条声明覆盖。 */
function isDeclared(spec) {
  if (declared.has(spec)) return true;
  const parts = spec.split('/');
  const root = spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
  return declared.has(root);
}
for (const [file, source, mode] of [
  [pkg.main, hostJs, 'esm'],
  ['lib/client.js', clientJs, 'cjs'],
]) {
  const externals = externalsOf(source, mode);
  const undeclared = externals.filter((one) => !isDeclared(one));
  check(
    undeclared.length === 0,
    `${file} 的外部依赖都在 dependencies/peerDependencies 里` +
      (externals.length === 0 ? '(产物零外部依赖)' : `(${externals.join(', ')})`),
    undeclared.join(', '),
  );
}
// react 必须是 external:打进产物会让浏览器里出现第二个 React 实例,hooks 直接抛错。
check(
  clientJs.includes('require("react")'),
  'lib/client.js 里 react 保持为外部 require(没有被打进产物)',
);

// ---------- 4) 打包内容 ----------

console.log('打包内容:');

/**
 * 真打一次包,读回 tarball 的字节数。
 *
 * 为什么会需要它:`pnpm pack --dry-run --json` 的输出只有
 * `{name, version, filename, files:[{path}]}` —— 没有 npm 那份 JSON 里的
 * `size`/`entryCount`。体积是一条值得留的信号(「不小心塞进一个 5MB 资源」
 * 只能从这里看出来),所以用它换一次真打包。
 *
 * 副产品比体积本身更有用:**dry-run 成功而真打包失败是可能的**(prepack 脚本、
 * 目标目录权限),这一步顺带证明"打包这个动作本身能成功"。
 * 打进系统临时目录,不污染工作区(dry-run 的那次不落盘,所以这里才是唯一的写)。
 * @returns tarball 的路径与字节数;打包失败时为 null。
 */
function packTarball() {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-invest-pack-'));
  try {
    execFileSync('pnpm', ['pack', '--pack-destination', dir], { stdio: 'ignore' });
    const name = readdirSync(dir).find((one) => one.endsWith('.tgz'));
    if (name === undefined) return null;
    return { path: join(dir, name), size: statSync(join(dir, name)).size };
  } catch {
    return null;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

let pack = null;
try {
  /*
   * **清单与体积都出自 pnpm** —— 依赖管理换成 pnpm 之后,「用户装到的包」就是
   * pnpm pack 产出的那个;继续用 npm 取清单,验的与发的是两个工具的东西。
   * 这也顺手去掉了 npm 时代那行 `--registry=https://registry.npmjs.org/`:
   * 它是为了绕开"本机 npm 配置指向镜像时 pack 会做多余注册表探测"。
   */
  const raw = execFileSync('pnpm', ['pack', '--dry-run', '--json'], {
    encoding: 'utf8', maxBuffer: 16 << 20,
  });
  const parsed = JSON.parse(raw);
  // npm 的 `pack --json` 是数组,pnpm 的是对象 —— 这里只认 pnpm 的形状,
  // 但对数组宽容一点,免得将来某次升级悄悄换掉形状时脚本直接崩。
  pack = Array.isArray(parsed) ? parsed[0] : parsed;
} catch (error) {
  check(false, 'pnpm pack --dry-run --json 能跑通', String(error).slice(0, 300));
}
if (pack !== null && pack !== undefined) {
  /*
   * 路径要**归一化**再比:打包器的清单里没有 `./` 前缀,而 package.json 的
   * `main` / `exports` / `dsh.bundle.patch` 常常写成 `./x`。不归一化就会报出
   * 「包里缺 ./cordis.patch.yml」这种**假缺陷** —— 本脚本第一版就踩了这个,
   * 而假缺陷比没有检查更糟:它会教人忽略这条闸门。
   */
  const norm = (one) => one.replace(/^\.\//, '');
  const files = (pack.files ?? []).map((one) => norm(one.path));
  const required = [
    norm(pkg.main),
    'lib/index.d.ts',
    'lib/client.js',
    'lib/testing.js',
    'lib/testing.d.ts',
    norm(patchPath),
    'package.json',
    'README.md',
    'LICENSE',
    'CHANGELOG.md',
    'THIRD-PARTY-NOTICES.md',
    norm(iconPath),
    ...localeFiles.map((one) => `locale/${one}`),
  ];
  for (const one of required) {
    check(files.includes(one), `包里含 ${one}`);
  }
  /*
   * `exports` 的**每个**目标都必须在包里，不只是 `types`。只看固定清单会漏掉
   * 将来新增的子路径：`./identity` 的 `.d.ts` 在 `lib/**\/*.d.ts` 里，但它的
   * `.js` 不在白名单时，TypeScript 能解析、运行时却 `ERR_MODULE_NOT_FOUND`。
   */
  for (const [key, value] of Object.entries(pkg.exports ?? {})) {
    if (value === null || typeof value !== 'object') continue;
    for (const [condition, target] of Object.entries(value)) {
      if (typeof target !== 'string' || target.includes('*')) continue;
      const path = norm(target);
      check(files.includes(path), `exports[${key}].${condition} 指向的文件在包里（${path}）`);
    }
  }
  /*
   * sourcemap 与源码**不进包**是刻意的:
   *  · map 里内嵌全部源码(`sourcesContent`),发出去等于把源码又发了一份;
   *  · `src/**` 不是运行所需的,`files` 白名单必须挡住它。
   * 这两条都是「多发了什么」,不是「少发了什么」——一样是缺陷(体积与源码泄漏)。
   */
  const leaked = files.filter((one) => one.endsWith('.map') || one.startsWith('src/') || one.startsWith('scripts/'));
  check(leaked.length === 0, '包里不含 sourcemap 与源码', leaked.join(', '));

  const tarball = packTarball();
  check(tarball !== null, 'pnpm pack 真的产出了 tarball');
  check(
    tarball !== null && tarball.size > 0,
    '包体积可读',
    tarball === null ? '没有产出 tarball' : String(tarball.size),
  );
  console.log(`  · 包内容 ${files.length} 个文件,${Math.round((tarball?.size ?? 0) / 1024)}KB`);
}

// ---------- 5) 文档在场 ----------
// 两组文档的归属不同,别混:
//   · **包内**文档随 npm 包发出去,所以它们在包目录里;
//   · **仓库级**文档(AGENTS / COMPATIBILITY / CONTRIBUTING)是"这个仓库对改代码
//     的人的承诺",不进包。M0 把核心搬进 packages/dsh-invest 之后它们留在 workspace 根,
//     所以这里要跟着改**断言**,而不是把文件搬进包里凑一个绿灯。
// 本文件在 packages/dsh-invest/scripts/,所以仓库根是上溯三级。
// (脚本随包走,包在 workspace 里的深度就是三级;脚本搬到根目录时这一行要跟着改。)
const REPO_ROOT = new URL('../../../', import.meta.url);

console.log('文档:');
for (const doc of [
  'README.md',
  'README.en.md',
  'CHANGELOG.md',
  'LICENSE',
  'THIRD-PARTY-NOTICES.md',
]) {
  check(await exists(doc), `${doc} 存在(包内)`);
}
for (const doc of ['CONTRIBUTING.md', 'AGENTS.md', 'COMPATIBILITY.md']) {
  check(await exists(new URL(doc, REPO_ROOT)), `${doc} 存在(仓库根)`);
}

// ---------- 结论 ----------

if (failures.length > 0) {
  console.error(`\ndsh-invest: 包可用性验证失败 ${failures.length} 项。`);
  process.exit(1);
}
console.log('\ndsh-invest: 包可用性验证通过(清单 / 宿主契约 / 依赖声明 / 打包内容 / 文档)。');
