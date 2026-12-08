/**
 * 包清单与打包内容验证（库包，无插件 patch，无运行期依赖）。
 */
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';

const failures = [];
const check = (ok, label, detail = '') => {
  if (ok) {
    console.log(`  ✓ ${label}`);
    return;
  }
  console.error(`  ✗ ${label}${detail === '' ? '' : ` —— ${detail}`}`);
  failures.push(label);
};

const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const norm = (one) => one.replace(/^\.\//, '');

console.log('清单:');
check(pkg.name === 'dsh-invest-shared', `包名是 dsh-invest-shared(${pkg.name})`);
check(pkg.private !== true, '是发给用户装的包(private 不为 true)');
check(pkg.main === './lib/index.js', 'main 指向 lib/index.js');
check(pkg.exports?.['.'] === './lib/index.js', 'exports["."] 指向 lib/index.js');
check(pkg.dsh?.bundle?.patch === undefined, '不是插件（没有 dsh.bundle.patch）');
check(Object.keys(pkg.dependencies ?? {}).length === 0, '没有运行期依赖（xlsx 已打进 lib/index.js）');
check(pkg.license === 'MIT', `清单 license 是 MIT(${pkg.license})`);

console.log('打包内容:');
let files = null;
try {
  const raw = execFileSync('pnpm', ['pack', '--dry-run', '--json'], {
    encoding: 'utf8', maxBuffer: 16 << 20,
  });
  const parsed = JSON.parse(raw);
  const pack = Array.isArray(parsed) ? parsed[0] : parsed;
  files = (pack.files ?? []).map((one) => norm(one.path));
  check(true, 'pnpm pack --dry-run --json 能跑通');
} catch (error) {
  check(false, 'pnpm pack --dry-run --json 能跑通', String(error).slice(0, 300));
}

if (files !== null) {
  for (const one of ['lib/index.js', 'package.json', 'README.md', 'CHANGELOG.md', 'LICENSE', 'THIRD-PARTY-NOTICES.md']) {
    check(files.includes(one), `包里含 ${one}`);
  }
  const leaked = files.filter(
    (one) => one.endsWith('.map') || one.startsWith('src/') || one.startsWith('scripts/') || one.startsWith('tests/'),
  );
  check(leaked.length === 0, '包里不含 sourcemap / 源码 / 脚本 / 测试', leaked.join(', '));
  const license = await readFile(new URL('../LICENSE', import.meta.url), 'utf8');
  check(license.includes('MIT License'), 'LICENSE 是 MIT 全文');
  const notices = await readFile(new URL('../THIRD-PARTY-NOTICES.md', import.meta.url), 'utf8');
  check(notices.includes('Apache License'), 'THIRD-PARTY-NOTICES 含 Apache License 2.0 全文');
  console.log(`  · 包内容 ${files.length} 个文件`);
}

if (failures.length > 0) {
  console.error(`\n${pkg.name}: 清单/打包验证失败 ${failures.length} 项。`);
  process.exit(1);
}
console.log(`\n${pkg.name}: 清单/打包验证通过。`);
