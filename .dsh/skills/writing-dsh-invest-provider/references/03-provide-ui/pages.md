# 一级页面与页面栈

两种「多出一页」的方式，不要混：

- **一级页面**（`invest.nav.register`）：进左侧导航组，换掉整个工作区内容。适合一个
  独立功能（行情、资产、自选、你的「研究」页）。
- **页面栈**（`invest.pages`）：在投资面板里压一整页，带返回键、Esc 可退。适合「从
  某张卡片/某一行点进去」的详情页。

## 1 · 一级页面（`nav`）

```ts
import { createElement } from 'react';
import type { InvestNavEntry, InvestNavRegistry } from 'dsh-invest/client/service';

ctx.inject(['invest'], (injected) => {
  const invest = injected.get('invest') as { features: readonly string[]; nav: InvestNavRegistry };
  if (!invest.features.includes('nav')) return;              // 旧宿主：少一个页面
  const entry: InvestNavEntry = {
    id: 'acme',                                              // id 就是路径，稳定小写
    order: 40,                                               // 升序；home=0 / market=10 / watchlist=20 / asset=25 / strategy=30
    title: () => t('acme.title'),                            // thunk 才跟随语言
    description: () => t('acme.desc'),
    icon: (size, selected) => createElement(MyIcon, { size, selected }),
    component: (props) => createElement(MyPage, props),
  };
  return ctx.effect(() => invest.nav.register(entry), 'acme:nav');
});
```

- 排序 `order` 升序、缺省 0、平手按注册顺序。
- `id` **没有命名空间校验**（核心自己就用裸 id），但它是路径，换 id 等于换入口。
- `nav.show(id)` 在没接线或没这一项时返回 `false`。
- 页面组件收到 `InvestNavPageProps`（`locale` / `sessionId` / `workspace` / `renderSlot`），
  与首页 tab 一样**不带数据端口**：取数见 `<skill_dir>/references/03-provide-ui/data-in-ui.md`。
- 注册时如果工作台的壳已经挂好，会立刻 `setPage`，所以注册完就能切过去。

## 2 · 页面栈（`pages`）

契约是 `InvestPagesApi`；它是 seam 的**可选**成员，能力位 `pages` 在 `features` 里。

| 方法 | 用途 |
|---|---|
| `register({ kind, title?, component, actions?, sharedId? })` | 注册一种页面，返回 disposer；**同 kind 再注册抛错** |
| `open({ kind, params, title?, sharedId? })` | 压栈，返回 entry id；**未知 kind 抛错** |
| `back()` / `closeAll()` / `top()` / `stack()` / `subscribe()` | 退栈与观察 |
| `registration(kind)` | 渲染期取注册；被撤后 `undefined` |
| `retainSeat(seat)` / `setSeat(seat)` / `seat()` | 席位声明：哪个壳在画这个栈 |

```tsx
import { PageHeader } from 'dsh-invest/client';        // 运行期外部模块，构建里标 external

export function apply(ctx: ClientCtx): void {
  ctx.inject(['invest'], (injected) => {
    const pages = (injected.get('invest') as { pages?: InvestPagesApi }).pages;
    if (pages?.register === undefined) return;          // 老宿主：降级到窗口/浮层
    ctx.effect(() => {
      try {
        return pages.register({
          kind: 'acme:record',                         // 建议 <plugin>:<local>
          title: (params: { id: string }) => params.id,
          component: ({ params, back, t, locale }) => (
            <section className="dsh-invest-acme-page">
              <PageHeader title={params.id} back={back} t={t} />
              <RecordBody id={params.id} locale={locale} />
            </section>
          ),
        });
      } catch (error) {
        console.warn(`[acme] 页面注册被拒：${String(error)}`);
        return undefined;
      }
    }, 'acme:page');
    // 打开：pages.open({ kind: 'acme:record', params: { id } })
  });
}
```

`PageRenderProps`：`params` / `back` / `t` / `locale?` / `sessionId?` / `workspace?` / `sharedId?`。
**页面自己画 header**（核心导出 `PageHeader`）。

### 2.1 三条硬规则

1. **栈只画在右栏 tab 席位。** `PageSeat` 有 `'tab' | 'main'`，但核心只在 tab 席位挂
   `PageStackView`。从左栏全局面板压栈 = 压进一个没在渲染的栈，表现是「点了没反应」。
   全局面板里改用窗口级浮层。
2. **老宿主没有 `pages` 时降级，不抛。** 形状再证
   （`typeof pages?.register === 'function'`），没有就退回窗口/浮层。
3. **注册在 `ctx.effect` 里并 catch。** 同 kind 冲突与未知 kind 都是抛错；一个页面注册
   不上，不该让同一个 `apply` 的其它面挂掉。

### 2.2 与 `openInstrument` 的分工

`invest.openInstrument(id, template?, name?)` 内部就是 `pages.open({ kind: 'instrument', ... })`。
所以：

- 只是想打开某只标的 → 用 `openInstrument`，别自己注册 `instrument` 页。
- 要打开**自己的**整页 → 自己注册 kind，再用 `pages.open`。
- 卡片上的「整页」目标用 `target.kind: 'stack'`，`pageKind` 就是这里注册的 kind
  （`<skill_dir>/references/03-provide-ui/home.md` §3.4）。

`sharedId` 是入口卡片标题 ↔ 页面标题的 Motion `layoutId`；不做共享元素就留空。

## 3 · 坑

1. **页面栈不是导航**：换一级页面用 `nav`，`pages` 只在工作区内部压栈。
2. **`open` 不会静默失败**：未知 kind 直接抛，所以先 `registration(kind)` 或保证先注册。
3. **`pages` 与 `openInstrument` 的可用性要分开探测**：`openInstrument` 返回 `false` 时
   页面栈其实可能还在（它内部的门是构造参数，不是 `invest.pages`）。
4. **Esc / 焦点归还 / 滚动都在栈里**，页面里不要再写一份。

## 4 · 验证

```ts
// nav：注册后导航组里出现这一项，点击后页面正文出现
invest.nav.register({ id: 'acme', order: 40, title: () => 'Acme', component: … });

// 页面栈：register → open → 断言顶栏标题与正文；back() → 断言回退
```

真实页面：点开入口 → 断言整页文本 → 按 Esc/返回 → 断言回到原处
（步骤见 `<skill_dir>/references/08-testing.md` §4）。
