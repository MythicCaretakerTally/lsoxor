// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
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
    expect(pkg['name']).toBe('dsh-invest-ai');
    expect(pkg['main']).toBe('./lib/index.js');
    const exports = pkg['exports'] as Record<string, unknown>;
    expect(exports['.']).toBe('./lib/index.js');
    expect(exports['./client']).toBe('./lib/client.js');
    expect(exports['./locale/*.json']).toBe('./locale/*.json');
    const dsh = pkg['dsh'] as { bundle: { patch: string }; client: { platform: string; inject: string[] } };
    expect(dsh.bundle.patch).toBe('./cordis.patch.yml');
    expect(dsh.client.platform).toBe('web');
    expect(dsh.client.inject).toContain('dsh-invest');
    expect(dsh.client.inject).toContain('dsh-invest-home');
    expect(dsh.client.inject).toContain('dsh-invest-me');
    const peers = pkg['peerDependencies'] as Record<string, string>;
    expect(peers['dsh-invest']).toMatch(/^workspace:/);
    expect(peers['dsh-invest-home']).toMatch(/^workspace:/);
    expect(peers['dsh-invest-me']).toMatch(/^workspace:/);
  });

  it('cordis.patch.yml 的 insert 用完整包名', async () => {
    const patch = await read('cordis.patch.yml');
    expect(patch).toContain('id: dsh-invest-ai');
    expect(patch).toContain('name: dsh-invest-ai');
  });

  it('locale 两份、图标与第三方声明都在', async () => {
    for (const path of ['locale/zh.json', 'locale/en.json', 'icon.svg', 'THIRD-PARTY-NOTICES.md', 'LICENSE']) {
      await expect(read(path)).resolves.toBeTruthy();
    }
    const zh = JSON.parse(await read('locale/zh.json')) as { meta: { title: string; description: string } };
    const en = JSON.parse(await read('locale/en.json')) as { meta: { title: string; description: string } };
    expect(zh.meta.title).toBe('Token Plan');
    expect(zh.meta.description.length).toBeGreaterThan(10);
    expect(en.meta.title).toBe('Token Plan');
  });
});
