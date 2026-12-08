/**
 * 包清单与打包内容验证。
 *
 * 与核心 `verify-plugin.mjs` 的打包段对齐的最小版:用户从 registry 装到的是
 * tarball,而 `files` 写错时构建期判据全绿、装上也照样「什么都没发生」。
 */
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';

const failures = [];

/**
 * 记录一条断言。
 * @param {boolean} ok - 结果。
 * @param {string} label - 描述。
 * @param {string} [detail] - 现场。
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
const norm = (one) => one.replace(/^\.\//, '');

console.log('清单:');
check(pkg.name === 'dsh-invest-home', `包名是 dsh-invest-home(${pkg.name})`);
check(pkg.dsh?.bundle?.patch === './cordis.patch.yml', 'dsh.bundle.patch 指向 cordis.patch.yml');
/*
 * `exports["."]` 是带条件的对象(types / import / default):打包后 `types` 必须指向
 * 真实 emit 出来的声明,否则下游 `import type { HomeCardRegistration } from
 * 'dsh-invest-home'` 会退化成 any。`./client/service` 同理 —— 它是子插件的类型入口。
 */
const root = pkg.exports?.['.'];
check(typeof root === 'object' && root !== null && root.import === './lib/index.js', 'exports["."] 指向 host 产物');
check(typeof root === 'object' && root !== null && root.types === './lib/index.d.ts', 'exports["."].types 指向 emit 的声明');
check(pkg.exports?.['./client'] === './lib/client.js', 'exports["./client"] 指向 client 产物');
check(pkg.exports?.['./client/service']?.types === './lib/client/service.d.ts', 'exports["./client/service"].types 指向 emit 的声明');
check(pkg.exports?.['./locale/*.json'] !== undefined, 'exports 暴露 locale/*.json');
const patch = await readFile(new URL('../cordis.patch.yml', import.meta.url), 'utf8');
check(patch.includes('dsh-invest-home'), 'cordis.patch.yml 里的 insert 用完整包名');
const peers = pkg.peerDependencies ?? {};
check(String(peers['dsh-invest'] ?? '').startsWith('workspace:'), 'peerDependencies 用 workspace 协议依赖核心');

console.log('打包内容:');
let files = null;
try {
  const raw = execFileSync('pnpm', ['pack', '--dry-run', '--json'], {
    encoding: 'utf8', maxBuffer: 32 << 20,
  });
  const parsed = JSON.parse(raw);
  const pack = Array.isArray(parsed) ? parsed[0] : parsed;
  files = (pack.files ?? []).map((one) => norm(one.path));
  check(true, 'pnpm pack --dry-run --json 能跑通');
} catch (error) {
  check(false, 'pnpm pack --dry-run --json 能跑通', String(error).slice(0, 300));
}

if (files !== null) {
  for (const one of ['lib/index.js', 'lib/client.js', 'lib/index.d.ts', 'lib/client/service.d.ts', 'lib/shared/cards.d.ts', 'lib/host/registry.d.ts', 'cordis.patch.yml', 'locale/zh.json', 'locale/en.json', 'README.md', 'THIRD-PARTY-NOTICES.md', 'icon.svg']) {
    check(files.includes(one), `包里含 ${one}`);
  }
  const leaked = files.filter((one) => one.endsWith('.map') || one.startsWith('src/') || one.startsWith('scripts/') || one.startsWith('tests/') || one.startsWith('node_modules/'));
  check(leaked.length === 0, '包里不含 sourcemap / 源码 / 脚本 / 测试 / node_modules', leaked.join(', '));
  const notices = await readFile(new URL('../THIRD-PARTY-NOTICES.md', import.meta.url), 'utf8');
  check(notices.includes('Lucide'), 'THIRD-PARTY-NOTICES 写了 Lucide credit');
  console.log(`  · 包内容 ${files.length} 个文件`);
}

if (failures.length > 0) {
  console.error(`\n${pkg.name}: 清单/打包验证失败 ${failures.length} 项。`);
  process.exit(1);
}
console.log(`\n${pkg.name}: 清单/打包验证通过。`);
