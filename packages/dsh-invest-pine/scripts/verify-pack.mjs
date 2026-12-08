/**
 * pine 包的打包内容验证(与核心 `verify-plugin.mjs` 的打包段对齐的最小版)。
 *
 * 为什么需要它:核心的 `verify:plugin` 只读**核心**的清单。pine 是独立发布的包,
 * 它的 `files` 写错时,用户从 registry 装到的是一个没有入口/没有许可证的包 ——
 * 而 `pnpm check:all` 里所有构建期判据都会是绿的(它们看的是 `lib/`,不是 tarball)。
 *
 * 判据只取**能从 `pnpm pack` 清单里读出来**的那几条:必需文件在、没有 sourcemap
 * 与源码、LICENSE 是全文。产物行为由 `verify`(核心)与 pine 自己的构建自检负责。
 */
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';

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

const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));

/** 打包器清单里没有 `./` 前缀,而清单字段常写成 `./x` —— 归一化再比。 */
const norm = (one) => one.replace(/^\.\//, '');

console.log('打包内容:');

let files = null;
try {
  const raw = execFileSync('pnpm', ['pack', '--dry-run', '--json'], {
    encoding: 'utf8', maxBuffer: 16 << 20,
  });
  const parsed = JSON.parse(raw);
  // npm 的 `pack --json` 是数组,pnpm 的是对象 —— 对两种形状都宽容一点。
  const pack = Array.isArray(parsed) ? parsed[0] : parsed;
  files = (pack.files ?? []).map((one) => norm(one.path));
  check(true, 'pnpm pack --dry-run --json 能跑通');
} catch (error) {
  check(false, 'pnpm pack --dry-run --json 能跑通', String(error).slice(0, 300));
}

if (files !== null) {
  const required = [
    norm(pkg.main),
    'lib/client.js',
    'cordis.patch.yml',
    'locale/en.json',
    'locale/zh.json',
    'package.json',
    'README.md',
    'LICENSE',
    'THIRD-PARTY-NOTICES.md',
  ];
  for (const one of required) check(files.includes(one), `包里含 ${one}`);

  // sourcemap 内嵌全部源码;`src/**` / `scripts/**` 不是运行所需。两者都是「多发」。
  const leaked = files.filter(
    (one) => one.endsWith('.map') || one.startsWith('src/') || one.startsWith('scripts/'),
  );
  check(leaked.length === 0, '包里不含 sourcemap 与源码', leaked.join(', '));

  check(pkg.exports?.['./locale/*.json'] === './locale/*.json', 'exports["./locale/*.json"] 指向组件展示元数据');
  check(pkg.license === 'AGPL-3.0-only', `清单 license 是 AGPL-3.0-only(${pkg.license})`);
  let license = '';
  try {
    license = await readFile(new URL('../LICENSE', import.meta.url), 'utf8');
  } catch {
    license = '';
  }
  check(
    Buffer.byteLength(license) > 30_000,
    'LICENSE 是 AGPL 全文(>30KB)',
    `${Buffer.byteLength(license)} bytes`,
  );
  console.log(`  · 包内容 ${files.length} 个文件`);
}

if (failures.length > 0) {
  console.error(`\n${pkg.name}: 打包内容验证失败 ${failures.length} 项。`);
  process.exit(1);
}
console.log(`\n${pkg.name}: 打包内容验证通过(必需文件 / 无 sourcemap 与源码 / AGPL 全文)。`);
