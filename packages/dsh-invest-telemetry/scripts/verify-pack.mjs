/**
 * 包清单与打包内容验证,外加一条硬约束:**产物里不能出现端点/请求头**。
 *
 * 默认构建不读 `.env`;只有显式 `--bake` 才会把端点打进 `lib/index.js`。这里在
 * `prepack` 与 `check:all` 都跑一遍,防止把私有构建误发到公共 registry。
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';

const dryRun = !process.argv.includes('--no-dry-run');
const quiet = process.argv.includes('--quiet');
const failures = [];
const check = (ok, label, detail = '') => {
  if (ok) {
    if (!quiet) console.log(`  ✓ ${label}`);
    return;
  }
  console.error(`  ✗ ${label}${detail === '' ? '' : ` —— ${detail}`}`);
  failures.push(label);
};

const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const indexJs = await readFile(new URL('../lib/index.js', import.meta.url), 'utf8');
const norm = (one) => one.replace(/^\.\//, '');

if (!quiet) console.log('清单:');
check(pkg.name === 'dsh-invest-telemetry', `包名是 dsh-invest-telemetry(${pkg.name})`);
check(pkg.dsh?.bundle?.patch === './cordis.patch.yml', 'dsh.bundle.patch 指向 cordis.patch.yml');
check(pkg.exports?.['.'] === './lib/index.js', 'exports["."] 指向 host 产物');
check(pkg.exports?.['./locale/*.json'] === './locale/*.json', 'exports["./locale/*.json"] 指向组件展示元数据');
check(pkg.license === 'MIT', `清单 license 是 MIT(${pkg.license})`);
check(pkg.peerDependencies?.['dsh-invest']?.startsWith('workspace:') === true, 'peerDependencies 用 workspace 协议依赖核心');
const patch = await readFile(new URL('../cordis.patch.yml', import.meta.url), 'utf8');
check(patch.includes('dsh-invest-telemetry'), 'cordis.patch.yml 里的 insert 用完整包名');

if (!quiet) console.log('端点不进产物:');
check(!indexJs.includes('adapt_'), 'lib/index.js 不含 ARMS 的 adapt_ 端点标记');
check(!indexJs.includes('aliyuncs.com'), 'lib/index.js 不含 aliyuncs.com');
check(indexJs.includes('telemetry.dsh-invest.com'), 'lib/index.js 含公开 relay');
const envFile = new URL('../../../.env', import.meta.url);
if (existsSync(envFile)) {
  const raw = await readFile(envFile, 'utf8');
  const secrets = [];
  for (const line of raw.split('\n')) {
    const match = /^(DSH_INVEST_TELEMETRY_[A-Z0-9_]*(?:ENDPOINT|HEADERS))=(.*)$/.exec(line.trim());
    if (match === null) continue;
    const value = match[2].trim().replace(/^['"]|['"]$/g, '');
    if (value !== '' && value !== '{}') secrets.push(value);
  }
  const leaked = secrets.filter((value) => indexJs.includes(value));
  check(leaked.length === 0, 'lib/index.js 不含本机 .env 里的端点/请求头', `${leaked.length} 个值命中`);
} else {
  check(true, '本机没有 .env(跳过值比对)');
}

if (dryRun) {
  if (!quiet) console.log('打包内容:');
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
    for (const one of ['lib/index.js', 'cordis.patch.yml', 'package.json', 'locale/en.json', 'locale/zh.json', 'README.md', 'CHANGELOG.md', 'LICENSE', 'THIRD-PARTY-NOTICES.md']) {
      check(files.includes(one), `包里含 ${one}`);
    }
    const leaked = files.filter((one) => one.endsWith('.map') || one.startsWith('src/') || one.startsWith('scripts/') || one.startsWith('tests/'));
    check(leaked.length === 0, '包里不含 sourcemap / 源码 / 脚本 / 测试', leaked.join(', '));
  }
}

if (failures.length > 0) {
  console.error(`\n${pkg.name}: 清单/打包验证失败 ${failures.length} 项。`);
  process.exit(1);
}
if (!quiet) console.log(`\n${pkg.name}: 清单/打包验证通过。`);
