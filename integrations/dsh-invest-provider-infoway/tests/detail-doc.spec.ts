// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 插件详情页(`meta.detail`)的清单面。
 *
 * 宿主的插件页按 `locale/<lang>.json` 的 `meta.detail` 去包里读一份 Markdown;
 * 路径写错、忘了放进 `files`、或者文档里没有链接,用户在「设置 → 插件 → Infoway」
 * 看到的都是一张空页,而构建与打包**都不会报错**。这些用例把那条链钉在包内。
 */

import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

const root = new URL('../', import.meta.url);

/** 读包内的一份文件。 */
async function read(path: string): Promise<string> {
  return await readFile(new URL(path, root), 'utf8');
}

/** 读 locale。 */
async function locale(language: 'zh' | 'en'): Promise<{ meta?: { title?: string; description?: string; detail?: string } }> {
  return JSON.parse(await read(`locale/${language}.json`)) as {
    meta?: { title?: string; description?: string; detail?: string };
  };
}

describe('插件详情页', () => {
  it('中文与英文的 meta.detail 指向各自的文档', async () => {
    expect((await locale('zh')).meta?.detail).toBe('docs/DETAIL.zh.md');
    expect((await locale('en')).meta?.detail).toBe('docs/DETAIL.md');
  });

  it('两份文档都存在、非空,并且不带 H1(标题由宿主的 hero 画)', async () => {
    for (const path of ['docs/DETAIL.md', 'docs/DETAIL.zh.md']) {
      const body = await read(path);
      expect(body.trim().length, `${path} 不该为空`).toBeGreaterThan(0);
      expect(body.startsWith('# '), `${path} 不该以 H1 开头`).toBe(false);
      expect(/\n# /u.test(body), `${path} 不该有第二个 H1`).toBe(false);
    }
  });

  it('详情页说清三件事:覆盖哪些市场、Key 配在哪、免费档限制', async () => {
    for (const path of ['docs/DETAIL.md', 'docs/DETAIL.zh.md']) {
      const body = await read(path);
      expect(body).toMatch(/API Key|API key|INFOWAY_API_KEY/u);
      expect(body).toMatch(/429/u);
      // 至少三个可点的外链(宿主详情页只渲染纯文本与链接)。
      expect(body.match(/\]\(https?:\/\//gu)?.length ?? 0).toBeGreaterThanOrEqual(3);
    }
  });

  it('package.json 的 files 会把两份文档带进 tarball', async () => {
    const pkg = JSON.parse(await read('package.json')) as { files?: readonly string[] };
    const files = pkg.files ?? [];
    for (const path of ['docs/DETAIL.md', 'docs/DETAIL.zh.md']) {
      expect(files, `files 里缺 ${path}`).toContain(path);
    }
  });
});
