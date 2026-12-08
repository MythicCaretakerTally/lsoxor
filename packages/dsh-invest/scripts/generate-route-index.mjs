/**
 * 从 `scripts/http-routes.mjs` 生成 `src/generated/http-route-index.ts`。
 *
 * 构建期运行（`scripts/build.mjs`），两件事：
 *  1. 生成 404 响应与 `ROUTE_INDEX` 共同消费的字符串数组；
 *  2. 扫各 handler 的路由字面量，发现清单漏项就让构建失败。
 *
 * 扫描只覆盖 `route/path/pathname === '...'` 与 `.startsWith('...')`。
 * 正则拼出来的动态路径（`/lake/intents/:id/progress` 这类）扫不到，必须
 * 手写进清单；它们的“真的被分派”由 `scripts/verify.mjs` 的探针兜底。
 *
 * @module dsh-invest/scripts/generate-route-index
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HTTP_ROUTES } from './http-routes.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const PREFIX = '/dsh-invest';
const OUT = join(ROOT, 'src/generated/http-route-index.ts');

/** 扫描目标：文件 + 该文件里相对路径要补的前缀。 */
const SCAN = [
  { file: 'src/index.ts', prefix: '' },
  { file: 'src/host/trading/routes.ts', prefix: '/trading' },
  { file: 'src/host/lake/routes.ts', prefix: '' },
  { file: 'src/host/watchlist/routes.ts', prefix: '' },
  { file: 'src/host/outbox/routes.ts', prefix: '' },
  { file: 'src/host/catalog/routes.ts', prefix: '' },
  { file: 'src/host/detail/routes.ts', prefix: '' },
  { file: 'src/host/invest/datasets/routes.ts', prefix: '' },
  { file: 'src/host/invest/scenes/routes.ts', prefix: '' },
  { file: 'src/host/invest/provider-config-routes.ts', prefix: '' },
  { file: 'src/host/invest/provider-status-routes.ts', prefix: '' },
  { file: 'src/host/invest/routes.ts', prefix: '' },
];

const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);

/** 规范化文档路径：不以 `/` 结尾（根路径除外）。 */
function normalizePath(path) {
  if (path === '/') return path;
  return path.replace(/\/+$/, '');
}

/** 校验清单本身。 */
function validate(routes) {
  const seen = new Set();
  for (const route of routes) {
    if (typeof route?.path !== 'string' || !route.path.startsWith('/')) {
      throw new Error(`route catalog: 非法 path ${JSON.stringify(route?.path)}`);
    }
    if (!Array.isArray(route.methods) || route.methods.length === 0) {
      throw new Error(`route catalog: ${route.path} 没有 methods`);
    }
    const path = normalizePath(route.path);
    if (path.includes('//')) throw new Error(`route catalog: ${path} 有重复斜杠`);
    for (const method of route.methods) {
      if (!METHODS.has(method)) throw new Error(`route catalog: ${path} 的 ${method} 不是已知方法`);
      const key = `${method} ${path}`;
      if (seen.has(key)) throw new Error(`route catalog: ${key} 重复`);
      seen.add(key);
    }
  }
}

/** 去掉注释；注释里出现的路径不该被当成路由。 */
function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

/** 抽取一个文件里的路由字面量（带行号）。 */
function literalsOf(file, text) {
  const out = [];
  const pattern = /(?:route|path|pathname)\s*(?:===|!==|\.startsWith\()\s*'([^']*)'/g;
  for (const match of text.matchAll(pattern)) {
    const value = match[1];
    if (!value.startsWith('/')) continue;
    const line = text.slice(0, match.index).split('\n').length;
    out.push({ value, line });
  }
  return out;
}

/** 一个清单项是否覆盖这条字面量：精确相等，或以它为路径前缀。 */
function covers(routes, literal) {
  const path = normalizePath(literal);
  return routes.some((route) => {
    const candidate = normalizePath(route.path);
    return candidate === path || candidate.startsWith(`${path}/`);
  });
}

/** 生成清单字符串。 */
function render(routes) {
  const lines = [];
  for (const route of routes) {
    const path = normalizePath(route.path);
    const full = path === '/' ? PREFIX : `${PREFIX}${path}`;
    for (const method of route.methods) lines.push(`${method} ${full}`);
  }
  return lines;
}

/** 跑生成与覆盖检查；返回生成的字符串数组。 */
export async function generateRouteIndex() {
  validate(HTTP_ROUTES);
  const index = render(HTTP_ROUTES);
  const problems = [];

  for (const target of SCAN) {
    const text = stripComments(await readFile(join(ROOT, target.file), 'utf8'));
    for (const literal of literalsOf(target.file, text)) {
      if (literal.value === '/' && target.prefix === '') continue;
      if (literal.value === PREFIX || literal.value.startsWith(`${PREFIX}/`)) continue;
      const full = target.prefix === ''
        ? literal.value
        : literal.value === '/' ? target.prefix
          : literal.value.startsWith(target.prefix) ? literal.value
            : `${target.prefix}${literal.value}`;
      if (!covers(HTTP_ROUTES, full)) {
        problems.push(`${target.file}:${literal.line} 的路由 '${literal.value}' 不在 http-routes.mjs 里（补成 '${normalizePath(full)}'）`);
      }
    }
  }

  if (problems.length > 0) {
    throw new Error(`路由清单漏项:\n  ${problems.join('\n  ')}`);
  }

  const body = [
    '/**',
    ' * 由 `scripts/generate-route-index.mjs` 从 `scripts/http-routes.mjs` 生成。',
    ' * 不要手改；改清单后跑 `pnpm run build`。',
    ' */',
    '',
    'export const HTTP_ROUTE_INDEX = [',
    ...index.map((one) => `  ${JSON.stringify(one)},`),
    '] as const;',
    '',
  ].join('\n');
  await mkdir(dirname(OUT), { recursive: true });
  await writeFile(OUT, body, 'utf8');
  return index;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const index = await generateRouteIndex();
  console.log(`dsh-invest: 生成 ${index.length} 条路由 → src/generated/http-route-index.ts`);
}
