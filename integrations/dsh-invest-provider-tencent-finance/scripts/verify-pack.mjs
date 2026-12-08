/**
 * 包清单与打包内容验证。
 *
 * 与核心 `verify-plugin.mjs` 的打包段对齐的最小版:用户从 registry 装到的是
 * tarball,而 `files` 写错时构建期判据全绿、装上也照样「什么都没发生」。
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
check(pkg.name === 'dsh-invest-provider-tencent-finance', `包名是 dsh-invest-provider-tencent-finance(${pkg.name})`);
check(pkg.dsh?.bundle?.patch === './cordis.patch.yml', 'dsh.bundle.patch 指向 cordis.patch.yml');
check(pkg.exports?.['.'] === './lib/index.js', 'exports["."] 指向 host 产物');
check(pkg.exports?.['./client'] === './lib/client.js', 'exports["./client"] 指向浏览器半产物');
check(pkg.dsh?.client?.platform === 'web', 'dsh.client.platform 是 web');
check(Array.isArray(pkg.dsh?.client?.inject) && pkg.dsh.client.inject.includes('dsh-invest-home'), 'dsh.client.inject 声明 dsh-invest-home');
check(pkg.exports?.['./locale/*.json'] === './locale/*.json', 'exports["./locale/*.json"] 指向组件展示元数据');
const patch = await readFile(new URL('../cordis.patch.yml', import.meta.url), 'utf8');
check(patch.includes('dsh-invest-provider-tencent-finance'), 'cordis.patch.yml 里的 insert 用完整包名');
check(String(pkg.peerDependencies?.['dsh-invest'] ?? '').startsWith('workspace:'), 'peerDependencies 用 workspace 协议依赖核心');
check(String(pkg.peerDependencies?.['dsh-invest-home'] ?? '').startsWith('workspace:'), 'peerDependencies 用 workspace 协议依赖首页');
check(pkg.dependencies === undefined, '没有运行期 dependencies');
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
  for (const one of ['lib/index.js', 'lib/client.js', 'cordis.patch.yml', 'package.json', 'locale/en.json', 'locale/zh.json', 'README.md', 'LICENSE', 'THIRD-PARTY-NOTICES.md']) {
    check(files.includes(one), `包里含 ${one}`);
  }
  const leaked = files.filter(
    (one) => one.endsWith('.map') || one.startsWith('src/') || one.startsWith('scripts/') || one.startsWith('tests/'),
  );
  check(leaked.length === 0, '包里不含 sourcemap / 源码 / 脚本 / 测试', leaked.join(', '));
  const license = await readFile(new URL('../LICENSE', import.meta.url), 'utf8');
  check(license.includes('MIT License'), 'LICENSE 是 MIT 全文');
  console.log(`  · 包内容 ${files.length} 个文件`);
}

if (failures.length > 0) {
  console.error(`\n${pkg.name}: 清单/打包验证失败 ${failures.length} 项。`);
  process.exit(1);
}
console.log(`\n${pkg.name}: 清单/打包验证通过。`);
