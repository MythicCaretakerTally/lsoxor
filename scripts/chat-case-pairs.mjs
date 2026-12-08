/**
 * Produce the ten ui-next vs implementation side-by-side PNGs.
 * Requires the fixture pages from scripts/chat-case-fixtures.mjs.
 */
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const cases = ['main', 'risk', 'rejected', 'approval', 'reconcile', 'stop', 'external', 'agent', 'agentOffline', 'failed'];
const require = createRequire(join(root, 'packages', 'dsh-invest', 'package.json'));
const { chromium } = require('@playwright/test');
const out = join(root, 'artifacts', 'e2e', 'chat-case-pairs');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
execFileSync(process.execPath, [join(root, 'scripts', 'chat-case-fixtures.mjs')], { cwd: root, stdio: 'pipe' });

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const mock = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
await mock.goto(pathToFileURL(join(root, 'docs', 'invest', 'ui-next.html')).href, { waitUntil: 'load' });
const impl = await browser.newPage({ viewport: { width: 780, height: 900 } });
for (const id of cases) {
  await mock.selectOption('#scenario-select', id);
  await mock.waitForTimeout(120);
  await mock.screenshot({ path: join(out, `${id}-mock.png`), clip: { x: 340, y: 129, width: 760, height: 760 } });
  await impl.goto(pathToFileURL(join(root, 'artifacts', 'e2e', 'chat-cases', `${id}.html`)).href, { waitUntil: 'load' });
  await impl.waitForTimeout(80);
  await impl.screenshot({ path: join(out, `${id}-impl.png`), clip: { x: 12, y: 12, width: 760, height: 760 } });
  const pairHtml = `<!doctype html><html><head><meta charset="utf-8"><style>
    body{margin:0;background:#e9eef5;font:12px -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;color:#0f1720}
    .row{display:flex;gap:20px;padding:10px}.col{display:flex;flex-direction:column;gap:6px}
    .col b{font-weight:600}.col img{display:block;width:760px;height:760px}
  </style></head><body><div class="row">
    <div class="col"><b>${id} · 设计稿</b><img src="${pathToFileURL(join(out, `${id}-mock.png`)).href}"></div>
    <div class="col"><b>实现</b><img src="${pathToFileURL(join(out, `${id}-impl.png`)).href}"></div>
  </div></body></html>`;
  const pairPath = join(out, `${id}-pair.html`);
  writeFileSync(pairPath, pairHtml);
  const pairPage = await browser.newPage({ viewport: { width: 1566, height: 792 } });
  await pairPage.goto(pathToFileURL(pairPath).href, { waitUntil: 'load' });
  await pairPage.screenshot({ path: join(out, `${id}.png`) });
  await pairPage.close();
}
await browser.close();
console.log(out);
