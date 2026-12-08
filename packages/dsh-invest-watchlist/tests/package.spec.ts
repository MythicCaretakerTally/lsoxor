// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 包清单的静态判据(装得上/loader 能认)。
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
    expect(pkg['name']).toBe('dsh-invest-watchlist');
    expect(pkg['main']).toBe('lib/index.js');
    expect((pkg['exports'] as Record<string, string>)['./client']).toBe('./lib/client.js');
    expect((pkg['dsh'] as { bundle: { patch: string } }).bundle.patch).toBe('./cordis.patch.yml');
    expect((pkg['dsh'] as { client: { platform: string } }).client.platform).toBe('web');
    expect((pkg['dsh'] as { client: { inject: string[] } }).client.inject).toContain('dsh-invest');
  });

  it('发布内容含主表 chunk', async () => {
    const pkg = JSON.parse(await read('package.json')) as { files: string[] };
    expect(pkg.files).toContain('lib/client.js');
    expect(pkg.files).toContain('lib/client.watchlist.js');
  });

  it('cordis.patch.yml 的 insert 用完整包名', async () => {
    const patch = await read('cordis.patch.yml');
    expect(patch).toContain('id: dsh-invest-watchlist');
    expect(patch).toContain('name: dsh-invest-watchlist');
  });

  it('locale 两份与 dsh.plugin.json 都在', async () => {
    for (const path of ['locale/zh.json', 'locale/en.json', 'dsh.plugin.json', 'icon.svg', 'THIRD-PARTY-NOTICES.md']) {
      await expect(read(path)).resolves.toBeTruthy();
    }
    const plugin = JSON.parse(await read('dsh.plugin.json')) as {
      contributes: { tabs: string[]; windows: string[] };
    };
    expect(plugin.contributes.tabs).toContain('dsh-invest-watchlist');
    expect(plugin.contributes.windows).toContain('watchlist:table');
  });

  it('至少包含核心 / react 的 peer 与 dev 依赖(workspace 协议)', async () => {
    const pkg = JSON.parse(await read('package.json')) as {
      peerDependencies: Record<string, string>;
      devDependencies: Record<string, string>;
    };
    expect(pkg.peerDependencies['dsh-invest']).toMatch(/^workspace:/);
    expect(pkg.devDependencies['dsh-invest']).toMatch(/^workspace:/);
    expect(pkg.peerDependencies['react']).toBeTruthy();
    expect(pkg.devDependencies['react']).toBeTruthy();
  });
});
