# dsh-invest-me

**「我的」收口页**：投资工作台里的一个一级页面（左侧/底部导航组的一项），
把**边缘性、支持性、低频**功能收在一处，不再为每个功能各开一个 nav tab。

页面只有两件事：

1. **条目列表**：条目由插件注入（`dsh-invest-me.items` 席位），「我的」不认识
   具体条目。每行是标题、图标、一句话状态与去处，**整行可点**。列表分两组：
   插件注入的功能条目在上，「我的」自带的系统条目在下，两组之间留空。
2. **二级页**：去处为「二级页」时，经核心页面栈（`ctx.invest.pages`）压栈，
   返回回到列表；去处为「宿主已有页面」时，切到那个一级页面。

图表、自选、画布这类**常驻工作面不进「我的」**。

## 给插件作者：注入一个条目

```ts
import { createElement } from 'react';
import { BarChart3 } from 'lucide-react';
import { ME_ITEMS_SLOT, meEntry } from 'dsh-invest-me/entries';

// 在 apply 里，等席位声明之后再注册（与首页的 tabs 同一条时序）。
ctx.effect(() => ctx.slots.inject(ME_ITEMS_SLOT, () => ctx.slots.register({
  name: ME_ITEMS_SLOT,
  id: 'my-plugin:reports',
  order: 10,
  priority: 0,          // 越小越优先；同 id 低优先级遮蔽高优先级
  label: () => '报告',
}, meEntry({
  title: () => '报告',
  icon: (size) => createElement(BarChart3, { size }),
  status: {
    read: () => ({ text: '3 份待读', tone: 'accent' }),
    subscribe: (fn) => store.subscribe(fn), // 可选：状态变了让「我的」重画
  },
  target: { kind: 'page', pageKind: 'my-plugin:reports' },
}))));
```

二级页由条目所属插件用核心的页面栈注册：

```ts
ctx.invest.pages.register({
  kind: 'my-plugin:reports',
  title: () => '报告',
  component: ReportsPage,   // 收到 { params, back, t, locale, ... }
});
```

`target.kind === 'nav'` 时不压栈，直接 `ctx.invest.nav.show(navId)`；`target.kind === 'plugin'` 时调 `pluginNavigation.openBundle(packageName)`，打开 DSH 插件详情页。

条目不写 `section` 时落在顶部功能组（`section: 'plugin'`）。`section: 'builtin'`
只给「我的」自带的系统条目用：它们固定排在下方，不会因为其它插件卸载而消失。

首批条目只在对应页面 kind 注册成功后才注册,列表里不会出现指向未注册页面的行。

## 不注册 invest_action

「我的」是导航面,不替条目执行操作,也不注册任何 `invest_action`。

## 运行

```bash
pnpm --filter dsh-invest-me run check:all   # build + typecheck + verify + verify:plugin + test
pnpm dev:register                           # 注册包目录（不是仓库根）
pnpm dev:web
```

## 包内布局

```
src/entries.ts              条目契约 + 账本读取（下游可 value-import）
src/client/service.ts       纯类型入口（export type only）
src/client/index.tsx        apply：声明席位、注入首批条目、注册 nav 页与动作
src/client/components/      「我的」列表页、二级页页头与字段
src/client/seed/            首批三个条目（设置 / 更新与关于 / 诊断与日志）及其去处
src/client/styles.ts        作用域化样式（容器查询 + 粗指针 16px）
```
