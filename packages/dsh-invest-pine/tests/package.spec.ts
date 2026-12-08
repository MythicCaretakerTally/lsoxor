// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 包清单的契约:许可证边界与 DSH 装载面。
 *
 * 这些字段没有一个会在运行时抛错 —— 装错了、许可证写错了,都要等到发布之后
 * 才会有人发现,所以在这里逐条钉住。
 */
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

interface Manifest {
  name?: string;
  version?: string;
  type?: string;
  license?: string;
  main?: string;
  exports?: Record<string, string>;
  files?: string[];
  dsh?: { bundle?: { patch?: string }; client?: { platform?: string } };
  peerDependencies?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  engines?: { node?: string };
}

const manifest = JSON.parse(
  await readFile(new URL('../package.json', import.meta.url), 'utf8'),
) as Manifest;

describe('package.json', () => {
  it('是 AGPL-3.0-only 的独立包,不是私有包', () => {
    expect(manifest.name).toBe('dsh-invest-pine');
    expect(manifest.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(manifest.license).toBe('AGPL-3.0-only');
    expect(manifest.type).toBe('module');
    // private 一旦为真,pnpm publish 会直接拒绝 —— 但包本身要能发布。
    expect((manifest as { private?: boolean }).private).toBeUndefined();
  });

  it('两个半都有导出,主入口指向 host 半', () => {
    expect(manifest.main).toBe('./lib/index.js');
    expect(manifest.exports).toEqual({
      '.': './lib/index.js',
      './client': './lib/client.js',
      './locale/*.json': './locale/*.json',
      './package.json': './package.json',
    });
  });

  it('把核心与 pinets 声明为 peer,AGPL 引擎只在构建期声明', () => {
    // workspace:^ 发布时变成 ^0.1.0(不是精确 0.1.0):子插件要接受核心的补丁版本。
    expect(manifest.peerDependencies?.['dsh-invest']).toBe('workspace:^');
    expect(manifest.peerDependencies?.pinets).toBe('>=0.13');
    // 核心是 peer(由宿主提供);写进 dependencies 会让同一个进程里装进第二份核心。
    expect(manifest.dependencies?.['dsh-invest']).toBeUndefined();
    expect(manifest.devDependencies?.['dsh-invest']).toBe('workspace:*');
    // 引擎与 Vela 都打进 lib/client.js;写成运行期依赖会让每个用户都去 registry 上
    // 解析它们 —— Vela UI 的 @zag-js 版本就曾让国内镜像上的安装整体失败。
    expect(manifest.devDependencies?.['@luxalgo/vela']).toBe('^0.11.2');
    expect(manifest.devDependencies?.['@luxalgo/vela-pinets']).toBe('^0.3.6');
    expect(manifest.devDependencies?.pinets).toBe('^0.13.1');
  });

  it('声明 DSH 客户端装载面与 bundle patch', () => {
    expect(manifest.dsh?.client?.platform).toBe('web');
    expect(manifest.dsh?.bundle?.patch).toBe('./cordis.patch.yml');
    expect(manifest.files).toContain('cordis.patch.yml');
  });

  it('发布内容包含许可证与两个产物,不包含源码或 sourcemap', () => {
    expect(manifest.files).toEqual(expect.arrayContaining([
      'lib/index.js',
      'lib/client.js',
      'LICENSE',
      'README.md',
      'THIRD-PARTY-NOTICES.md',
    ]));
    expect(manifest.files?.some((file) => file.endsWith('.map'))).toBe(false);
    expect(manifest.files?.some((file) => file.startsWith('src/'))).toBe(false);
  });

  it('cordis patch 插入的正是本包', async () => {
    const patch = await readFile(new URL('../cordis.patch.yml', import.meta.url), 'utf8');
    expect(patch).toContain('id: dsh-invest-pine');
    expect(patch).toContain('name: dsh-invest-pine');
  });

  it('LICENSE 是 AGPL 全文,而不是摘要', async () => {
    const text = await readFile(new URL('../LICENSE', import.meta.url), 'utf8');
    expect(text.startsWith('                    GNU AFFERO GENERAL PUBLIC LICENSE')).toBe(true);
    expect(text).toContain('Version 3, 19 November 2007');
    expect(Buffer.byteLength(text)).toBeGreaterThan(30_000);
  });

  it('README 第一行声明许可证边界', async () => {
    const text = await readFile(new URL('../README.md', import.meta.url), 'utf8');
    const firstLine = text.split('\n')[0] ?? '';
    // 钉住**配对**:AGPL 是本包,MIT 是核心;只查两个字面量时把两者对调也会通过。
    expect(firstLine).toContain('本包是 **AGPL-3.0-only**');
    expect(firstLine).toContain('与 MIT 许可的核心');
    expect(firstLine).toContain('分开分发');
  });

  it('THIRD-PARTY-NOTICES 逐个列出打包的第三方', async () => {
    const text = await readFile(new URL('../THIRD-PARTY-NOTICES.md', import.meta.url), 'utf8');
    expect(text).toContain('@luxalgo/vela-pinets');
    expect(text).toContain('pinets');
    expect(text).toContain('@luxalgo/vela');
    expect(text).toContain('AGPL-3.0-only');
    expect(text).toContain('Apache-2.0');
    // pinets 的 MIT 转译器依赖随它的浏览器构建一起进产物,不能漏报。
    for (const pkg of ['acorn', 'acorn-walk', 'astring']) {
      expect(text).toContain(`\`${pkg}\``);
    }
    expect(text).toContain('Copyright (C) 2012-2022 by various contributors');
    expect(text).toContain('Copyright (C) 2012-2020 by various contributors');
    expect(text).toContain('Copyright (c) 2015, David Bonnet');
    /*
     * 版本以**产物**为准:pinets 的 dist 内联的是 acorn 8.16.0;本仓库 pnpm 解析到的
     * 8.19.0 根本没进 pine 的 bundle。旧声明写 8.19.0 就是一份不实的清单。
     */
    expect(text).toContain('8.16.0');
    expect(text).not.toContain('8.19.0');
  });
});

/*
 * 许可证边界是**两个清单之间的关系**,单看任何一份都看不出来:
 * MIT 核心不能把 AGPL 子插件(或同样 AGPL 的 pinets)写进 dependencies。
 *
 * 刻意**不**断言根 README 的措辞:文档会被重写,而"某个小节标题叫什么"不是
 * 契约 —— 判据落在清单上,重写首页不该把发布闸门弄红。
 */
describe('许可证边界', () => {
  it('MIT 核心的 dependencies 里没有 AGPL 子插件与 pinets', async () => {
    const core = JSON.parse(
      await readFile(new URL('../../dsh-invest/package.json', import.meta.url), 'utf8'),
    ) as Manifest;
    expect(core.name).toBe('dsh-invest');
    expect(core.license).toBe('MIT');
    expect(core.dependencies?.['dsh-invest-pine']).toBeUndefined();
    expect(core.dependencies?.pinets).toBeUndefined();
    // 反向也要成立:核心连 peer 都不该声明 AGPL 子插件(peer 也会被预检拉进来)。
    expect(core.peerDependencies?.['dsh-invest-pine']).toBeUndefined();
  });

});
