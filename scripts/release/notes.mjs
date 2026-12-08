/**
 * GitHub Release 的发布说明。
 *
 * 人只写判断性内容(这次发布 / 亮点 / 破坏性变更 / 升级 / 修复),安装命令、包清单与
 * 完整变更链接由这里从 workspace 清单与 git tag 生成。手抄版本号与 tag 是发布说明
 * 最常见的漂移来源,所以那部分不交给手。
 *
 * 用法:
 *   node scripts/release/notes.mjs check  --tag v0.6.0
 *   node scripts/release/notes.mjs render --tag v0.6.0 [--channel latest] [--out .tmp/release-notes.md]
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { compareVersions } from './channels.mjs';
import { planRelease } from './plan.mjs';
import { capture, isEntry } from './process.mjs';
import { readWorkspace } from './workspace.mjs';

/** 手写部分所在目录(仓库相对路径)。 */
export const NOTES_DIRECTORY = '.github/release-notes';

/** 模板文件名;它不是某个版本的说明,渲染与校验都只认 `<tag>.md`。 */
export const TEMPLATE_NAME = 'TEMPLATE.md';

/** workflow 校验的小节。顺序就是模板里的顺序。 */
export const REQUIRED_SECTIONS = ['这次发布', '亮点', '破坏性变更', '升级', '修复'];

/** 一个发布 tag。说明文件以它命名。 */
const TAG_SHAPE = /^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u;

/**
 * 某个 tag 的发布说明文件路径。
 * @param root - 仓库根(绝对路径)。
 * @param tag - `vX.Y.Z`。
 * @returns 绝对路径。
 */
export function notesFile(root, tag) {
  if (!TAG_SHAPE.test(tag)) throw new Error(`发布说明的 tag 必须是 vX.Y.Z,收到 ${JSON.stringify(tag)}`);
  return join(root, NOTES_DIRECTORY, `${tag}.md`);
}

/** 正则转义,让标题按字面匹配。 */
function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

/**
 * 一个小节的正文。
 * @param markdown - 全文。
 * @param heading - 二级标题文字(不含 `##`)。
 * @returns 正文;没有这个小节时为 undefined。
 */
function sectionBody(markdown, heading) {
  const lines = markdown.replace(/\r\n?/gu, '\n').split('\n');
  const start = lines.findIndex((line) => new RegExp(`^##\\s+${escapeRegExp(heading)}\\s*$`, 'u').test(line));
  if (start === -1) return undefined;
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    if (/^#{1,2}\s+/u.test(lines[index])) {
      end = index;
      break;
    }
  }
  return lines.slice(start + 1, end).join('\n');
}

/**
 * 手写部分的全部问题。
 *
 * 空小节不是格式问题:它会让读者以为「这一版没有破坏性变更」和「忘了写」是同一件事,
 * 所以没有内容时必须显式写「无」。
 * @param markdown - 发布说明全文。
 * @returns 可读问题;合格时为空数组。
 */
export function notesProblems(markdown) {
  const problems = [];
  // 注释里的示例标题不参与校验,否则抄模板时会被当成已填写。
  const visible = markdown.replace(/<!--[\s\S]*?-->/gu, '');
  for (const heading of REQUIRED_SECTIONS) {
    const body = sectionBody(visible, heading);
    if (body === undefined) {
      problems.push(`缺少「## ${heading}」小节`);
      continue;
    }
    if (body.trim() === '') problems.push(`「## ${heading}」是空的;没有内容就写「无」`);
  }
  return problems;
}

/**
 * 上一个发布 tag。
 * @param tags - 仓库里全部 tag。
 * @param tag - 本次发布的 tag。
 * @returns 版本号小于本次 tag 的最大者;没有时 undefined。
 */
export function previousTag(tags, tag) {
  let previous;
  for (const candidate of tags) {
    if (candidate === tag || !TAG_SHAPE.test(candidate)) continue;
    if (compareVersions(candidate, tag) >= 0) continue;
    if (previous === undefined || compareVersions(candidate, previous) > 0) previous = candidate;
  }
  return previous;
}

/**
 * 从 git remote 认 GitHub 仓库。
 * @param url - remote URL(github.com 的 https / ssh 形态)。
 * @returns `owner/repo`;认不出时 undefined。
 */
export function parseGitHubRepository(url) {
  const match = /github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/u.exec(url.trim());
  return match === null ? undefined : `${match[1]}/${match[2]}`;
}

/**
 * 渲染最终正文。
 * @param options - tag、手写正文、本次发布的包、仓库与上一个 tag。
 * @returns Markdown 正文。
 */
export function renderReleaseNotes({ tag, body, packages, repository, previous }) {
  const human = body.trim();
  if (human === '') throw new Error('发布说明正文是空的');
  const core = packages.find((one) => one.name === 'dsh-invest');
  if (core !== undefined && `v${core.version}` !== tag) {
    throw new Error(`tag ${tag} 与 dsh-invest@${core.version} 不一致 —— 说明写到了别的提交上`);
  }
  const workbench = packages.find((one) => one.name === 'dsh-invest-workbench');
  if (workbench === undefined) throw new Error('本次发布的包里没有 dsh-invest-workbench —— 生成不了安装命令');
  const listed = [...packages].sort((left, right) => left.name.localeCompare(right.name));
  const lines = [
    human,
    '',
    '## 安装',
    '',
    '```bash',
    `pnpm add dsh-invest-workbench@${workbench.version}`,
    '```',
    '',
    '<details>',
    `<summary>本次发布的 ${listed.length} 个包</summary>`,
    '',
    '| 包 | 版本 |',
    '| --- | --- |',
  ];
  for (const one of listed) lines.push(`| \`${one.name}\` | ${one.version} |`);
  lines.push('', '</details>', '');
  const base = `https://github.com/${repository}`;
  const changes = previous === undefined
    ? `[${tag} 的提交记录](${base}/commits/${tag})`
    : `[${previous}...${tag}](${base}/compare/${previous}...${tag})`;
  lines.push(
    `**完整变更**：${changes} · [CHANGELOG](${base}/blob/${tag}/packages/dsh-invest/CHANGELOG.md)`,
  );
  return `${lines.join('\n').trimEnd()}\n`;
}

/**
 * GitHub 仓库名,优先用 CI 给的环境变量。
 * @param root - 仓库根。
 * @returns `owner/repo`。
 */
function repositorySlug(root) {
  if (process.env.GITHUB_REPOSITORY !== undefined && process.env.GITHUB_REPOSITORY !== '') {
    return process.env.GITHUB_REPOSITORY;
  }
  let remote;
  try {
    remote = capture('git', ['remote', 'get-url', 'origin'], { cwd: root });
  } catch {
    throw new Error('认不出 GitHub 仓库:没有 GITHUB_REPOSITORY,也没有 origin remote');
  }
  const slug = parseGitHubRepository(remote);
  if (slug === undefined) throw new Error(`origin 不是 github.com 仓库:${remote}`);
  return slug;
}

/** 仓库里全部 tag;读不到时返回空表(说明照常生成,只是没有 compare 链接)。 */
function gitTags(root) {
  try {
    return capture('git', ['tag', '--list', 'v*'], { cwd: root }).split('\n').filter((one) => one !== '');
  } catch {
    return [];
  }
}

/**
 * 读文件并校验;不合格直接抛。
 * @param root - 仓库根。
 * @param tag - 发布 tag。
 * @returns 手写正文。
 */
export async function readNotes(root, tag) {
  const path = notesFile(root, tag);
  let text;
  try {
    text = await readFile(path, 'utf8');
  } catch {
    throw new Error(`没有 ${relative(root, path)}。先把 ${NOTES_DIRECTORY}/${TEMPLATE_NAME} 复制成它再写`);
  }
  const problems = notesProblems(text);
  if (problems.length > 0) {
    throw new Error(`发布说明不合格(${relative(root, path)}):\n${problems.map((one) => `  ✗ ${one}`).join('\n')}`);
  }
  return text;
}

/** 命令行。 */
async function main() {
  const { positionals, values } = parseArgs({
    args: process.argv.slice(2).filter((one) => one !== '--'),
    allowPositionals: true,
    options: {
      tag: { type: 'string' },
      channel: { type: 'string' },
      out: { type: 'string' },
    },
  });
  const command = positionals[0];
  if (command !== 'check' && command !== 'render') {
    throw new Error('用法:notes.mjs check|render --tag vX.Y.Z [--channel latest] [--out <文件>]');
  }
  if (values.tag === undefined) throw new Error(`${command} 需要 --tag vX.Y.Z`);
  const root = resolve(import.meta.dirname, '..', '..');
  const tag = values.tag;
  const body = await readNotes(root, tag);
  const path = notesFile(root, tag);

  if (command === 'check') {
    console.log(`发布说明:${relative(root, path)} 通过(${REQUIRED_SECTIONS.length} 个小节)`);
    return;
  }

  if (values.channel !== undefined && values.channel !== 'latest' && values.channel !== 'next') {
    throw new Error(`不认识的发布通道 ${JSON.stringify(values.channel)};可用:latest | next`);
  }
  const channel = values.channel ?? 'latest';
  const members = await readWorkspace(root);
  const plan = planRelease(members, { channel });
  if (plan.failures.length > 0) {
    throw new Error(`发布计划不成立,生成不了包清单:\n${plan.failures.map((one) => `  ✗ ${one}`).join('\n')}`);
  }
  const rendered = renderReleaseNotes({
    tag,
    body,
    packages: plan.ordered,
    repository: repositorySlug(root),
    previous: previousTag(gitTags(root), tag),
  });
  if (values.out === undefined) {
    process.stdout.write(rendered);
    return;
  }
  const out = resolve(root, values.out);
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, rendered);
  console.log(`发布说明已渲染:${relative(root, out)}`);
}

if (isEntry(import.meta.url)) {
  await main().catch((error) => {
    console.error(`\nnotes: ${error.message}`);
    process.exitCode = 1;
  });
}
