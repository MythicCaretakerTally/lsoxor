/**
 * 产物层验证(替身宿主,不装 React 渲染器)。
 *
 * 判据只取「看一眼产物就能确定」的几条:宿主 loader 认的 banner、三份产物都非空、
 * 运行期没有核心/外域依赖、清单字段指向真实文件。
 */
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';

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
const indexJs = await readFile(new URL('../lib/index.js', import.meta.url), 'utf8');
const clientJs = await readFile(new URL('../lib/client.js', import.meta.url), 'utf8');
const entriesJs = await readFile(new URL('../lib/entries.js', import.meta.url), 'utf8');

console.log('产物:');
check(indexJs.trim() !== '', 'lib/index.js 非空');
check(clientJs.trim() !== '', 'lib/client.js 非空');
check(entriesJs.trim() !== '', 'lib/entries.js 非空');
check(
  clientJs.startsWith(`window.__ModuleLoader__.load({ id: ${JSON.stringify(pkg.name)}, factory: (require) => {`),
  'ModuleLoader id 与包名一致',
);
check(!/(?:from\s+|require\(\s*|import\s+)["']dsh-invest["']/.test(clientJs), '客户端产物没有运行期 import 核心');
check(!/(?:from\s+|require\(\s*|import\s+)["']dsh-invest["']/.test(indexJs), 'host 产物没有运行期 import 核心');
check(!/(?:from\s+|require\(\s*|import\s+)["']react["']/.test(entriesJs), '契约值入口没有运行期 import React');
check(clientJs.includes('dsh-invest-me'), '客户端产物里带命名空间');
check(clientJs.includes('dsh-invest-me.items'), '客户端产物里带条目席位名');
check(clientJs.includes('me:about'), '客户端产物里带二级页 kind');
check(entriesJs.includes('dshInvestMeEntry'), '契约值入口里带描述符标记');
check(!/https?:\/\/[^"'\s]+\.(?:js|css)/.test(clientJs), '运行时零 CDN');

console.log('清单:');
check(existsSync(new URL(`../${pkg.main}`, import.meta.url)), `main 指向的文件存在(${pkg.main})`);
check(existsSync(new URL('../cordis.patch.yml', import.meta.url)), 'cordis.patch.yml 存在');
check(pkg.exports?.['./client'] === './lib/client.js', 'exports["./client"] 指向客户端产物');
check(pkg.exports?.['./client/service']?.types === './lib/client/service.d.ts', 'exports["./client/service"].types 指向 emit 的声明');
check(pkg.exports?.['./entries']?.import === './lib/entries.js', 'exports["./entries"] 指向值入口');
check((pkg.files ?? []).includes('lib/client.js'), 'files 含 lib/client.js');
check((pkg.files ?? []).includes('lib/entries.js'), 'files 含 lib/entries.js');
check((pkg.files ?? []).includes('locale/*.json'), 'files 含 locale/*.json');
check(pkg.dsh?.client?.platform === 'web', 'dsh.client.platform = web');
check((pkg.dsh?.client?.inject ?? []).includes('dsh-invest'), 'dsh.client.inject 含 dsh-invest');

if (failures.length > 0) {
  console.error(`\n${pkg.name}: 产物验证失败 ${failures.length} 项。`);
  process.exit(1);
}
console.log(`\n${pkg.name}: 产物验证通过。`);
