// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 包清单的静态判据(装得上 / loader 能认)。
 */

import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

const root = new URL('../', import.meta.url);

/** 读一个包内文件。 */
async function read(path: string): Promise<string> {
  return readFile(new URL(path, root), 'utf8');
}

describe('包清单', () => {
  it('name / main / exports / dsh 四件套齐全', async () => {
    const pkg = JSON.parse(await read('package.json')) as Record<string, unknown>;
    expect(pkg['name']).toBe('dsh-invest-home');
    expect(pkg['main']).toBe('lib/index.js');
    expect((pkg['exports'] as Record<string, unknown>)['./client']).toBe('./lib/client.js');
    expect((pkg['exports'] as Record<string, unknown>)['./client/service']).toBeDefined();
    expect((pkg['dsh'] as { bundle: { patch: string } }).bundle.patch).toBe('./cordis.patch.yml');
    expect((pkg['dsh'] as { client: { platform: string } }).client.platform).toBe('web');
    expect((pkg['dsh'] as { client: { inject: string[] } }).client.inject).toContain('dsh-invest');
    expect((pkg['peerDependencies'] as Record<string, string>)['dsh-invest']).toMatch(/^workspace:/);
  });

  it('cordis.patch.yml 的 insert 用完整包名', async () => {
    const patch = await read('cordis.patch.yml');
    expect(patch).toContain('id: dsh-invest-home');
    expect(patch).toContain('name: dsh-invest-home');
  });

  it('locale 两份、插件元数据与图标都在', async () => {
    for (const path of ['locale/zh.json', 'locale/en.json', 'dsh.plugin.json', 'icon.svg', 'THIRD-PARTY-NOTICES.md']) {
      await expect(read(path)).resolves.toBeTruthy();
    }
    const plugin = JSON.parse(await read('dsh.plugin.json')) as { id: string; name: Record<string, string> };
    expect(plugin.id).toBe('dsh-invest-home');
    expect(plugin.name['zh']).toBe('首页');
    const zh = JSON.parse(await read('locale/zh.json')) as { meta: { title: string; description: string } };
    expect(zh.meta.title).toBe('首页');
    expect(zh.meta.description.length).toBeGreaterThan(10);
  });
});
