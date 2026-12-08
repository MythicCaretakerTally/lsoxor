#!/usr/bin/env node
/**
 * e2e 失败后的现场取证：把临时 DSH_HOME 里的文件清单与目录/湖相关日志打出来。
 *
 * 用 Node 而不是 shell 的 grep/find：macOS、Linux、Windows 的 runner 只有 Node
 * 是同一份行为，路径分隔符与 `[ -d ]` 的 Windows 写法都不该让取证这一步自己失败。
 *
 * 用法：`node scripts/e2e-diagnose.mjs [artifacts/e2e/e2e.log]`。
 */
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

const logPath = process.argv[2] ?? 'artifacts/e2e/e2e.log';
let log = '';
try {
  log = await readFile(logPath, 'utf8');
} catch (error) {
  console.error(`读不到运行器日志 ${logPath}: ${error instanceof Error ? error.message : String(error)}`);
}

const home = /dshHome=(.+?) workspace=/u.exec(log)?.[1] ?? '';
console.log(`临时 DSH_HOME: ${home === '' ? '（没打印，可能没走到启动）' : home}`);

/** 收集目录下到指定深度为止的文件（相对路径深度 0 是目录本身）。 */
async function listFiles(dir, depth, out) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (depth > 0) await listFiles(full, depth - 1, out);
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
}

if (home !== '') {
  const files = [];
  await listFiles(home, 3, files);
  console.log(`--- 现场文件（前 40 / 共 ${files.length}）---`);
  for (const file of files.slice(0, 40)) console.log(file);
  console.log('--- 目录 / 湖 / 数据源相关日志 ---');
  const pattern = /catalog|symbols|instrument|tencent|lake|\/data\//iu;
  const matched = [];
  for (const file of files) {
    if (!/\.(?:log|jsonl)$/iu.test(file)) continue;
    let text = '';
    try {
      text = await readFile(file, 'utf8');
    } catch {
      continue;
    }
    for (const line of text.split(/\r?\n/u)) {
      if (pattern.test(line)) matched.push(line);
    }
  }
  for (const line of matched.slice(-60)) console.log(line);
}

console.log('--- 运行器日志尾部 ---');
for (const line of log.split(/\r?\n/u).slice(-40)) console.log(line);
