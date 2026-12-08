#!/usr/bin/env node
/*
 * 文档配图的三方对齐：content/*.mdx ↔ e2e/docs/NN-*.spec.ts ↔ content/_screenshots/*.png。
 *
 * 编号与页面的对应关系只在这些文件的引用里：每个 spec 产出一张基图，基图必须被
 * 恰好一篇页面引用；变体（--medium / --narrow）只能挂在有基图的页面上；所有图都要
 * 被引用，正文里引用的图必须存在。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../..');
const CONTENT = path.join(ROOT, 'apps/docs/content');
const SHOTS = path.join(CONTENT, '_screenshots');
const SPECS = path.join(ROOT, 'e2e/docs');

const problems = [];
const fail = (message) => problems.push(message);

/** 法务与合规页没有可截的界面，不适用「每页一张图」。 */
const NO_SCREENSHOT = new Set(['compliance.mdx', 'privacy.mdx']);

const pages = fs.readdirSync(CONTENT).filter((name) => name.endsWith('.mdx')).sort();
const specs = fs.readdirSync(SPECS).filter((name) => /^\d+-[a-z0-9-]+\.spec\.ts$/u.test(name)).sort();
const pngs = fs.existsSync(SHOTS)
  ? fs.readdirSync(SHOTS).filter((name) => name.endsWith('.png')).sort()
  : [];
const pngSet = new Set(pngs);

const specBases = new Map();
for (const spec of specs) {
  const base = spec.replace(/\.spec\.ts$/u, '');
  if (specBases.has(base)) fail(`spec 基名重复：${spec}`);
  specBases.set(base, spec);
  if (!fs.readFileSync(path.join(SPECS, spec), 'utf8').includes(base)) {
    fail(`${spec} 里没有出现基名 ${base}（改名后忘了改截图名？）`);
  }
}

for (const png of pngs) {
  const match = /^(\d{2}-[a-z0-9-]+)(?:--(wide|medium|narrow))?\.png$/u.exec(png);
  if (match === null) {
    fail(`截图文件名不符合 NN-slug[--width].png：${png}`);
    continue;
  }
  if (match[2] !== undefined && !pngSet.has(`${match[1]}.png`)) {
    fail(`变体没有对应的基图：${png}`);
  }
}

const referencedBy = new Map();
for (const page of pages) {
  const text = fs.readFileSync(path.join(CONTENT, page), 'utf8');
  const refs = [...text.matchAll(/\.\/_screenshots\/([^)"'\s]+)/gu)].map((match) => match[1]);
  if (refs.length === 0 && !NO_SCREENSHOT.has(page)) fail(`${page} 没有引用任何配图`);
  for (const ref of refs) {
    if (!pngSet.has(ref)) fail(`${page} 引用了不存在的图：${ref}`);
    const owners = referencedBy.get(ref) ?? [];
    owners.push(page);
    referencedBy.set(ref, owners);
  }
}

for (const base of specBases.keys()) {
  if (!pngSet.has(`${base}.png`)) fail(`${base} 没有截图 ${base}.png`);
}

for (const png of pngs) {
  const owners = referencedBy.get(png) ?? [];
  if (owners.length === 0) fail(`孤儿图（没有被任何页面引用）：${png}`);
  if (owners.length > 1) fail(`同一张图被多页引用（${owners.join('、')}）：${png}`);
}

if (problems.length > 0) {
  console.error(`check-screenshots: ${problems.length} 处不一致`);
  for (const problem of problems) console.error(`  · ${problem}`);
  process.exit(1);
}

console.log(`check-screenshots: ${pages.length} 页、${specs.length} 条 spec、${pngs.length} 张图对齐`);
