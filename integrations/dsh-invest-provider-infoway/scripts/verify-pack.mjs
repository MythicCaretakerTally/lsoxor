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
check(pkg.name === 'dsh-invest-provider-infoway', `包名是 dsh-invest-provider-infoway(${pkg.name})`);
check(pkg.dsh?.bundle?.patch === './cordis.patch.yml', 'dsh.bundle.patch 指向 cordis.patch.yml');
check(pkg.exports?.['.'] === './lib/index.js', 'exports["."] 指向 host 产物');
check(pkg.exports?.['./locale/*.json'] === './locale/*.json', 'exports["./locale/*.json"] 指向组件展示元数据');
check(pkg.exports?.['./client'] === './lib/client.js', 'exports["./client"] 指向浏览器半产物');
check(pkg.dsh?.client?.platform === 'web', 'dsh.client.platform 是 web');
const patch = await readFile(new URL('../cordis.patch.yml', import.meta.url), 'utf8');
check(patch.includes('dsh-invest-provider-infoway'), 'cordis.patch.yml 里的 insert 用完整包名');
check(String(pkg.peerDependencies?.['dsh-invest'] ?? '').startsWith('workspace:'), 'peerDependencies 用 workspace 协议依赖核心');
check(pkg.dependencies === undefined, '没有运行期 dependencies');
check(pkg.license === 'MIT', `清单 license 是 MIT(${pkg.license})`);

/*
 * 插件详情页(`meta.detail`)是一份**要进 tarball 的文档**。宿主按 locale 里的相对
 * 路径去包里读它;路径写错或忘了放进 `files` 时,装完的详情页是空的,而构建期
 * 不会报错。所以这里同时核对 locale 的声明、本地文件与打包清单。
 */
console.log('插件详情页:');
const locales = {};
for (const language of ['zh', 'en']) {
  locales[language] = JSON.parse(await readFile(new URL(`../locale/${language}.json`, import.meta.url), 'utf8'));
}
const detailPaths = {
  zh: locales.zh?.meta?.detail,
  en: locales.en?.meta?.detail,
};
check(detailPaths.zh === 'docs/DETAIL.zh.md', `中文 meta.detail 指向 docs/DETAIL.zh.md(${String(detailPaths.zh)})`);
check(detailPaths.en === 'docs/DETAIL.md', `英文 meta.detail 指向 docs/DETAIL.md(${String(detailPaths.en)})`);
for (const [language, path] of Object.entries(detailPaths)) {
  if (typeof path !== 'string') continue;
  const body = await readFile(new URL(`../${path}`, import.meta.url), 'utf8').catch(() => '');
  check(body.trim() !== '', `${language} 详情文档非空(${path})`);
  check(/\]\(https?:\/\//.test(body), `${language} 详情文档带可点的外链(${path})`);
}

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
  for (const one of ['lib/index.js', 'lib/client.js', 'cordis.patch.yml', 'package.json', 'locale/en.json', 'locale/zh.json', 'docs/DETAIL.md', 'docs/DETAIL.zh.md', 'README.md', 'CHANGELOG.md', 'LICENSE', 'THIRD-PARTY-NOTICES.md']) {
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
