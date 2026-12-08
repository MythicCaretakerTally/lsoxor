/**
 * 产物层验证(替身宿主,不装 React 渲染器)。
 *
 * 判据只取「看一眼产物就能确定」的几条:宿主 loader 认的 banner、两半都非空、
 * 运行期没有核心/外域依赖、清单字段指向真实文件、页面 id 与 dataset id 在产物里。
 */
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';

const failures = [];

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
const chunkJs = await readFile(new URL('../lib/client.market.js', import.meta.url), 'utf8');

console.log('产物:');
check(indexJs.trim() !== '', 'lib/index.js 非空');
check(clientJs.trim() !== '', 'lib/client.js 非空');
check(chunkJs.trim() !== '', 'lib/client.market.js 非空');
check(
  clientJs.startsWith(`window.__ModuleLoader__.load({ id: ${JSON.stringify(pkg.name)}, factory: (require) => {`),
  'ModuleLoader id 与包名一致',
);
check(
  chunkJs.startsWith(`window.__ModuleLoader__.load({ id: ${JSON.stringify(pkg.name)}, chunk: "client.market.js", factory: (require) => {`),
  'chunk banner 的包名与文件名一致',
);
check(clientJs.includes('client.market.js') && clientJs.includes('.async('), '父 bundle 通过 require.async 取 chunk');
check(!/(?:from\s+|require\(\s*|import\s+)["']dsh-invest["']/.test(chunkJs), 'chunk 没有运行期 import 核心');
check(!/(?:from\s+|require\(\s*|import\s+)["']dsh-invest["']/.test(clientJs), '客户端产物没有运行期 import 核心');
check(!/(?:from\s+|require\(\s*|import\s+)["']dsh-invest["']/.test(indexJs), 'host 产物没有运行期 import 核心');
check(clientJs.includes('dsh-invest-market'), '产物里带命名空间');
check(clientJs.includes('market'), '产物里带导航页 id');
check(clientJs.includes('market:global') && clientJs.includes('tencent:index-quotes'), '产物里带 dataset id');
check(clientJs.includes('eastmoney:index-constituents'), '产物里带成分股 dataset');
check(clientJs.includes('market:constituents'), '产物里带成分股 tab id');
check(clientJs.includes('instrument:constituent-quotes'), '产物里带可见块批量行情 scene');
check(clientJs.includes('state.closed') || clientJs.includes('休市'), 'client 产物里带休市文案');
check(!/https?:\/\/[^"'\s]+\.(?:js|css)/.test(clientJs), '运行时零 CDN');

console.log('清单:');
check(existsSync(new URL(`../${pkg.main}`, import.meta.url)), `main 指向的文件存在(${pkg.main})`);
check(existsSync(new URL('../cordis.patch.yml', import.meta.url)), 'cordis.patch.yml 存在');
check(pkg.exports?.['./client'] === './lib/client.js', 'exports["./client"] 指向客户端产物');
check((pkg.files ?? []).includes('lib/client.js'), 'files 含 lib/client.js');
check((pkg.files ?? []).includes('lib/client.market.js'), 'files 含 lib/client.market.js');
check((pkg.files ?? []).includes('locale/*.json'), 'files 含 locale/*.json');
check(pkg.dsh?.client?.platform === 'web', 'dsh.client.platform = web');
check((pkg.dsh?.client?.inject ?? []).includes('dsh-invest'), 'dsh.client.inject 含 dsh-invest');

if (failures.length > 0) {
  console.error(`\n${pkg.name}: 产物验证失败 ${failures.length} 项。`);
  process.exit(1);
}
console.log(`\n${pkg.name}: 产物验证通过。`);
