/**
 * 开箱装的清单门禁。
 *
 * 这个包没有代码可测 —— 它的全部约定是「三处说的是同一个集合」:
 *
 *   1. `package.json` 的 `dependencies`(装的时候要拉谁);
 *   2. `cordis.patch.yml` 的 insert 行(挂的时候要挂谁);
 *   3. 仓库里真实存在、且自己声明了 `dsh.bundle` 的那些包(上面两处指向的东西)。
 *
 * 任一处漂移,用户看到的现象都是同一种:**装了 workbench,但某个市场一格都没有**。
 * 行名解析不到时 Loader 只是不挂那一行,不报错;漏写依赖则行名根本解析不到。
 * 所以这里不做"尽力而为"的检查。
 *
 * 为什么不用 YAML 解析器:本文件只认我们自己写的形状(一个 `- insert:` +
 * 若干 `- id:` / `name:`)。形状之外的键、缩进、引号一律判失败,而不是猜过去 ——
 * 猜过去的代价正是上面那种静默缺失。代价是改 patch 结构时要同步改这里,那是刻意的。
 */
import { execFileSync } from 'node:child_process';
import { readFile, readdir, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const failures = [];
const check = (ok, label, detail = '') => {
  if (ok) {
    console.log(`  ✓ ${label}`);
    return;
  }
  console.error(`  ✗ ${label}${detail === '' ? '' : ` —— ${detail}`}`);
  failures.push(label);
};

const root = new URL('../../../', import.meta.url); // 仓库根
const here = new URL('../', import.meta.url); // 本包

/**
 * 把 patch 读成行:只接受一种形状,其余全是失败。
 * @param text - cordis.patch.yml 的内容。
 * @returns 按出现顺序排列的行。
 */
function parseRows(text) {
  const rows = [];
  let sawInsert = false;
  let current = undefined;
  const lines = text.split(/\r?\n/u);
  for (const [index, line] of lines.entries()) {
    const where = `cordis.patch.yml:${index + 1}`;
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue;
    if (line === '- insert:') {
      if (sawInsert) throw new Error(`${where}: 只允许一个 - insert:(本包全部内容就是一份插入)`);
      sawInsert = true;
      continue;
    }
    if (!sawInsert) throw new Error(`${where}: 第一行必须是 - insert:`);
    const id = /^ {4}- id: (.+)$/u.exec(line);
    if (id !== null) {
      current = { id: unquote(id[1]), name: undefined };
      rows.push(current);
      continue;
    }
    const name = /^ {6}name: (.+)$/u.exec(line);
    if (name !== null) {
      if (current === undefined) throw new Error(`${where}: name 前面必须紧跟一行 - id:`);
      if (current.name !== undefined) throw new Error(`${where}: 同一行出现了两个 name`);
      current.name = unquote(name[1]);
      continue;
    }
    throw new Error(`${where}: 不认识的形状 —— 本文件只允许 - insert: / - id: / name:(要加 config 等键,先改本脚本)`);
  }
  if (!sawInsert) throw new Error('cordis.patch.yml: 没有 - insert:');
  for (const row of rows) {
    if (row.name === undefined) throw new Error(`cordis.patch.yml: 行 ${row.id} 没有 name`);
  }
  return rows;
}

/** 去掉 YAML 允许的一层引号(引号与否是同一个值,不该影响比对)。 */
function unquote(value) {
  return value.replace(/^(['"])(.*)\1$/u, '$2').trim();
}

/** 收集工作区里每个包的 name → 目录。 */
async function workspacePackages() {
  const found = new Map();
  for (const group of ['packages', 'integrations', 'apps']) {
    let entries = [];
    try {
      entries = await readdir(new URL(`${group}/`, root), { withFileTypes: true });
    } catch {
      continue; // 该目录还不存在,不是错误
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const dir = new URL(`${group}/${entry.name}/`, root);
      try {
        const manifest = JSON.parse(await readFile(new URL('package.json', dir), 'utf8'));
        found.set(manifest.name, { dir, manifest });
      } catch {
        // 没有清单的目录(临时目录、只读引用)不参与
      }
    }
  }
  return found;
}

const pkg = JSON.parse(await readFile(new URL('package.json', here), 'utf8'));
const patchText = await readFile(new URL('cordis.patch.yml', here), 'utf8');

console.log('清单:');
check(pkg.name === 'dsh-invest-workbench', `包名是 dsh-invest-workbench(${pkg.name})`);
check(pkg.private !== true, '是发给用户装的包(private 不为 true)');
check(pkg.dsh?.bundle?.patch === './cordis.patch.yml', 'dsh.bundle.patch 指向 cordis.patch.yml');
check(pkg.icon === 'icon.svg', 'icon 指向 icon.svg(插件页读的是清单字段)');
check(pkg.exports?.['./locale/*.json'] === './locale/*.json', 'exports 暴露 ./locale/*.json');
check(pkg.license === 'MIT', `清单 license 是 MIT(${pkg.license})`);
// 没有运行期代码 —— 有 main 或 src 就说明这里正在变成第二个实现地。
check(pkg.main === undefined && pkg.exports?.['.'] === undefined, '没有 main / exports["."]:组件不是这里的代码');
for (const file of ['cordis.patch.yml', 'icon.svg', 'README.md', 'CHANGELOG.md', 'LICENSE', 'locale/*.json']) {
  check((pkg.files ?? []).includes(file), `files 含 ${file}`);
}

console.log('组件(依赖 ↔ 行):');
const deps = Object.keys(pkg.dependencies ?? {});
check(deps.length > 0, 'dependencies 非空');
for (const [name, spec] of Object.entries(pkg.dependencies ?? {})) {
  check(String(spec).startsWith('workspace:'), `${name} 用 workspace 协议(${spec})`, '普通 semver 会让 pnpm 去 registry 找已发布的旧版');
}

let rows = [];
try {
  rows = parseRows(patchText);
  check(true, `cordis.patch.yml 的形状可读(${rows.length} 行)`);
} catch (error) {
  check(false, 'cordis.patch.yml 的形状可读', error.message);
}

const rowIds = rows.map((row) => row.id);
const rowNames = rows.map((row) => row.name);
check(new Set(rowIds).size === rowIds.length, '没有重复的行 id', rowIds.join(', '));
check(rows.every((row) => row.id === row.name), '行 id 一律等于包名', '两者不同会让「同 id 后写赢」这条去重失效');
check(rowIds[0] === 'dsh-invest', `内核是第一行(${rowIds[0]})`);

const missingRow = deps.filter((name) => !rowNames.includes(name));
const undeclaredRow = rowNames.filter((name) => !deps.includes(name));
check(missingRow.length === 0, '每个依赖都有对应的行', `缺行:${missingRow.join(', ')}`);
check(undeclaredRow.length === 0, '每一行都在 dependencies 里', `缺依赖:${undeclaredRow.join(', ')}`);

console.log('组件自洽:');
const found = await workspacePackages();
for (const name of deps) {
  const entry = found.get(name);
  if (entry === undefined) {
    check(false, `${name} 在工作区里存在`, '行名在装好的机器上解析不到,这一行不会挂载');
    continue;
  }
  const { dir, manifest } = entry;
  // 组件能单独装,才谈得上「它是 workbench 的组件,不是 workbench 的一部分」。
  const patchFile = manifest.dsh?.bundle?.patch;
  if (typeof patchFile !== 'string') {
    check(false, `${name} 自己声明了 dsh.bundle.patch`, '组件应当也能被单独安装');
    continue;
  }
  try {
    await stat(new URL(patchFile.replace(/^\.\//u, ''), dir));
    check(true, `${name} 是自洽的 bundle`);
  } catch {
    check(false, `${name} 的 dsh.bundle.patch 指向的文件存在`, patchFile);
  }
}

// 插件页「包含的组件」里,每一行的标题读的是**行自己那个包**的 locale
// (`metaOf(row.name, base)`),workbench 自己的 locale 顶不上。缺了不报错,
// 只是开关标题退回成裸包名 —— 所以在这里拦,而不是等用户看见一串包名。
console.log('组件展示元数据:');
const localeGaps = [];
const exportGaps = [];
for (const name of deps) {
  const entry = found.get(name);
  if (entry === undefined) continue;
  const { dir, manifest } = entry;
  if (manifest.exports?.['./locale/*.json'] !== './locale/*.json') exportGaps.push(name);
  for (const language of ['en', 'zh']) {
    let meta = {};
    try {
      meta = JSON.parse(await readFile(new URL(`locale/${language}.json`, dir), 'utf8')).meta ?? {};
    } catch {
      // 下面的断言会报出来
    }
    if (
      typeof meta.title !== 'string' || meta.title.trim() === ''
      || typeof meta.description !== 'string' || meta.description.trim() === ''
    ) {
      localeGaps.push(`${name}:locale/${language}.json`);
    }
  }
}
check(localeGaps.length === 0, '每个组件都有中英文 meta.title 与 meta.description', localeGaps.join(', '));
check(exportGaps.length === 0, '每个组件都 exports 了 ./locale/*.json', exportGaps.join(', '));

// 磁盘上有、这里没有 = 开箱装漏了一个组件。这条比"拼错包名"更值得拦:
// 拼错的包名会让上面那条「每个依赖都有对应的行」先红,而漏掉一个源什么都不红。
// 判据取"声明了 dsh.bundle 的包",不是"叫什么名字":纯工具包(例如 dsh-invest-cli,
// 只有 bin、没有 patch)不该被塞进插件行,而新加的自选 / 引擎包必须被收进来。
const bundling = [...found.entries()]
  .filter(([name, { manifest }]) => name !== 'dsh-invest-workbench'
    && typeof manifest.dsh?.bundle?.patch === 'string')
  .map(([name]) => name);

// 刻意不进开箱装的包及其理由。判据同时要求它真的只发 next:毕业之后这条会红,
// 逼着把它收进 workbench 或从这张表里删掉。
const NOT_BUNDLED = new Map([
  ['dsh-invest-canvas', '只发 next、独立安装的实验包'],
  ['dsh-invest-provider-viben', '只发 next、独立安装的社区首页；不注册 invest 数据面'],
]);
for (const [name, reason] of NOT_BUNDLED) {
  const channels = found.get(name)?.manifest.dsh?.releaseChannels ?? ['latest', 'next'];
  check(
    !channels.includes('latest'),
    `${name} 不进开箱装的理由成立(只发 next)`,
    `${reason};但清单声明了 ${channels.join('、')}`,
  );
  check(!deps.includes(name), `${name} 不在开箱装的 dependencies 里`);
}
const notPacked = bundling.filter((name) => !deps.includes(name) && !NOT_BUNDLED.has(name));
check(
  notPacked.length === 0,
  '工作区里每个插件包(声明了 dsh.bundle)都在开箱装里',
  `漏了:${notPacked.join(', ')} —— 如果它不该进开箱装,请在这里显式说明理由`,
);

// 插件页的分类表:每个数据源都要有一行,否则它在插件页里没有分组、没有覆盖说明、
// 也没有行页(核心按这张表自动注册 `plugins.row.config`)。这条和上面「漏装一个源」
// 是同一类错误 —— 装了、但用户看不出它是干什么的。判据是文本匹配 `package: '<name>'`,
// 因为那张表是手写的字面量清单(没有运行期 API 可问)。
console.log('插件页分类表:');
try {
  const catalogText = await readFile(
    new URL('../../../packages/dsh-invest/src/client/provider-catalog.ts', import.meta.url),
    'utf8',
  );
  const listed = new Set(
    [...catalogText.matchAll(/^\s*package: '([^']+)'/gmu)].map((match) => match[1]),
  );
  const providerDeps = deps.filter((name) => name.startsWith('dsh-invest-provider-'));
  const unlisted = providerDeps.filter((name) => !listed.has(name));
  check(
    unlisted.length === 0,
    '每个数据源都在 provider-catalog 里登记',
    `漏了:${unlisted.join(', ')} —— 没登记就没有插件页分组/覆盖说明/行页`,
  );
  // 目录里可以有不随开箱装安装的包(只发 next 的那些):它们仍需要一行,
  // 单独安装后插件页的行页与分类都靠它。
  const unknown = [...listed].filter((name) => !deps.includes(name) && !NOT_BUNDLED.has(name));
  check(
    unknown.length === 0,
    'provider-catalog 里的包都在开箱装里,或有不进开箱装的理由',
    `多出:${unknown.join(', ')}`,
  );
} catch (error) {
  check(false, '能读到 provider-catalog.ts', String(error).slice(0, 200));
}

console.log('展示元数据:');
for (const locale of ['en', 'zh']) {
  let meta = {};
  try {
    meta = JSON.parse(await readFile(new URL(`locale/${locale}.json`, here), 'utf8')).meta ?? {};
  } catch {
    // 下面的断言会报出来
  }
  check(
    typeof meta.title === 'string' && meta.title.trim() !== '' && typeof meta.description === 'string' && meta.description.trim() !== '',
    `locale/${locale}.json 有 meta.title 与 meta.description`,
  );
}

const icon = await readFile(new URL('icon.svg', here), 'utf8');
check(icon.trimStart().startsWith('<svg'), 'icon.svg 是 SVG');
check(Buffer.byteLength(icon) <= 256 * 1024, 'icon.svg 不超过 256 KiB');
check(!/<script/iu.test(icon) && !/\sonload=/iu.test(icon), 'icon.svg 里没有脚本');
check(!/(xlink:)?href=["']https?:/iu.test(icon), 'icon.svg 不引外部资源');

console.log('打包内容:');
let files = null;
try {
  const raw = execFileSync('pnpm', ['pack', '--dry-run', '--json'], {
    encoding: 'utf8', maxBuffer: 16 << 20, cwd: fileURLToPath(here),
  });
  const parsed = JSON.parse(raw);
  const pack = Array.isArray(parsed) ? parsed[0] : parsed;
  files = (pack.files ?? []).map((one) => one.path.replace(/^\.\//u, ''));
  check(true, 'pnpm pack --dry-run --json 能跑通');
} catch (error) {
  check(false, 'pnpm pack --dry-run --json 能跑通', String(error).slice(0, 300));
}

if (files !== null) {
  for (const one of ['package.json', 'cordis.patch.yml', 'locale/en.json', 'locale/zh.json', 'icon.svg', 'README.md', 'LICENSE']) {
    check(files.includes(one), `包里含 ${one}`);
  }
  const leaked = files.filter((one) => one.startsWith('scripts/') || one.endsWith('.map'));
  check(leaked.length === 0, '包里不含脚本 / sourcemap', leaked.join(', '));
  console.log(`  · 包内容 ${files.length} 个文件`);
}

if (failures.length > 0) {
  console.error(`\ndsh-invest-workbench: ${failures.length} 项未通过。`);
  process.exitCode = 1;
} else {
  console.log('\ndsh-invest-workbench: 全部通过。');
}
