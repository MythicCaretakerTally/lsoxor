/**
 * oxlint 门禁：只拦**新增**，存量记在 `scripts/lint-baseline.json`。
 *
 * 为什么不是 `oxlint` 直接跑：本项目已经有一批存量违规（未使用的 import/变量、
 * 少数 `any` 与丢失的 promise）。一次性修完不现实，而"把规则关掉"等于没有规则。
 * 所以规则常开，存量按"文件 + 规则 + 那一行的文本指纹"记进 baseline，新增即失败。
 *
 * 指纹用**行文本**而不是字节偏移：oxlint 的 span 是 UTF-8 字节偏移，直接切
 * 中文源码会切到半个字符，而且行号会随文件增删漂移。行文本的变化只说明
 * 这一行的违规真的变了，正是我们要的信号。
 *
 * 本轮只覆盖 `src`（脚本、测试、配置文件不在判据内）；测试的放宽规则留到下一轮。
 *
 * 用法：
 *   pnpm run lint                    # 新增违规 → 退出码 1；修复后留下的旧条目只告警
 *   pnpm run lint -- --strict        # 旧条目也失败（CI 想更严时用）
 *   pnpm run lint:update-baseline    # 重写 baseline（只该在修复或删除后跑）
 *
 * @module scripts/lint
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BASELINE = join(ROOT, 'scripts/lint-baseline.json');
const OXLINT = join(ROOT, 'node_modules/oxlint/bin/oxlint');
const SCOPE = ['packages', 'integrations', 'apps'];

/** 一条违规所在行的规范化哈希；行号会漂移，行文本才是稳定的身份。 */
function lineHashOf(lineText) {
  return createHash('sha1').update(lineText.replace(/\s+/g, ' ').trim()).digest('hex').slice(0, 16);
}

/** 单条违规的稳定身份：文件 + 规则 + 行哈希。 */
function fingerprintOf(file, rule, hash) {
  return `${file}|${rule}|${hash}`;
}

/** 读 baseline；缺失时返回空表。 */
function readBaseline() {
  if (!existsSync(BASELINE)) return new Map();
  const parsed = JSON.parse(readFileSync(BASELINE, 'utf8'));
  const entries = parsed.entries ?? [];
  const map = new Map();
  for (const entry of entries) {
    const hash = entry.hash ?? lineHashOf(entry.line ?? '');
    map.set(fingerprintOf(entry.file, entry.rule, hash), entry.count ?? 1);
  }
  return map;
}

/** 把当前违规按指纹聚合成 `fingerprint -> count + 样本`。 */
function collectCurrent(diagnostics) {
  const byFile = new Map();
  const linesOf = (file) => {
    let lines = byFile.get(file);
    if (lines === undefined) {
      lines = readFileSync(join(ROOT, file), 'utf8').split('\n');
      byFile.set(file, lines);
    }
    return lines;
  };
  const current = new Map();
  for (const diagnostic of diagnostics) {
    const span = diagnostic.labels?.[0]?.span;
    if (span === undefined) continue;
    const lineText = linesOf(diagnostic.filename)[span.line - 1] ?? '';
    const rule = diagnostic.code ?? 'unknown';
    const hash = lineHashOf(lineText);
    const key = fingerprintOf(diagnostic.filename, rule, hash);
    const existing = current.get(key);
    if (existing === undefined) {
      current.set(key, {
        count: 1,
        file: diagnostic.filename,
        rule,
        hash,
        line: lineText.trim().slice(0, 200),
        lineNumber: span.line,
        message: diagnostic.message,
      });
    } else {
      existing.count += 1;
    }
  }
  return current;
}

const argv = process.argv.slice(2);
const update = argv.includes('--update');
const strict = argv.includes('--strict');

const result = spawnSync(process.execPath, [OXLINT, '-f', 'json', ...SCOPE], {
  cwd: ROOT,
  encoding: 'utf8',
  maxBuffer: 64 * 1024 * 1024,
});
if (result.error !== undefined) throw result.error;
if (result.signal !== null) {
  process.kill(process.pid, result.signal);
  process.exit(1);
}

let report;
try {
  report = JSON.parse(result.stdout);
} catch {
  process.stderr.write(result.stdout || result.stderr);
  process.stderr.write(`\nlint: oxlint 没有输出可解析的 JSON（退出码 ${result.status}）。\n`);
  process.exit(2);
}

const current = collectCurrent(report.diagnostics ?? []);
const baseline = readBaseline();

if (update) {
  const entries = [...current.entries()]
    .map(([, value]) => ({
      file: value.file,
      rule: value.rule,
      hash: value.hash,
      line: value.line,
      count: value.count,
    }))
    .sort((a, b) =>
      `${a.file}|${a.rule}|${a.line}`.localeCompare(`${b.file}|${b.rule}|${b.line}`));
  writeFileSync(
    BASELINE,
    `${JSON.stringify({
      note: '存量违规；只减不增。修复后跑 pnpm run lint:update-baseline 重写。',
      entries,
    }, null, 2)}\n`,
  );
  process.stdout.write(`lint: baseline 已更新，记录 ${entries.length} 条、共 ${[...current.values()].reduce((sum, item) => sum + item.count, 0)} 处。\n`);
  process.exit(0);
}

const newFindings = [];
let known = 0;
for (const [key, value] of current) {
  const allowed = baseline.get(key) ?? 0;
  if (value.count > allowed) {
    for (let index = 0; index < value.count - allowed; index += 1) {
      newFindings.push(value);
    }
  }
  known += Math.min(value.count, allowed);
}

const stale = [];
for (const [key, allowed] of baseline) {
  const currentCount = current.get(key)?.count ?? 0;
  if (currentCount < allowed) {
    const [file, rule] = key.split('|');
    stale.push({ file, rule, count: allowed - currentCount });
  }
}

newFindings.sort((a, b) =>
  a.file === b.file ? a.lineNumber - b.lineNumber : a.file.localeCompare(b.file));
for (const finding of newFindings.slice(0, 40)) {
  process.stdout.write(`  ${finding.file}:${finding.lineNumber}  ${finding.rule}\n    ${finding.message}\n`);
}
if (newFindings.length > 40) {
  process.stdout.write(`  …还有 ${newFindings.length - 40} 处\n`);
}

const parts = [`${current.size} 类 / ${[...current.values()].reduce((sum, item) => sum + item.count, 0)} 处`];
if (newFindings.length > 0) parts.push(`新增 ${newFindings.length} 处`);
if (known > 0) parts.push(`存量 ${known} 处`);
process.stdout.write(`lint: ${parts.join('，')}。\n`);

if (stale.length > 0) {
  const staleTotal = stale.reduce((sum, item) => sum + item.count, 0);
  process.stdout.write(
    `lint: baseline 里有 ${staleTotal} 处已不再命中（修好了或代码删了）。`
    + '跑 `pnpm run lint:update-baseline` 收紧清单。\n',
  );
}

if (newFindings.length > 0) {
  process.stdout.write('lint: 新增违规。修掉它们，不要往 baseline 里加。\n');
  process.exit(1);
}
if (strict && stale.length > 0) {
  process.stdout.write('lint: --strict 要求 baseline 与实际一致。\n');
  process.exit(1);
}
process.exit(0);
