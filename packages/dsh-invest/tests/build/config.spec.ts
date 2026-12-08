/**
 * 构建配置的契约:externals 只有一份,banner 由包名参数化。
 *
 * 为什么值得单独钉住:externals 漏一项不会让构建失败 —— esbuild 会把 react 打进
 * 产物,浏览器里于是出现第二个 React 实例,hooks 在运行时才抛错;banner 写错包名
 * 则会被宿主 loader 静默跳过。两种失效都要等到「装进宿主」才暴露,所以在这里用
 * 静态判据挡住。
 *
 * ⚠️ 本文件用**动态 import**(specifier 是运行时拼出来的 URL)读实际的配置模块,
 * 而不是把期望值再抄一遍:抄一份等于让测试与实现各错各的。pine 的配置单独成模块
 * (`scripts/build-config.mjs`),正是为了让它能被 import 而不执行一次构建。
 */
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

interface EsbuildConfigLike {
  external: string[];
}

interface BuildConfig {
  CLIENT_EXTERNAL: string[];
  CLIENT_FOOTER: string;
  CLIENT_BUILD: EsbuildConfigLike;
  clientBanner: (name: string) => string;
  pkg: { name: string };
}

interface PineBuildConfig {
  CLIENT_BANNER: string;
  CLIENT_BUILD: EsbuildConfigLike;
  HOST_BUILD: EsbuildConfigLike;
}

/** 用 URL 而不是字面量 specifier:tsc 不会去解析一个 .mjs 源文件,也就不会要求声明文件。 */
const config = (await import(
  new URL('../../scripts/esbuild-config.mjs', import.meta.url).href
)) as BuildConfig;

const PINE_BUILD_URL = new URL('../../../dsh-invest-pine/scripts/build.mjs', import.meta.url);
const PINE_CONFIG_URL = new URL('../../../dsh-invest-pine/scripts/build-config.mjs', import.meta.url);
const PINE_PKG_URL = new URL('../../../dsh-invest-pine/package.json', import.meta.url);

const pineBuild = await readFile(PINE_BUILD_URL, 'utf8');
const pineConfigSource = await readFile(PINE_CONFIG_URL, 'utf8');
const pinePkg = JSON.parse(await readFile(PINE_PKG_URL, 'utf8')) as {
  name: string;
  files?: string[];
};

/** 读 pine 的**真配置对象**(import 不会触发构建,构建在 build.mjs 里)。 */
const pineConfig = (await import(PINE_CONFIG_URL.href)) as PineBuildConfig;

/** 核心配置模块里浏览器半必须标成 external 的模块(顺序也是契约的一部分)。 */
const EXPECTED_EXTERNAL = [
  'react',
  'react-dom',
  'react-dom/*',
  'react/jsx-runtime',
  '@deepseek-ai/*',
];

describe('CLIENT_EXTERNAL', () => {
  it('核心导出完整的一份 externals,顺序稳定', () => {
    expect(config.CLIENT_EXTERNAL).toEqual(EXPECTED_EXTERNAL);
  });

  it('核心的 CLIENT_BUILD.external 就是这份列表,且不含 dsh-invest', () => {
    // 两侧必须**指向同一份数组内容**:配置模块另抄一份时,改了外部列表却漏改构建项
    // 的失效会在这里暴露。
    expect(config.CLIENT_BUILD.external).toEqual(config.CLIENT_EXTERNAL);
    expect(config.CLIENT_BUILD.external).not.toContain('dsh-invest');
  });

  it('pine 从核心配置 import,而不是复制一份列表', () => {
    // 共享的**唯一判据**是这条 import 边 —— 复制过去的字面量在这里必须缺席。
    expect(pineConfigSource).toMatch(
      /import\s*\{[^}]*CLIENT_EXTERNAL[^}]*\}\s*from\s*'\.\.\/\.\.\/dsh-invest\/scripts\/esbuild-config\.mjs'/,
    );
    for (const source of [pineBuild, pineConfigSource]) {
      for (const marker of ["'react-dom/*'", "'react/jsx-runtime'", "'@deepseek-ai/*'", "'react'"]) {
        expect(source).not.toContain(marker);
      }
    }
  });

  it('pine 的 client external 在共享列表之后**追加** dsh-invest/client', () => {
    /*
     * 这条是防「漏掉核心公共件」的**配置级**判据:漏了它 esbuild 会把核心浏览器半
     * 内联进来,而产物里所有 `dsh-invest/client` 说明符都会消失 —— 只查产物说明符的
     * 闸门查不出来。核心与 pinets 的 host external 也在这里钉住。
     *
     * 只能写 `/client` 子路径:包名 `dsh-invest` 在 esbuild 里连子路径一起外部化,
     * 会把没有模块行的 `dsh-invest/identity` 留成运行期 require(浏览器里必抛)。
     */
    expect(pineConfig.CLIENT_BUILD.external).toEqual([...config.CLIENT_EXTERNAL, 'dsh-invest/client']);
    expect(pineConfig.CLIENT_BUILD.external).toContain('dsh-invest/client');
    expect(pineConfig.CLIENT_BUILD.external).not.toContain('dsh-invest');
    expect(pineConfig.HOST_BUILD.external).toEqual(['dsh-invest', 'pinets']);
  });
});

describe('浏览器半的 externals', () => {
  /**
   * 所有 client 构建里 `external` 那一行的文本。
   *
   * 判据是**包名不能整个外部化**:esbuild 的 `dsh-invest` external 连
   * `dsh-invest/identity` 一起外部化,而宿主客户端模块表只登记 `./client` 一个 id。
   * 2026-12-06 的线上表现就是东财七张卡片全显示「卡片组件未加载」。
   */
  async function clientExternalLines(): Promise<Array<{ file: string; line: string }>> {
    const { readdir } = await import('node:fs/promises');
    const repo = new URL('../../../../', import.meta.url);
    const roots = [new URL('integrations/', repo), new URL('packages/', repo)];
    const found: Array<{ file: string; line: string }> = [];
    for (const root of roots) {
      for (const entry of await readdir(root, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const dir = new URL(`${entry.name}/scripts/`, root);
        let files: string[];
        try {
          files = await readdir(dir);
        } catch {
          continue;
        }
        for (const name of files) {
          if (name !== 'build.mjs' && name !== 'build-config.mjs') continue;
          const text = await readFile(new URL(name, dir), 'utf8');
          for (const line of text.split('\n')) {
            if (line.includes('external:') && line.includes('CLIENT_EXTERNAL')) {
              found.push({ file: new URL(name, dir).pathname, line: line.trim() });
            }
          }
        }
      }
    }
    return found;
  }

  it('client external 只写 /client 子路径,不写包名本身', async () => {
    const lines = await clientExternalLines();
    expect(lines.length).toBeGreaterThan(0);
    for (const { file, line } of lines) {
      expect(line, file).not.toMatch(/['"]dsh-invest(?:-home)?['"]/);
      expect(line, file).not.toContain("'dsh-invest/identity'");
    }
  });
});

describe('banner / footer', () => {
  it('核心 banner 用核心包名', () => {
    expect(config.pkg.name).toBe('dsh-invest');
    expect(config.clientBanner(config.pkg.name)).toBe(
      'window.__ModuleLoader__.load({ id: "dsh-invest", factory: (require) => {'
      + '\nvar module = { exports: {} };'
      + '\nvar exports = module.exports;',
    );
  });

  it('pine banner 用 pine 自己的包名', () => {
    expect(pinePkg.name).toBe('dsh-invest-pine');
    expect(pineConfig.CLIENT_BANNER).toContain('id: "dsh-invest-pine"');
    expect(pineConfig.CLIENT_BANNER).toBe(config.clientBanner(pinePkg.name));
    // 包名参数化:pine 的配置必须把**自己的** pkg.name 交给同一个 helper。
    expect(pineConfigSource).toMatch(/clientBanner\(pkg\.name\)/);
    // 硬编码 banner 会让「改包名」变成一次静默失效 —— 这里不许它存在。
    for (const source of [pineBuild, pineConfigSource]) {
      expect(source).not.toMatch(/__ModuleLoader__\.load\(\{ id:/);
    }
  });

  it('footer 由同一个常量提供', () => {
    expect(config.CLIENT_FOOTER).toBe('\nreturn module.exports;\n}});');
    expect(pineConfigSource).toContain('CLIENT_FOOTER');
    expect(pineBuild).toContain('CLIENT_FOOTER');
  });
});

describe('pine 发布清单', () => {
  it('files 里没有 sourcemap(lib/ 会产出 .map,但它们不进 npm 包)', () => {
    expect(pinePkg.files?.some((file) => file.endsWith('.map'))).toBe(false);
  });
});

/*
 * 全链路的顺序是**功能性的**,不是排版偏好:核心的 verify 会跨包断言 pine 的产物,
 * 所以 pine 必须先构建完。顺序错了的表现是「核心 verify 里的跨包断言悄悄跳过」——
 * 一种绿色的失效。
 *
 * 判据写成**位置比较**而不是整串相等:脚本以后加构建后处理/额外 step 时不该误报,
 * 但「pine 在核心之前」「pine 的 check 在核心那串之后」必须成立。
 */
describe('全链路', () => {
  it('根 check:all:先建 pine,再核心,最后 pine', async () => {
    const root = JSON.parse(
      await readFile(new URL('../../../../package.json', import.meta.url), 'utf8'),
    ) as { scripts: Record<string, string> };

    const buildAll = root.scripts['build:all'] ?? '';
    const pineBuildAt = buildAll.indexOf('--filter dsh-invest-pine run build');
    const coreBuildAt = buildAll.indexOf('--filter dsh-invest run build');
    expect(pineBuildAt).toBeGreaterThan(-1);
    expect(coreBuildAt).toBeGreaterThan(pineBuildAt);

    const checkAll = root.scripts['check:all'] ?? '';
    const buildAllAt = checkAll.indexOf('build:all');
    const coreCheckAt = checkAll.indexOf('--filter dsh-invest run check:all');
    const pineCheckAt = checkAll.indexOf('--filter dsh-invest-pine run check:all');
    expect(buildAllAt).toBeGreaterThan(-1);
    expect(coreCheckAt).toBeGreaterThan(buildAllAt);
    expect(pineCheckAt).toBeGreaterThan(coreCheckAt);
  });

  it('CI:装依赖 → 建 pine → 建核心 → 核心 verify → pine check:all,行为测试独立分片', async () => {
    const ci = await readFile(new URL('../../../../.github/workflows/ci.yml', import.meta.url), 'utf8');
    const ordered = [
      'pnpm install --frozen-lockfile',
      'run: pnpm --filter dsh-invest-pine run build',
      'run: pnpm run build',
      // 带换行的 needle:排除 `verify:plugin` 的相似前缀。
      'run: pnpm run verify\n',
      'run: pnpm run verify:plugin',
      'pnpm --filter dsh-invest-pine run check:all',
    ];
    let previous = -1;
    for (const needle of ordered) {
      const at = ci.indexOf(needle);
      expect(at, needle).toBeGreaterThan(previous);
      previous = at;
    }
    // 行为测试挪进独立矩阵 job,按 vitest 的 --shard 分片;分片规则由 vitest 定。
    expect(ci).toContain('--shard=${{ matrix.shard }}/${{ strategy.job-total }}');
  });
});
