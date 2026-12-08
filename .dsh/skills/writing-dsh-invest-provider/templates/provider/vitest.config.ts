import { defineConfig } from 'vitest/config';

/**
 * 这个包只有 node 侧：venue 是纯函数（请求 URL + 解析），注册面是装配期代码。
 * 没有浏览器半，所以不需要 jsdom。
 *
 * `identity` 与 `testing` 是两个允许**值导入**的入口，从已安装的 `dsh-invest`
 * 解析；测试里做的是真实模块加载，不需要 alias。
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.spec.ts'],
    reporters: ['dot'],
  },
});
