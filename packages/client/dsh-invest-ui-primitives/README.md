# dsh-invest-ui-primitives

dsh-invest 插件族共用的**高阶 UI 组件**。只放跨插件、标准化后不该各写一份的交互件；不碰数据、不发请求、不读宿主服务。

| 组件 | 底层 | 用途 |
|---|---|---|
| `TabList` | 自研 WAI-ARIA tablist | 只画页签、面板在页面别处渲染；roving tabindex、方向键/Home/End；首页/行情在用 |
| `SwipePager` | 自研手势层 | 整页滑动：轴锁、边缘阻尼、触控板横滑、按当前页高度裁切、跨多页直接落位；首页/行情在用 |
| `TimeField` | 原生 `<input type="time">` | 时刻输入；移动端直接给系统滚轮 |
| `OrderBook` | 自研盘口阶梯 | 表头 + 档位 + 买一/卖一/价差 + 累计深度条；股票/加密由调用方给格式与列 |
| `TradeTape` | 自研逐笔表 | 表头 + 最新在上的逐笔行；行复用 |
| `CodeEditor` | CodeMirror 6 | 受控 Markdown 编辑器：行号、查找、撤销、`Mod-s`；查找面板文案由调用方传入 |
| `useMasonrySpan` | 自研 hook | 8px 自动行 + `ResizeObserver` 实测行跨度；列数与跨列规则仍由页面样式表决定 |

## 为什么这两件是自研

`TabList` 要给**所有**页签写外部 `aria-controls`（面板在页面别处渲染，不只是选中项）。`SwipePager` 要按当前页高度裁切、支持触控板横滑与跨多页直接落位。两者的契约都不在现成的 headless 组件里，所以手势与 roving tabindex 自己维护。

## 用法

```tsx
import { TabList, TimeField } from 'dsh-invest-ui-primitives';

<TabList
  label="Sections"
  value={tab}
  onValueChange={setTab}
  items={[{ value: 'a', label: 'A' }, { value: 'b', label: 'B', disabled: true }]}
  idOf={(value) => `tab-${value}`}
  panelIdOf={(value) => `panel-${value}`}
/>

<TimeField label="At" value={at} onValueChange={setAt} />
```

可读标签全部由调用方传入（`label`、`previousLabel`、`nextLabel`、`pageLabel`），本包不内置文案。

`CodeEditor` 同样是纯受控件：`value` / `onChange` / `label` / `phrases` 都由调用方给；`onSave` 只接 `Mod-s`，真正落盘仍由调用方决定。Markdown 高亮用轻量词法（标题、强调、链接、列表、围栏），不引完整的 Markdown 解析器。

`useMasonrySpan` 只负责「把卡槽实测高度折算成 8px 网格行数」：消费页自己写
`display: grid; grid-auto-rows: 8px; align-items: start`，把 hook 的返回值写进
`grid-row-end`，再用容器查询决定列数和 `data-span` 的跨列规则。首页发现页与执行
会话的卡片仪表盘都用这套框架。

## 响应式与移动端

- **宽度交给调用方**：本包不按视口宽度分支，列数与宽窄档由消费页的样式表决定。
- **触屏**：`@media (pointer: coarse)` 下页签与时刻控件的高度/触控目标到 40px，输入字号到 16px（避免 iOS 聚焦缩放）。它问的是输入能力，不是宽度。

## 样式

组件首次渲染时通过 `useInsertionEffect` 注入 `UI_PRIMITIVES_CSS`。style id 带内容版本号（`UI_PRIMITIVES_STYLE_ID`）：各消费包独立打包时，旧版先注入的标签不会挡住新组件。也可以手动：

```ts
import { ensureUiPrimitivesStyles } from 'dsh-invest-ui-primitives';
const dispose = ensureUiPrimitivesStyles();
```

类名统一 `.dsh-invest-ui-*`；主题只读宿主令牌并带 fallback。`OrderBook` 的行以档位（卖1/买1…）为 key：价格变了也原地更新，不重建行、不做入场动画；未变的行不重渲染，数字不闪烁，深度条只做宽度过渡。`TradeTape` 的行以成交 id 复用。`prefers-reduced-motion` 下关掉宽度过渡。

## 验证

```bash
pnpm --filter dsh-invest-ui-primitives run typecheck
pnpm --filter dsh-invest-ui-primitives run test
```

测试只钉行为与结构（DOM、回调、样式守卫），不钉 jsdom 里的可见性。
