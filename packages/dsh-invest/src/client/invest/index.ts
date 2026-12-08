// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 核心的 client 半:**插件宿主**。
 *
 * 它对外只暴露一个服务面(`ctx.invest`),子插件通过它注册窗口类型、widget 与数据视图,
 * 并读写每个作用域的窗口状态。窗口的渲染本身由窗口管理器负责(见
 * [`docs/architecture/04-window-manager.md`](../../../../docs/architecture/04-window-manager.md))。
 *
 * ⚠️ 子插件**只许 `import type`** 这个模块,不许取值导入 —— 否则核心的代码会被打进
 * 子插件的产物,于是两个副本各自持有状态(两份注册表、两次 UI 注册)。
 * 构建期有纯度门拦它(见 02 §6)。
 * @module dsh-invest/client/invest
 */

export * from './scope.ts';
export * from './types.ts';
export * from './geometry.ts';
export * from './service.ts';
export * from './watchlist.ts';
export * from './window-layer.tsx';
