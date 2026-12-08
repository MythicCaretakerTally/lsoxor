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
    expect(pkg['name']).toBe('dsh-invest-provider-viben');
    expect(pkg['main']).toBe('./lib/index.js');
    expect((pkg['exports'] as Record<string, unknown>)['./client']).toBe('./lib/client.js');
    expect((pkg['dsh'] as { bundle: { patch: string } }).bundle.patch).toBe('./cordis.patch.yml');
    expect((pkg['dsh'] as { client: { platform: string } }).client.platform).toBe('web');
    expect((pkg['dsh'] as { client: { inject: string[] } }).client.inject).toContain('dsh-invest-home');
    const peers = pkg['peerDependencies'] as Record<string, string>;
    expect(peers['dsh-invest']).toMatch(/^workspace:/);
    expect(peers['dsh-invest-home']).toMatch(/^workspace:/);
  });

  it('cordis.patch.yml 的 insert 用完整包名', async () => {
    const patch = await read('cordis.patch.yml');
    expect(patch).toContain('id: dsh-invest-provider-viben');
    expect(patch).toContain('name: dsh-invest-provider-viben');
  });

  it('locale 两份有中英文 meta', async () => {
    for (const path of ['locale/zh.json', 'locale/en.json']) {
      const meta = JSON.parse(await read(path)) as { meta: { title: string; description: string } };
      expect(meta.meta.title.length).toBeGreaterThan(0);
      expect(meta.meta.description.length).toBeGreaterThan(10);
    }
  });
});
