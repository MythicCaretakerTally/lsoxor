/**
 * 模块边界门禁：包边界、核心包的 client/shared → host 方向、以及包内运行期环。
 *
 * 这三条是 2026-12-05 坏味道审计里"没有机器门禁"的部分（`docs/superpowers/specs/2026-12-05-code-smell-audit.md`）。
 * 存量违规按**边**逐条列在下面的白名单里，新加一条就失败；不要靠"反正已经有几百条"放行。
 *
 * 为什么 `shared → host` 只在 provider 包里按 `manifest*.ts` 豁免：provider 的
 * `src/shared/manifest.ts` 是它把 host 切面接进注册面的**入口**（29 个包都是这个形状），
 * 不是失控的耦合。核心没有这条豁免 —— 它的 `shared/invest/manifest.ts` 反过来 import
 * host 执行器类型，是已知的待办，只给这两条边开口。
 *
 * @module tests/build/import-boundaries
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

/** 仓库根：本文件在 `packages/dsh-invest/tests/build/`。 */
const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const SCAN_ROOTS = ['packages', 'integrations', 'apps'];
const SKIP_DIRS = new Set(['node_modules', 'lib', 'dist', 'tests', '.vite', 'bin']);
const CORE = 'packages/dsh-invest';

/** 现有的 client → host 边；全是类型再导出，等对应契约下沉 shared 时删掉。 */
const CLIENT_TO_HOST = new Set([
  'packages/dsh-invest/src/client/components/preferences-dialog.tsx -> ../../host/feed/egress.ts',
  'packages/dsh-invest/src/client/components/settings-card.tsx -> ../../host/feed/egress.ts',
  'packages/dsh-invest/src/client/settings-api.ts -> ../host/feed/egress.ts',
  'packages/dsh-invest-home/src/client/discover/container.tsx -> ../../host/registry.ts',
  'packages/dsh-invest-home/src/client/discover/customize-dialog.tsx -> ../../host/registry.ts',
  'packages/dsh-invest-home/src/client/discover/shell.tsx -> ../../host/registry.ts',
  'packages/dsh-invest-home/src/client/discover/use-layout.ts -> ../../host/registry.ts',
  'packages/dsh-invest-home/src/client/service.ts -> ../host/registry.ts',
  'packages/dsh-invest-home/src/client/types.ts -> ../host/registry.ts',
]);

/** 核心 shared → host 的现有边（`manifest.ts` 注释里写着"等 shared 化后再撤"）。 */
const CORE_SHARED_TO_HOST = new Set([
  'packages/dsh-invest/src/shared/invest/manifest.ts -> ../../host/trading/executors.ts',
  'packages/dsh-invest/src/shared/invest/manifest.ts -> ../../host/trading/exchange-registry.ts',
]);

/** 现有的运行期环；四对都是同一件事的两半互相引用（类型擦除后仍成环）。 */
const RUNTIME_CYCLES = [
  ['packages/dsh-invest-schedule/src/shared/constants.ts', 'packages/dsh-invest-schedule/src/shared/schedule.ts'],
  ['integrations/dsh-invest-provider-binance/src/host/binance-archive.ts', 'integrations/dsh-invest-provider-binance/src/host/binance-usdm.ts'],
  ['integrations/dsh-invest-provider-ccxt/src/host/lake.ts', 'integrations/dsh-invest-provider-ccxt/src/host/venue.ts'],
  ['integrations/dsh-invest-provider-tencent-finance/src/host/datasets.ts', 'integrations/dsh-invest-provider-tencent-finance/src/host/ticks-dataset.ts'],
].map((pair) => [...pair].sort().join(' -> '));

interface SourceFile {
  readonly absolute: string;
  readonly relative: string;
  readonly packageRoot: string;
}

interface ImportEdge {
  readonly from: SourceFile;
  readonly specifier: string;
  readonly target: SourceFile;
  readonly typeOnly: boolean;
}

/** 递归收集源码；`lib`/`dist`/`tests` 不是边界判据的对象。 */
function collectSources(): SourceFile[] {
  const files: SourceFile[] = [];
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) walk(join(directory, entry.name));
        continue;
      }
      if (!/\.(ts|tsx)$/.test(entry.name) || /\.d\.ts$/.test(entry.name)) continue;
      const absolute = join(directory, entry.name);
      files.push({
        absolute,
        relative: relative(ROOT, absolute).split('\\').join('/'),
        packageRoot: packageRootOf(absolute),
      });
    }
  };
  for (const root of SCAN_ROOTS) walk(join(ROOT, root));
  return files;
}

/** 向上找最近的 package.json，作为"包"的边界。 */
function packageRootOf(absolute: string): string {
  let current = dirname(absolute);
  while (current.startsWith(ROOT)) {
    if (existsSync(join(current, 'package.json'))) {
      return relative(ROOT, current).split('\\').join('/');
    }
    current = dirname(current);
  }
  return '';
}

/**
 * 去掉注释再找 import。
 *
 * 文档里写着 `import x from './y'` 的示例不算边；行尾注释只在 `//` 前是空白时删，
 * 免得把 `https://` 当成注释（与 `logging.spec.ts` 同一套去注释规则）。
 */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|\s)\/\/[^\n]*/g, '$1');
}

/** 相对 specifier → 仓库里的真实文件；裸包名返回 undefined。 */
function resolveSpecifier(from: string, specifier: string, files: Set<string>): string | undefined {
  if (!specifier.startsWith('.')) return undefined;
  const base = resolve(dirname(from), specifier);
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')]) {
    if (files.has(candidate)) return candidate;
  }
  return undefined;
}

/** 收集每条能落到仓库内文件的 import/export 边。 */
function collectEdges(sources: readonly SourceFile[]): ImportEdge[] {
  const byAbsolute = new Map(sources.map((file) => [file.absolute, file]));
  const paths = new Set(byAbsolute.keys());
  const edges: ImportEdge[] = [];
  for (const file of sources) {
    const source = stripComments(readFileSync(file.absolute, 'utf8'));
    const push = (specifier: string, typeOnly: boolean): void => {
      const target = resolveSpecifier(file.absolute, specifier, paths);
      if (target === undefined) return;
      edges.push({ from: file, specifier, target: byAbsolute.get(target)!, typeOnly });
    };
    const staticImport = /(?:^|[\n;])\s*(import|export)([\s\S]*?)from\s*['"]([^'"]+)['"]/g;
    for (let match = staticImport.exec(source); match !== null; match = staticImport.exec(source)) {
      push(match[3]!, /^\s*type\b/.test(match[2]!));
    }
    const dynamicImport = /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
    for (let match = dynamicImport.exec(source); match !== null; match = dynamicImport.exec(source)) {
      push(match[1]!, false);
    }
  }
  return edges;
}

const sources = collectSources();
const edges = collectEdges(sources);

describe('模块边界', () => {
  test('相对 import 不跨包', () => {
    const offenders = edges
      .filter((edge) => edge.from.packageRoot !== edge.target.packageRoot)
      .map((edge) => `${edge.from.relative} -> ${edge.specifier} (${edge.target.relative})`);
    expect(offenders, offenders.join('\n')).toEqual([]);
  });

  test('client 不 import host（现有类型再导出除外）', () => {
    const offenders = edges
      .filter((edge) => edge.from.relative.includes('/src/client/'))
      .filter((edge) => edge.target.relative.includes('/src/host/'))
      .filter((edge) => !CLIENT_TO_HOST.has(`${edge.from.relative} -> ${edge.specifier}`))
      .map((edge) => `${edge.from.relative} -> ${edge.specifier} (${edge.target.relative})`);
    expect(offenders, offenders.join('\n')).toEqual([]);
  });

  test('shared 不 import host（provider 的 manifest 接线与核心的两条现有边除外）', () => {
    const offenders = edges
      .filter((edge) => edge.from.relative.includes('/src/shared/'))
      .filter((edge) => !edge.typeOnly)
      .filter((edge) => edge.target.relative.includes('/src/host/'))
      .filter((edge) => {
        if (edge.from.packageRoot === CORE) {
          return !CORE_SHARED_TO_HOST.has(`${edge.from.relative} -> ${edge.specifier}`);
        }
        return !/manifest[^/]*\.ts$/.test(edge.from.relative);
      })
      .map((edge) => `${edge.from.relative} -> ${edge.specifier} (${edge.target.relative})`);
    expect(offenders, offenders.join('\n')).toEqual([]);
  });

  test('包内没有新增的运行期环', () => {
    const runtimeEdges = new Map<string, string[]>();
    for (const edge of edges) {
      if (edge.typeOnly || edge.from.packageRoot !== edge.target.packageRoot) continue;
      const list = runtimeEdges.get(edge.from.relative) ?? [];
      list.push(edge.target.relative);
      runtimeEdges.set(edge.from.relative, list);
    }
    const found = stronglyConnected([...new Set(sources.map((file) => file.relative))], runtimeEdges)
      .map((component) => [...component].sort().join(' -> '))
      .filter((key) => !RUNTIME_CYCLES.includes(key));
    expect(found, found.join('\n')).toEqual([]);
  });
});

/** Tarjan 强连通分量；只返回规模 > 1 的环。 */
function stronglyConnected(vertices: readonly string[], graph: ReadonlyMap<string, readonly string[]>): string[][] {
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const components: string[][] = [];
  let next = 0;
  const visit = (vertex: string): void => {
    index.set(vertex, next);
    low.set(vertex, next);
    next += 1;
    stack.push(vertex);
    onStack.add(vertex);
    for (const target of graph.get(vertex) ?? []) {
      if (!index.has(target)) {
        visit(target);
        low.set(vertex, Math.min(low.get(vertex)!, low.get(target)!));
      } else if (onStack.has(target)) {
        low.set(vertex, Math.min(low.get(vertex)!, index.get(target)!));
      }
    }
    if (low.get(vertex) !== index.get(vertex)) return;
    const component: string[] = [];
    let popped = '';
    do {
      popped = stack.pop()!;
      onStack.delete(popped);
      component.push(popped);
    } while (popped !== vertex);
    if (component.length > 1) components.push(component);
  };
  for (const vertex of vertices) if (!index.has(vertex)) visit(vertex);
  return components;
}
