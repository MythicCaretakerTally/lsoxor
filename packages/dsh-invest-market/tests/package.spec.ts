import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  name: string;
  main: string;
  exports: Record<string, string>;
  files: string[];
  dsh?: { bundle?: { patch?: string }; client?: { platform?: string; inject?: string[] } };
  peerDependencies?: Record<string, string>;
  dependencies?: Record<string, string>;
};

describe('包清单', () => {
  it('名字/入口/客户端出口', () => {
    expect(pkg.name).toBe('dsh-invest-market');
    expect(pkg.main).toBe('lib/index.js');
    expect(pkg.exports['.']).toBe('./lib/index.js');
    expect(pkg.exports['./client']).toBe('./lib/client.js');
    expect(pkg.dsh?.bundle?.patch).toBe('./cordis.patch.yml');
    expect(pkg.dsh?.client?.platform).toBe('web');
    expect(pkg.dsh?.client?.inject).toContain('dsh-invest');
  });

  it('发布内容包含两半与展示元数据', () => {
    for (const one of [
      'lib/index.js',
      'lib/client.js',
      'lib/client.market.js',
      'cordis.patch.yml',
      'locale/*.json',
      'icon.svg',
      'README.md',
      'CHANGELOG.md',
      'THIRD-PARTY-NOTICES.md',
      'LICENSE',
    ]) {
      expect(pkg.files).toContain(one);
    }
  });

  it('核心是 workspace peer；没有运行期核心依赖；图标与 Lucide 声明在', () => {
    expect(pkg.peerDependencies?.['dsh-invest']).toMatch(/^workspace:/);
    expect(pkg.dependencies?.['dsh-invest']).toBeUndefined();
    expect(pkg.dependencies?.['lucide-react']).toBeDefined();
    const notices = readFileSync(new URL('../THIRD-PARTY-NOTICES.md', import.meta.url), 'utf8');
    expect(notices).toContain('Lucide');
  });

  it('cordis.patch.yml 用完整包名', () => {
    const patch = readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8');
    expect(patch).toContain('id: dsh-invest-market');
    expect(patch).toContain('name: dsh-invest-market');
  });
});
