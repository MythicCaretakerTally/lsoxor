/**
 * 发布说明的判据:模板小节、空小节、上一个 tag、渲染出的机械部分。
 *
 * 用 node 自带的 test runner(零依赖,和发布脚本一样只读文件):
 *   node --test scripts/release/
 */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import {
  REQUIRED_SECTIONS, notesProblems, parseGitHubRepository, previousTag, readNotes, renderReleaseNotes,
} from './notes.mjs';

const TEMPLATE = resolve(import.meta.dirname, '../../.github/release-notes/TEMPLATE.md');

/** 五个小节都写「无」的合格正文。 */
const COMPLETE = [
  '## 这次发布',
  '',
  '一句话。',
  '',
  '## 亮点',
  '',
  '- 某能力。',
  '',
  '## 破坏性变更',
  '',
  '无。',
  '',
  '## 升级',
  '',
  '直接升级,无需迁移。',
  '',
  '## 修复',
  '',
  '无。',
  '',
].join('\n');

test('模板有全部小节,注释里的提示不算已填写', async () => {
  const problems = notesProblems(await readFile(TEMPLATE, 'utf8'));
  assert.deepEqual(
    problems,
    REQUIRED_SECTIONS.map((heading) => `「## ${heading}」是空的;没有内容就写「无」`),
  );
});

test('缺小节与空小节都拦住', () => {
  const missing = COMPLETE.replace('## 亮点\n\n- 某能力。\n\n', '');
  assert.deepEqual(notesProblems(missing), ['缺少「## 亮点」小节']);

  const empty = COMPLETE.replace('## 升级\n\n直接升级,无需迁移。', '## 升级\n\n<!-- 以后补 -->');
  assert.deepEqual(notesProblems(empty), ['「## 升级」是空的;没有内容就写「无」']);
});

test('注释里的标题不算已填写', () => {
  const body = ['## 这次发布', '<!--', '## 亮点', '-->', '## 修复'].join('\n');
  const problems = notesProblems(body);
  assert.ok(problems.includes('缺少「## 亮点」小节'));
  assert.ok(problems.includes('缺少「## 升级」小节'));
});

test('上一个 tag 按语义版本挑,不按字符串', () => {
  assert.equal(previousTag(['v0.9.0', 'v0.10.0', 'v0.4.0'], 'v0.10.1'), 'v0.10.0');
  assert.equal(previousTag(['v0.6.0'], 'v0.6.0'), undefined);
  assert.equal(previousTag(['v0.2.0', 'v0.5.0-rc.1'], 'v0.6.0'), 'v0.5.0-rc.1');
});

test('能认 https 与 ssh 两种 remote', () => {
  assert.equal(parseGitHubRepository('https://github.com/owner/repo.git'), 'owner/repo');
  assert.equal(parseGitHubRepository('git@github.com:owner/repo.git'), 'owner/repo');
  assert.equal(parseGitHubRepository('https://github.com/owner/repo'), 'owner/repo');
});

test('渲染追加安装命令、包清单与 compare 链接', () => {
  const rendered = renderReleaseNotes({
    tag: 'v0.6.0',
    body: COMPLETE,
    packages: [
      { name: 'dsh-invest', version: '0.6.0' },
      { name: 'dsh-invest-workbench', version: '0.3.0' },
    ],
    repository: 'owner/repo',
    previous: 'v0.5.0',
  });
  assert.match(rendered, /pnpm add dsh-invest-workbench@0\.3\.0/u);
  assert.match(rendered, /本次发布的 2 个包/u);
  assert.match(rendered, /\| `dsh-invest` \| 0\.6\.0 \|/u);
  assert.match(rendered, /\[v0\.5\.0\.\.\.v0\.6\.0\]\(https:\/\/github\.com\/owner\/repo\/compare\/v0\.5\.0\.\.\.v0\.6\.0\)/u);
  assert.match(rendered, /blob\/v0\.6\.0\/packages\/dsh-invest\/CHANGELOG\.md/u);
  assert.ok(rendered.startsWith('## 这次发布'));
});

test('没有上一个 tag 时链接到提交记录', () => {
  const rendered = renderReleaseNotes({
    tag: 'v0.1.0',
    body: COMPLETE,
    packages: [{ name: 'dsh-invest-workbench', version: '0.1.0' }],
    repository: 'owner/repo',
    previous: undefined,
  });
  assert.match(rendered, /\[v0\.1\.0 的提交记录\]\(https:\/\/github\.com\/owner\/repo\/commits\/v0\.1\.0\)/u);
});

test('缺 workbench 时拒绝生成安装命令', () => {
  assert.throws(
    () => renderReleaseNotes({
      tag: 'v0.6.0',
      body: COMPLETE,
      packages: [{ name: 'dsh-invest', version: '0.6.0' }],
      repository: 'owner/repo',
      previous: 'v0.5.0',
    }),
    /没有 dsh-invest-workbench/u,
  );
});

test('缺文件时指向模板,空小节在读取时就被拦下', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-notes-'));
  try {
    await assert.rejects(readNotes(root, 'v0.6.0'), /TEMPLATE\.md 复制/u);

    const dir = join(root, '.github/release-notes');
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'v0.6.0.md'), COMPLETE.replace('## 修复\n\n无。', '## 修复\n'));
    await assert.rejects(readNotes(root, 'v0.6.0'), /「## 修复」是空的/u);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('tag 与核心版本不一致时拒绝生成', () => {
  assert.throws(
    () => renderReleaseNotes({
      tag: 'v0.6.0',
      body: COMPLETE,
      packages: [
        { name: 'dsh-invest', version: '0.5.0' },
        { name: 'dsh-invest-workbench', version: '0.3.0' },
      ],
      repository: 'owner/repo',
      previous: 'v0.4.0',
    }),
    /tag v0\.6\.0 与 dsh-invest@0\.5\.0 不一致/u,
  );
});
