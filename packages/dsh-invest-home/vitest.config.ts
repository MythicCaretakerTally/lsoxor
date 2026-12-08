// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

/**
 * 宿主 UI 原语在 jsdom 里换成替身:真身没有声明运行期 dependencies,入口却静态
 * import 了 clsx / shiki 等由宿主打包保证的包,isolated linker 下一个都解析不到。
 * 替身只覆盖本包真的 value-import 的 `Modal` / `Button`。
 */
const coreClientAlias = [{
  find: /^dsh-invest\/client$/,
  replacement: fileURLToPath(new URL('../dsh-invest/src/client/index.ts', import.meta.url)),
}];

const primitiveStubAlias = [{
  find: /^@deepseek-ai\/dsh-client-ui-primitives$/,
  replacement: fileURLToPath(new URL('./tests/client/helpers/primitives-stub.tsx', import.meta.url)),
}];

/**
 * 两个项目:host 侧是纯 node,浏览器侧要 jsdom 与 React。
 *
 * 用例一律 import `src/**`;产物层由 `scripts/verify*.mjs` 负责。
 */
export default defineConfig({
  test: {
    reporters: ['dot'],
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
        // 只有浏览器半会 value-import 宿主原语;host 项目的模块图里没有它。
        resolve: { alias: [...coreClientAlias, ...primitiveStubAlias] },
      },
    ],
  },
});
