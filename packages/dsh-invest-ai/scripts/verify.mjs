/**
 * 产物层验证(替身宿主,不装 React 渲染器)。
 *
 * 判据只取「看一眼产物就能确定」的几条:宿主 loader 认的 banner、两半都非空、
 * 运行期没有核心依赖、清单字段指向真实文件。
 */
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';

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

console.log('产物:');
check(indexJs.trim() !== '', 'lib/index.js 非空');
check(clientJs.trim() !== '', 'lib/client.js 非空');
check(
  clientJs.startsWith(`window.__ModuleLoader__.load({ id: ${JSON.stringify(pkg.name)}, factory: (require) => {`),
  'ModuleLoader id 与包名一致',
);
check(!/(?:from\s+|require\(\s*|import\s+)["']dsh-invest["']/.test(clientJs), '客户端产物没有运行期 import 核心');
check(!/(?:from\s+|require\(\s*|import\s+)["']dsh-invest["']/.test(indexJs), 'host 产物没有运行期 import 核心');
check(clientJs.includes('dsh-invest-me.items'), '产物里带「我的」条目席位名');
check(clientJs.includes('me:token-plan'), '产物里带页面 kind');
check(indexJs.includes('/dsh-invest-ai'), 'host 产物里带路由前缀');
check(indexJs.includes('me.token_plan.login'), 'host 产物里带动作名');
check(indexJs.includes('registerAdapter'), 'host 产物里带 provider 注册');
check(!/https?:\/\/[^"'\s]+\.(?:js|css)/.test(clientJs), '运行时零 CDN');

console.log('清单:');
check(existsSync(new URL(`../${pkg.main}`, import.meta.url)), `main 指向的文件存在(${pkg.main})`);
check(existsSync(new URL('../cordis.patch.yml', import.meta.url)), 'cordis.patch.yml 存在');
check(pkg.exports?.['./client'] === './lib/client.js', 'exports["./client"] 指向客户端产物');
check(pkg.exports?.['./locale/*.json'] === './locale/*.json', 'exports["./locale/*.json"] 指向展示元数据');
check((pkg.files ?? []).includes('lib/client.js'), 'files 含 lib/client.js');
check((pkg.files ?? []).includes('locale/*.json'), 'files 含 locale/*.json');
check(pkg.dsh?.client?.platform === 'web', 'dsh.client.platform = web');
check((pkg.dsh?.client?.inject ?? []).includes('dsh-invest'), 'dsh.client.inject 含 dsh-invest');
check((pkg.dsh?.client?.inject ?? []).includes('dsh-invest-me'), 'dsh.client.inject 含 dsh-invest-me');

if (failures.length > 0) {
  console.error(`\n${pkg.name}: 产物验证失败 ${failures.length} 项。`);
  process.exit(1);
}
console.log(`\n${pkg.name}: 产物验证通过。`);
