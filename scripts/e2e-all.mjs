/**
 * 全量 e2e：把「需要干净宿主」的流故事和其余故事分成两个独立 DSH 进程跑。
 *
 * DSH 是单进程共享工作区；一个故事留下的 Lake/Run/代理状态会影响后面的故事。
 * 项目顺序只能缓解，不能隔离。这里用三次 `scripts/e2e.mjs`（各自新建 DSH home）
 * 拿到「全部故事通过」的确定性结果：
 *   1. stream
 *   2. stock-detail
 *   3. stock-etf（单独，避免前面故事留下的详情面板状态）
 *   4. download → main → ccxt
 */
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const phases = [
  { name: 'stream', projects: ['stream'] },
  { name: 'stock-detail', projects: ['stock-detail'] },
  { name: 'stock-etf', projects: ['stock-etf'] },
  { name: 'main', projects: ['download', 'main', 'ccxt'] },
];

for (const phase of phases) {
  console.log(`\n[e2e-all] phase ${phase.name}: ${phase.projects.join(', ')}`);
  const result = spawnSync(process.execPath, [join(ROOT, 'scripts', 'e2e.mjs')], {
    cwd: ROOT,
    stdio: 'inherit',
    env: { ...process.env, DSH_E2E_PROJECTS: phase.projects.join(',') },
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
console.log('\n[e2e-all] all phases passed');
