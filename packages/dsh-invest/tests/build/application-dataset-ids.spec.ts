// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 应用客户端直订 dataset 的存量门禁。
 *
 * 规则：同义多源的槽位由应用声明 scene，客户端订阅 scene；候选 dataset id 只出现在
 * provider 绑定里。单源数据仍可直订 —— 下面这份白名单就是「当前确实是单源」的清单，
 * 新增一项要说明理由，而不是让新直订静默长回来。
 *
 * @module tests/build/application-dataset-ids
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

/** 仓库根：本文件在 `packages/dsh-invest/tests/build/`。 */
const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

/** 受约束的应用插件客户端目录。provider 包不在内：它的自有面板归它自己。 */
const SCAN_ROOTS = [
  'packages/dsh-invest-market/src/client',
  'packages/dsh-invest-home/src/client',
];

/**
 * 允许直订的 dataset / 控制面 id。
 *
 * 每一项都必须是单源，或本身就是后端选源门面：
 *  - `eastmoney:flash` 是首页快讯的第二源，首页按 scene 订阅；
 *  - `dsh-invest-home:layout` 是控制面。
 *
 * 行情页已全部改走 scene（单源也有 scene），所以这里不再有它的 id。
 */
const ALLOWED_DIRECT = new Set([
  'eastmoney:flash',
  // home 的单源控制面
  'dsh-invest-home:layout',
]);

/** 从源码里抽出的直订 id。 */
interface Hit {
  readonly file: string;
  readonly id: string;
}

/** 递归收集 `.ts` / `.tsx`。 */
function sources(directory: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      files.push(...sources(join(directory, entry.name)));
      continue;
    }
    if (/\.(ts|tsx)$/.test(entry.name) && !/\.d\.ts$/.test(entry.name)) {
      files.push(join(directory, entry.name));
    }
  }
  return files;
}

/** 一条订阅 / 一个 dataset 常量。 */
const PATTERNS: readonly { readonly kind: string; readonly pattern: RegExp }[] = [
  { kind: 'useDataset', pattern: /useDataset(?:<[A-Za-z0-9_<>[\]|, .?:'\-{}]+>)?\s*\(\s*[^,]+,\s*'([^']+)'/g },
  { kind: 'useDetailDataset', pattern: /useDetailDataset(?:<[A-Za-z0-9_<>[\]|, .?:'\-{}]+>)?\s*\([^;]*?\{[^}]*?id:\s*'([^']+)'/g },
  { kind: 'subscribe', pattern: /(?:data|face|props\.data)\.subscribe\s*\(\s*'([^']+)'/g },
  { kind: 'datasetConst', pattern: /(?:const|let)\s+[A-Z0-9_]*DATASET[A-Z0-9_]*\s*=\s*'([^']+)'/g },
];

/** 收集所有命中。 */
function hits(): Hit[] {
  const found: Hit[] = [];
  for (const root of SCAN_ROOTS) {
    for (const absolute of sources(join(ROOT, root))) {
      const text = readFileSync(absolute, 'utf8');
      for (const { pattern } of PATTERNS) {
        pattern.lastIndex = 0;
        for (const match of text.matchAll(pattern)) {
          const id = match[1];
          if (id === undefined) continue;
          found.push({ file: relative(ROOT, absolute).split('\\').join('/'), id });
        }
      }
    }
  }
  return found;
}

describe('应用客户端直订 dataset', () => {
  test('只允许白名单里的单源 id；新增直订必须改这里或改用 scene', () => {
    const violations = hits().filter((hit) => !ALLOWED_DIRECT.has(hit.id));
    expect(
      violations.map((hit) => `${hit.file}: ${hit.id}`),
      '同义多源槽位请订阅 scene；单源直订请加入 ALLOWED_DIRECT 并说明理由',
    ).toEqual([]);
  });

  test('白名单里的 id 仍出现在客户端（防止过期项掩盖新增直订）', () => {
    const seen = new Set(hits().map((hit) => hit.id));
    const stale = [...ALLOWED_DIRECT].filter((id) => !seen.has(id));
    expect(stale, '这些 id 已不在应用客户端；从白名单删掉').toEqual([]);
  });
});
