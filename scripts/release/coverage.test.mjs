/**
 * 发布闸门的覆盖面。
 *
 * `release:pack` 只打现有的 `lib/`,**不构建**;`release:order` 只按清单算顺序。
 * 所以一个包即使进了顺序表、版本也对,只要根 `build:all` 没点到它,CI 打出来的
 * tarball 里就没有 `lib/` —— 而 npm 对 `files` 里不存在的路径不报错,于是发出去的
 * 是一个装得上、但没有宿主入口的包。
 *
 * 这个洞真发生过:`dsh-invest-provider-cninfo` 进了 workspace、进了 workbench 的
 * 行与依赖,却没进根 `build:all` / `check:all`。判据不能靠人眼看清单,只能拿
 * workspace 成员反查根脚本。
 *
 * 用 node 自带的 test runner(零依赖,和发布脚本一样只读文件):
 *   node --test scripts/release/
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import test from 'node:test';
import { readWorkspace } from './workspace.mjs';

const root = resolve(import.meta.dirname, '..', '..');

test('根 build:all / check:all 覆盖每一个可发布的 workspace 成员', async () => {
  const manifest = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'));
  const members = await readWorkspace(root);
  assert.ok(members.length > 0, 'workspace 里一个成员都没读到');

  const build = String(manifest.scripts?.['build:all'] ?? '');
  const check = String(manifest.scripts?.['check:all'] ?? '');
  const missing = [];

  for (const member of members) {
    // private 成员不随发布走(文档站有自己的 Docs workflow);漏掉 check:all 等于
    // 这次发布没跑过它的类型与测试 —— 这条只对会被 pack 的包成立。
    if (member.private) continue;
    if (!check.includes(`--filter ${member.name} run check:all`)) {
      missing.push(`${member.name}: check:all`);
    }
    // 只有声明了 build 的成员才该出现在 build:all(组合包没有运行期代码)。
    if (member.manifest.scripts?.build !== undefined
      && !build.includes(`--filter ${member.name} run build`)) {
      missing.push(`${member.name}: build:all`);
    }
  }

  assert.deepEqual(missing, [], `根脚本漏了这些包:\n  ${missing.join('\n  ')}`);
});
