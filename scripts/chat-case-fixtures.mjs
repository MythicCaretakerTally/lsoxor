/**
 * Render the ten ui-next chat cases to static HTML through the real ChatView.
 * Used by e2e/packages/executor-session/30-chat-list-cases.spec.ts.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'artifacts', 'e2e', 'chat-cases');
const entry = join(root, '.tmp', 'chat-cases-entry.ts');
const bundle = join(root, '.tmp', 'chat-cases-renderer.cjs');
// .bin/esbuild 在 Windows 上是 .cmd；用 esbuild 的 JS API，三平台同一份调用。
const esbuild = createRequire(join(root, 'packages', 'dsh-invest', 'package.json'))('esbuild');

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
mkdirSync(join(root, '.tmp'), { recursive: true });
writeFileSync(entry, `
import { writeFileSync } from 'node:fs';
import { CHAT_CASES, renderCaseDocument } from '../packages/client/dsh-invest-executor-session-ui/tests/chat-cases.ts';
const out = process.env.CHAT_CASES_OUT;
for (const testCase of CHAT_CASES) writeFileSync(out + '/' + testCase.id + '.html', renderCaseDocument(testCase));
writeFileSync(out + '/manifest.json', JSON.stringify(CHAT_CASES.map(({ id, expectKind, expectText }) => ({ id, expectKind: expectKind ?? null, expectText }))));
`);

esbuild.buildSync({
  entryPoints: [entry],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  loader: { '.ts': 'ts' },
  outfile: bundle,
});
execFileSync(process.execPath, [bundle], { cwd: root, env: { ...process.env, CHAT_CASES_OUT: outDir }, stdio: 'pipe' });
console.log(outDir);
