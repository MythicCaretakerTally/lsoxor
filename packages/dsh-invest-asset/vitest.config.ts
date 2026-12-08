// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

/**
 * 两个项目:host 侧是纯 node,浏览器侧要 jsdom 与 React。
 *
 * 用例一律 import `src/**`;产物层由 `scripts/verify*.mjs` 负责。
 *
 * 宿主的 UI 原语在 jsdom 里必须换成替身(理由见
 * `tests/client/helpers/primitives-stub.tsx`)。`find` 用锚定正则:字符串是前缀
 * 匹配,会把 `@deepseek-ai/dsh-client-ui-primitives/…` 的子路径一起吞掉。
 */
const primitiveStubAlias = [{
  find: /^@deepseek-ai\/dsh-client-ui-primitives$/,
  replacement: fileURLToPath(new URL('./tests/client/helpers/primitives-stub.tsx', import.meta.url)),
}, {
  // 测试读核心源码；核心产物带 sourcemap，Vite 在 jsdom 下加载其内部模块会失败。
  find: /^dsh-invest\/client$/,
  replacement: fileURLToPath(new URL('../dsh-invest/src/client/index.ts', import.meta.url)),
}];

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
        // 只有浏览器半会 value-import 宿主原语。
        resolve: { alias: primitiveStubAlias },
      },
    ],
  },
});
