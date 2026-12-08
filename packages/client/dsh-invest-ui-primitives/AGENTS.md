# AGENTS.md — dsh-invest-ui-primitives

## 边界

- 只依赖 React、CodeMirror 6（`codemirror` / `@codemirror/*` / `@lezer/highlight`）、`clsx`。不依赖 `dsh-invest` 核心、不依赖宿主 `ui-primitives`、不 import 任何 provider / API / 存储。
- 组件是**纯受控展示件**：值、选中项、页码、locale、所有可读标签都由调用方传入；本包不读全局语言、不发请求、不写日志、不持有跨实例状态。
- 样式只进 `src/styles.ts` 的 `UI_PRIMITIVES_CSS`。顶层选择器必须以 `.dsh-invest-ui-` 开头；主题令牌必须带 fallback；CSS 模板字符串里**不能出现游离反引号**（注释也不行）。

## 不变量

- 本包不按视口宽度分支：唯一的宽度档位判断属于消费页的样式表。`@media` 只有 `(pointer: coarse)`（输入能力）与 `(prefers-reduced-motion)`（系统偏好）。
- `(pointer: coarse)` 下触控目标 ≥ 40px、输入字号 ≥ 16px。
- 不在渲染里按宽度分支、不 remount 控件；桌面与手机是同一份 DOM。
- 所有可读标签必填（`label`、`previousLabel`、`nextLabel`、`pageLabel`）；不要把英文/中文文案写进组件。
- 翻页器的鼠标拖动不参与翻页（文字选择优先）；触摸、触控板横滑、页签与方向键负责翻页。
- 样式注入幂等：每个 Document **每个 CSS 版本**一个 `<style>`（`UI_PRIMITIVES_STYLE_ID` 带内容版本号）；各消费包独立打包，旧副本先注入不能挡住新组件。`ensureUiPrimitivesStyles` 的 disposer 只移除自己建的那个标签。
- `CodeEditor` 是受控件：外部值同步不能回调 `onChange`，`Mod-s` 只回调 `onSave`；CodeMirror 的 DOM 类名只能在 `.dsh-invest-ui-code-editor` 下覆盖，不能写全局 `.cm-*`。查找面板的词表由 `phrases` 传入，组件不内置中文/英文。
- 包里没有模块级副作用（样式在组件首次渲染时注入），所以 `package.json` 声明 `sideEffects: false`；新增组件不要在 import 期执行代码，否则消费包会把整包拖进产物。

## 迁移状态

- 首页/行情的 `pager.tsx` 已经是薄适配器：实现只在 `SwipePager`，两边只传视觉类名。
- 首页/行情的 `tab-strip.tsx` 已经是薄适配器：行为只在 `TabList`，两边只传 `HomeTab` / `MarketCategory` 映射与视觉类名。
- 核心 `packages/dsh-invest/src/client/components/charts-tab-strip.tsx` **不迁**：它是带菜单、关闭按钮、头像和图表 tip 的文档页签，不是标准 tablist；套 `TabList` 会丢掉关闭键与中键关闭语义。
- 尚未迁移：没有。新增页面用 `TabList`（面板画在页面别处）；只有需要自动高度/触控板横滑的整页导航才用 `SwipePager`。

## 验证

```bash
pnpm --filter dsh-invest-ui-primitives run typecheck
pnpm --filter dsh-invest-ui-primitives run test
```

手机档的真实 390 / 320 / 横屏 / 平板截图属于消费页面的 e2e，不在这层用 jsdom 假装。


---

📡 free trading signals — daily picks → [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
