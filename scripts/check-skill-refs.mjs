/**
 * 校验技能文档里的 `path:line` 引用与相对链接。
 *
 * 为什么需要它：技能里的每一条结构事实都写成「路径 + 行号」，而仓库一直在动
 * （本文件写下当天 AGENTS.md 就改过两次、还新增过一个 provider）。语义漂移抓不到，
 * 但「文件被删 / 被移 / 被截断 / 行号越界」能机械抓住 —— 那正是历史上
 * `provideDetail`、`projectSource` 这类事故的成因。
 *
 * 判据：
 *   1. 反引号里的 `some/file.ts:12` 或 `some/file.ts:12-34` 必须解析得到一个真实文件，
 *      且起始行在文件长度内、该行非空。
 *   2. Markdown 相对链接 `[x](./y.md)` 的目标必须存在。
 *
 * 短路径（`shared/invest/identity.ts:30`）按唯一后缀解析；命中多个视为歧义并报错。
 * 用法：node scripts/check-skill-refs.mjs [目录…]（缺省 `.dsh/skills`）
 */
import { readdir, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

const ROOT = resolve(new URL('..', import.meta.url).pathname);
const TARGETS = process.argv.slice(2);
const SCAN_DIRS = (TARGETS.length > 0 ? TARGETS : ['.dsh/skills']).map((one) => resolve(ROOT, one));

const SKIP_DIRS = new Set(['node_modules', '.git', 'lib', 'dist', 'bin', 'artifacts', '.tmp']);
const EXTENSIONS = ['.ts', '.tsx', '.mjs', '.cjs', '.js', '.json', '.yml', '.yaml', '.md', '.css'];

/** 仓库里所有文件（排除构建产物与依赖），用于后缀解析。 */
async function indexRepo() {
  const files = [];
  async function walk(dir) {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.') && entry.name !== '.dsh') continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        await walk(full);
      } else if (entry.isFile()) {
        files.push(relative(ROOT, full).split(sep).join('/'));
      }
    }
  }
  await walk(ROOT);
  return files;
}

async function markdownFiles(dir) {
  const out = [];
  async function walk(current) {
    let entries;
    try {
      entries = await readdir(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile() && entry.name.endsWith('.md')) out.push(full);
    }
  }
  await walk(dir);
  return out;
}

/** 解析引用路径：精确优先，否则唯一后缀。 */
function resolveRef(pathText, fileIndex) {
  // 先试真实路径：索引刻意跳过了 node_modules 与构建产物，而引用可能会指向它们。
  if (fileIndex.has(pathText) || existsSync(resolve(ROOT, pathText))) return { ok: true, path: pathText };
  const suffix = `/${pathText}`;
  const hits = [...fileIndex].filter((one) => one.endsWith(suffix));
  if (hits.length === 1) return { ok: true, path: hits[0], short: true };
  if (hits.length > 1) {
    return { ok: false, reason: `歧义（${hits.length} 个后缀匹配：${hits.slice(0, 3).join('、')}…）` };
  }
  return { ok: false, reason: '文件不存在' };
}

const failures = [];
const stat = { refs: 0, short: 0, links: 0, skipped: 0 };
const missingProjects = new Set();

/**
 * 引用落在 `references/<项目>` 下、而这个项目没有检出时返回项目路径。
 *
 * `references/*` 是开发机上的只读 symlink，CI 的 checkout 里它们是悬空的。
 * 项目目录存在、只是里面某个文件被删/被移 → 仍然算失败；整棵参照树不在才跳过。
 * @param pathText - 引用里的路径。
 * @returns 未检出的 `references/<项目>`；不适用时 undefined。
 */
function uncheckedReferenceRoot(pathText) {
  if (!pathText.startsWith('references/')) return undefined;
  const project = pathText.split('/').slice(0, 2).join('/');
  if (project === 'references/' || project === 'references') return undefined;
  return existsSync(resolve(ROOT, project)) ? undefined : project;
}
const fileIndex = new Set(await indexRepo());
const lineCache = new Map();

/** 读文件的行数组（按需、只读一次）。 */
async function linesOf(pathText) {
  if (!lineCache.has(pathText)) {
    lineCache.set(pathText, (await readFile(resolve(ROOT, pathText), 'utf8')).split('\n'));
  }
  return lineCache.get(pathText);
}

const REF = /^(.+?):(\d+)(?:-(\d+))?$/;
const LINK = /\[[^\]]*\]\(([^)\s]+)\)/g;

/** 第一遍：收集（同步），第二遍：校验（可 await）。 */
const collected = [];
for (const dir of SCAN_DIRS) {
  if (!existsSync(dir)) {
    failures.push({ file: relative(ROOT, dir), line: 0, message: '扫描目录不存在' });
    continue;
  }
  for (const abs of await markdownFiles(dir)) {
    const rel = relative(ROOT, abs).split(sep).join('/');
    const rows = (await readFile(abs, 'utf8')).split('\n');
    rows.forEach((row, index) => {
      for (const match of row.matchAll(/`([^`\n]+)`/g)) {
        const ref = match[1].trim();
        const parsed = REF.exec(ref);
        if (parsed === null) continue;
        const pathText = parsed[1];
        if (!EXTENSIONS.some((ext) => pathText.endsWith(ext))) continue;
        collected.push({
          ref,
          pathText,
          start: Number(parsed[2]),
          end: parsed[3] === undefined ? Number(parsed[2]) : Number(parsed[3]),
          markdown: rel,
          markdownLine: index + 1,
        });
      }
      for (const match of row.matchAll(LINK)) {
        const target = match[1];
        if (/^[a-z]+:/i.test(target) || target.startsWith('#')) continue;
        const clean = target.split('#')[0];
        if (clean === '') continue;
        stat.links += 1;
        const absent = uncheckedReferenceRoot(clean);
        if (absent !== undefined) {
          stat.skipped += 1;
          missingProjects.add(absent);
        } else if (!existsSync(resolve(dirname(abs), clean))) {
          failures.push({ file: rel, line: index + 1, message: `链接目标不存在：${target}` });
        }
      }
    });
  }
}

for (const item of collected) {
  stat.refs += 1;
  const absent = uncheckedReferenceRoot(item.pathText);
  if (absent !== undefined) {
    stat.skipped += 1;
    missingProjects.add(absent);
    continue;
  }
  const resolved = resolveRef(item.pathText, fileIndex);
  if (!resolved.ok) {
    failures.push({ file: item.markdown, line: item.markdownLine, message: `引用 ${item.ref}：${resolved.reason}` });
    continue;
  }
  if (resolved.short === true) stat.short += 1;
  if (item.end < item.start) {
    failures.push({ file: item.markdown, line: item.markdownLine, message: `引用 ${item.ref}：行号区间倒序` });
    continue;
  }
  const lines = await linesOf(resolved.path);
  if (item.start < 1 || item.start > lines.length) {
    failures.push({
      file: item.markdown,
      line: item.markdownLine,
      message: `引用 ${item.ref}：起始行越界（${resolved.path} 共 ${lines.length} 行）`,
    });
    continue;
  }
  if (item.end > lines.length) {
    failures.push({
      file: item.markdown,
      line: item.markdownLine,
      message: `引用 ${item.ref}：结束行越界（${resolved.path} 共 ${lines.length} 行）`,
    });
    continue;
  }
  if ((lines[item.start - 1] ?? '').trim() === '') {
    failures.push({
      file: item.markdown,
      line: item.markdownLine,
      message: `引用 ${item.ref}：起始行是空行（指示位置失效）`,
    });
  }
}

if (failures.length > 0) {
  console.error(`技能引用校验失败 ${failures.length} 项：`);
  for (const failure of failures) {
    console.error(`  ${failure.file}:${failure.line} —— ${failure.message}`);
  }
  process.exit(1);
}

console.log(
  `技能引用校验通过：${stat.refs} 条 path:line（其中 ${stat.short} 条按后缀解析）、${stat.links} 条相对链接。`
  + (stat.skipped === 0 ? '' : `跳过 ${stat.skipped} 条未检出的参照项目：${[...missingProjects].join('、')}`),
);
