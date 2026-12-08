// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

/**
 * 两个项目:host 侧是纯 node,浏览器侧要 jsdom 与 React。
 *
 * 用例一律 import `src/**`;产物层由 `scripts/verify*.mjs` 负责。
 */
export default defineConfig({
  test: {
    reporters: ['dot'],
    /*
     * UI 用例里有大量「改宽度 → 等一帧 → 断言」的流程，依赖下一帧的批处理。
     * 本机把 worker 开满时（12+ 个 jsdom 同时跑），这些帧被推迟到断言之后，
     * 整片用例会假红；CI 只有 3–4 个 vCPU，本来就跑不到那个并发。
     * 这里钉住上限，让本地与 CI 的调度压力对齐。
     */
    maxWorkers: 4,
    projects: [
      {
        test: {
          name: 'host',
          include: ['tests/host/**/*.spec.ts', 'tests/package.spec.ts'],
          environment: 'node',
        },
      },
      {
        test: {
          name: 'client',
          include: ['tests/client/**/*.spec.{ts,tsx}'],
          environment: 'jsdom',
          setupFiles: ['tests/client/setup.ts'],
        },
        resolve: {
          alias: [
            {
              find: /^dsh-invest\/client$/,
              replacement: fileURLToPath(new URL('./tests/client/helpers/core-client.ts', import.meta.url)),
            },
            /*
             * 宿主原语在 jsdom 里换成替身:发布出来的包没声明 dependencies,入口却
             * import 了 clsx/shiki/mdast(由宿主的打包保证),isolated linker 下一条
             * 都解析不到。替身只顶替模块名,形状照我们真正 value-import 的成员写。
             */
            {
              find: /^@deepseek-ai\/dsh-client-ui-primitives$/,
              replacement: fileURLToPath(new URL('./tests/client/helpers/primitives-stub.tsx', import.meta.url)),
            },
          ],
        },
      },
    ],
  },
});
