---
name: adapt-to-mobile-ui
description: 'Use when a DSH plugin surface (dialog, panel, drawer, table, toolbar, form, or a page-stack detail page) has to work on a phone — deciding what to restructure for a 390px viewport instead of shrinking the desktop layout, keeping the desktop view unchanged, the touch rules (16px inputs, 40px targets), the page-stack back gesture and browser back, and proving it with measured screenshots you actually opened. Triggers: 移动端, 手机, 适配手机, 窄屏, 响应式, responsive, 390px, 触屏, mobile UI, iOS 缩放, 触控目标, 滑动手势, 返回手势, swipe back, 边缘滑动.'
---

# 把插件界面适配到手机

## 核心原则

**手机适配是重新排布信息，不是把桌面版缩小。** 判断标准只有一条：在 342px 的卡片里，用户还能不能完成这一页原本要他完成的事。

三条硬约束，先记住再看细节：

1. **响应式一律容器查询**（`@container`），视口宽度的 media query 在两条样式守卫里是红的。唯一例外是输入能力查询 `(pointer: coarse)` —— 它问的不是宽度。
2. **桌面端观感不能变**：靠同一份 DOM + CSS 分档，不按宽度分支渲染、不 remount 控件。
3. **「我看了代码，觉得没问题」不算验证**：必须有 390px 下真实渲染的截图（自己 `read_image` 打开过）和量出来的尺寸。

判据视口：主档 **390×844**；回归档 **320×568**、**844×390 横屏**、**768×1024 平板**。

跨项目通用的判据（390px 最小视口、截断/换行/图标化的决策顺序、触屏 hover）在 `.agents/skills/dsh-responsive-ui`；这一份只写**落到本仓库**的部分：容器查询的边界、两级页面、页面栈的返回手势与浏览器返回、守卫测试与验证。

## 0. 先量现状，再定形状

在 390 视口下，宿主 `Modal` 根有 `padding: 24px`，所以卡片可用宽 **342px**。偏好对话框原来的侧栏 148px 就是四成 —— 正文只剩十来个字宽，说明文字被折成竖条。这个数一摆出来，「必须重新排」就不用争论了。

```ts
// 在页面的 console 里跑
document.querySelector('.dsh-invest-dialog')?.getBoundingClientRect()
```

| 面的形状 | 390px 下的做法 | 不要做 |
|---|---|---|
| 整页详情（页面栈：卡/标的/执行会话/引导） | 保留显式返回；左缘右滑跟手退栈；系统返回也退栈 | 只把桌面整页缩窄、不给返回手势 |
| 可滑动页签 / viewpager | 触摸滑动、触控板横滑、点页签、方向键都能翻页；鼠标拖动留给选字 | 鼠标拖拽也翻页（和文字选择冲突） |
| 左侧页签 + 右侧内容（设置类对话框） | **两级页面**：分区列表 → 内容 → 返回 | 缩窄侧栏、横向滚动页签 |
| 多列表格 | 按 `data-col` **降列**，或每行改成卡片 | 让整张表横向滚动 |
| 工具条 / 图标按钮 | 保留主操作，其余收进「更多」菜单 | 把动作藏在 hover 里 |
| 长表单 | 单列 + 底部固定主操作 | 两列硬挤成一列还保持原字号 |
| 长说明文字 | 全宽、允许折行 | 缩小字号或截断 |

## 1. 响应式只能用容器查询

- 为什么：面板宽度跟着右侧栏折叠/拖拽变，视口宽度在这个过程中一动不动。`tests/client/styles.spec.ts` 与 `tests/client/apply.spec.tsx` 都把「不许出现宽度 media query」钉成断言；改这两条判据 = 改架构约定，必须同时改注释并说明理由。
- **容器不能作用于自己**：在 `@container dsh-invest-dialog (max-width: 560px)` 里写 `.dsh-invest-dialog { width: 100% }` 是**无效**的（元素不能查自己的尺寸）。这就是手机上卡片仍是宿主的 342×560 的原因：想全屏，只能改基础规则（连带桌面）或接受宿主尺寸。
- **`container-type` 会让该元素成为 `position: fixed` 后代的包含块**。覆盖层要 portal 到 `document.body`；本仓库的偏好对话框用宿主 `Modal`，它自己 portal。
- 分档顺序：手机档放在**能力查询之后**。两块权重相同，靠源码顺序决出胜负；竖屏手机常常同时命中 `(pointer: coarse)` 与窄容器。
- ⚠️ `styles.ts` 的 CSS 在模板字符串里：**注释里也不能出现反引号** —— 一个反引号就让模板提前结束，esbuild 报出误导性的语法错（`scripts/build.mjs` 的自检会红）。
- 类名必须 `.dsh-invest-*`、主题令牌必须是宿主声明过的并带 fallback —— 都是构建期自检。

## 2. 两级页面（设置类对话框的标准答案）

既有实现：`packages/dsh-invest/src/client/components/preferences-dialog.tsx` + `styles.ts` 里 `dsh-invest-dialog` 的 560px 档。

**状态**：只存「停在列表还是内容」，**不按宽度初始化**。

```tsx
const [view, setView] = useState<View>(initialTab === undefined ? 'index' : 'panel');
const shown: View = draft === undefined ? 'panel' : view; // 没读到数据时列表是空的
```

- 调用方传了 `initialTab` 就落在内容页（深链接直达分区）；返回键才是列表入口。没传就先看列表。
- **加载/失败态必须强制内容页**，否则「正在读取 + 重试」会被空列表挡住 —— 那正是数据层约定不允许的永恒空屏。

**互斥靠 CSS**，桌面端两页同屏：

```css
@container dsh-invest-dialog (max-width: 560px) {
  .dsh-invest-dialog-layout { flex-direction: column; }
  .dsh-invest-dialog-layout[data-view="index"] .dsh-invest-dialog-main,
  .dsh-invest-dialog-layout[data-view="panel"] .dsh-invest-dialog-sidebar { display: none; }
}
```

**页面栏**：返回 / 分区名 / 关闭。桌面端让它退化成原来那颗关闭按钮 —— 标题与返回 `display:none`，容器 `position: absolute` 到原坐标；窄档里它变成整条（`min-height: 52px` + 下边框）。这样桌面零变化。

**内容页不要再念一遍标题**：分区名已经在页面栏，正文的 `section-title` 在窄档 `display:none`，只留那行说明。

**焦点必须跟着可见的那一侧走**。隐藏元素的 `focus()` 是空操作，正好拿来做「只在窄档生效」的切换，不必用 JS 量宽度：

```ts
useEffect(() => {                 // 打开时
  headTitle.current?.focus();     // 桌面端标题 display:none → 空操作
  firstControl.current?.focus();  // 手机端页签被藏了 → 空操作
}, []);
useEffect(() => {                 // 切页 / 返回时
  if (firstRender.current) { firstRender.current = false; return; }
  if (view === 'index') tabButtons.current.get(tab)?.focus();
  else headTitle.current?.focus();
}, [view, tab]);
```

标题用 `tabIndex={-1}`，读屏会念出「现在在哪个分区」。实测：手机打开时焦点在标题，桌面打开时在第一个页签，返回后落回刚离开的分区。

**换分区回顶部**：写 `scrollTop = 0`，不要 `scrollTo`（jsdom 没有 `scrollTo`，单测会红）。

**放弃的方案**（会反复被提出来，理由记在这里）：

- 横向滚动页签：7 个页签在 342px 下必须横滑，当前页签容易滑出视野，且滑动手势与图表区域冲突；
- 缩小字号/间距：只是把问题藏起来，触屏上更难读；
- 侧边抽屉：多一层宿主 UI，保存按钮的位置与其它面板不一致。

两级页面还顺带保住了 tablist 的 `aria-orientation="vertical"`。若真要做横向页签条，方向标记必须跟着改，否则读屏/方向键的期望是错的。

## 3. 页面栈的返回手势与浏览器返回

页面栈里的整页（卡详情、标的详情、执行会话、首跑引导）在窄屏上要能靠右滑/系统返回退出，且退出过程跟手。实现在核心里，插件页面不要再各写一套；设计与调研依据见 `docs/architecture/24-page-stack.md` §2.7。

- `packages/dsh-invest/src/client/pages/back-swipe.ts` —— 左缘触摸右滑跟手；
- `packages/dsh-invest/src/client/pages/back-history.ts` —— 每页一条 history、popstate 退栈；
- `packages/dsh-invest/src/client/pages/page-stack-view.tsx` —— section（Motion enter/exit）里再套一层 `.dsh-invest-page-stack-sheet`，手势位移只写 sheet 的 inline `transform`。

**手势规则**

- 只认触摸、只在页面左缘 **28px** 内起手。从页面中间抢横滑会和图表拖动、翻页器、标的切换打架。
- 轴锁 **10px**，之后 1:1 跟手；松手位移 ≥ `max(64px, 页宽 30%)` 或速度 ≥ `0.5px/ms` 退栈，否则 200ms 弹回；`useReducedMotion` 时落位 0ms。
- 跟手期间 section 写 `data-dragging="true"`：左缘阴影 + `user-select:none`；页面层 `overflow:clip` + `overscroll-behavior-x:none`。
- 非 passive 的 `touchmove` **只在候选手势期间挂**，结束立即摘掉；常驻会让页面里每次滚动都等 JS。

**「UI 已经处理右滑」的判据**（任一成立就让位）：

1. 目标或祖先带 `data-dsh-invest-back-swipe="off"`；
2. 祖先的 `touch-action` 含 `pan-x` / `pan-y` / `none`（本仓库用 `pan-y` 表示「横向归 pointer」；`pan-x pan-y` 与 `manipulation` 不算）；
3. 祖先里有还能左滚的横向滚动容器（`scrollLeft > 0`）——滚到头了才交接给返回；
4. 目标在输入控件里。

图表（Vela 运行时写 `touch-action:none`）、标的详情 body、首页/行情翻页器（`pan-y`）因此自动让位。**不要**给整页写 `touch-action: pan-y` 来省事 —— 那会连带禁掉页面内所有横向滚动与图表手势。

**浏览器返回**

- 每打开一页压一条 history 条目（state 带深度）；UI 自己退栈（header / Esc / 手势 / `closeAll`）时用 `history.go(-n)` 把游标带回；真正来自浏览器的 popstate 按目标深度退栈。**不要在 popstate 里 pushState**。
- `pushState` 被拒时记 warn 并停用历史桥，页面栈本身照常工作。
- 手机系统返回（Android 手势/实体键、桌面后退、iOS 边缘、macOS 触控板历史翻页）都汇到同一条 popstate；iOS 的左缘手势是浏览器级，网页拦不住，由它兜底。
- 只做返回，不做 URL：刷新/深链仍不恢复页面栈。

**测试**

- jsdom 里没有可用的 `TouchEvent` 构造器：用 `new Event(type)` + `Object.defineProperty` 挂 `touches`/`changedTouches`；断言 `data-dragging`、`sheet.style.transform`、`pages.stack()`。jsdom 的 `getComputedStyle` 也读不到 `touchAction`，让位判据要能退回 inline style。
- 真页手势必须走 CDP：`page.touchscreen` 只有 tap。用 `Input.dispatchTouchEvent` 发 touchStart/touchMove/touchEnd；松手前断言 `data-dragging="true"` 且 sheet 的 `getBoundingClientRect().x` 已右移，松手后再等整页层消失。
- 系统返回用 `page.evaluate(() => history.back())`，不要只测手势。
- 模板：`e2e/packages/home/12-page-stack-gesture.spec.ts`。

## 4. 触屏输入

- **输入框字号 ≥16px**：iOS Safari 聚焦更小的输入框会把整页放大，而且**没有 JS 能还原**。用 `(pointer: coarse)` 而不是宽度 —— 手机横屏时卡片仍有 720px 宽，容器查询覆盖不到。高度同时提到 40px、圆角放宽。
- **触控目标 ≥40px**：页签、按钮、开关、行内删除。开关 34×20 → 40×24（knob 20、`translateX(16px)`）。
- **不要用 hover 承载必要信息/动作**：本仓库没有 `(hover: hover)` 守卫，触屏点一下会留下悬停态。
- **鼠标拖动不归翻页器**：页面里有可复制文本时，鼠标横拖只做文字选择；翻页留给触摸、触控板横滑、页签与键盘。
- **不要自动聚焦输入框**（会弹键盘）；打开时聚焦按钮或标题。
- 底部操作条加 `padding-bottom: max(10px, env(safe-area-inset-bottom))`；两个按钮等宽（`flex: 1`），主操作在右。

## 5. 横向溢出

- 长串（端点、URL 模板、`code`）在窄档去掉 `white-space: nowrap`，加 `overflow-wrap: anywhere`。
- 表格先降列（`data-col`）或改卡片；`overflow-x: auto` 只会把「整页能滑」变成「悄悄少一半内容」。
- 量法：`body.scrollWidth - body.clientWidth === 0` 且 `documentElement.scrollWidth - innerWidth === 0`。

## 6. 验证（四层，别混）

| 层 | 能钉什么 | 钉不了什么 |
|---|---|---|
| vitest + jsdom | `data-view`、标题文本、返回/关闭的 aria-label、焦点落点、加载态不被列表挡住、手势后的栈深度 | **任何可见性**（jsdom 不跑样式表）、真实跟手位移 |
| 样式守卫 | 容器查询块存在、宽度 media query 不存在、`(pointer: coarse)` 有 16px 下限 | 实际渲染 |
| Playwright + 真页（布局） | 尺寸、横向溢出、截图 | 组件内部状态细节（归上一层） |
| Playwright + CDP 触摸 | 跟手位移、松手退栈、系统 `history.back()` | 组件内部状态细节 |

手势类改动另跑 `e2e/packages/home/12-page-stack-gesture.spec.ts`（CDP 真触摸 + `history.back()`）。

用例模板：`tests/client/chart/preferences.spec.tsx` 的 `describe('手机上的两级页面')` —— 列表↔内容、深链接、返回后的焦点、未读到时不停在空列表。

手机上下文有个坑：**只加 `hasTouch: true` 就能让 `(pointer: coarse)` 生效**（`innerWidth` 仍是 390）；再开 `isMobile: true` 会启用 meta-viewport 模拟，页面没有 `<meta name="viewport">` 时 `innerWidth` 变成 980。不需要移动端 UA 行为时不要开 `isMobile`。

```ts
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
await page.setViewportSize({ width: 320, height: 568 }); // 回归档
```

量这些（比「看着挺对」可靠）：

```ts
const m = await page.evaluate(() => {
  const q = (s: string) => document.querySelector(s);
  const body = q('.dsh-invest-dialog-body');
  return {
    card: q('.dsh-invest-dialog')?.getBoundingClientRect().width,
    tabH: q('.dsh-invest-dialog-tab')?.getBoundingClientRect().height,
    inputFont: getComputedStyle(q('.dsh-invest-dialog-input')!).fontSize,
    bodyOverflowX: body ? body.scrollWidth - body.clientWidth : null,
    pageOverflowX: document.documentElement.scrollWidth - innerWidth,
  };
});
```

必须亲自 `read_image` 打开本次截图（见 `writing-e2e-ui-checks`）。**桌面回归也要量**：卡片 720×560、页签 34px、按钮 30px、初始焦点在第一个页签 —— 这几个数一变就说明桌面被改到了。

```bash
pnpm --filter dsh-invest exec vitest run tests/client/chart/preferences.spec.tsx tests/client/styles.spec.ts
pnpm --filter dsh-invest run build     # 五条构建自检 + 产物
DSH_E2E_PATH=e2e/<dir>/<story>.spec.ts pnpm run e2e
DSH_E2E_PATH=e2e/packages/home/12-page-stack-gesture.spec.ts pnpm run e2e:run   # 手势/返回，已构建过
```

## 常见错误

| 做法 | 后果 / 正确做法 |
|---|---|
| `@media (max-width: 768px)` | 守卫测试直接红；面板宽度跟侧栏走，视口不动。用 `@container`。 |
| 在容器查询里改容器自己 | 静默无效，手机上仍是桌面尺寸。 |
| 只加 `hasTouch` 却以为还不够、又开 `isMobile` | `isMobile` 会把 `innerWidth` 换成 980（无 viewport meta 时）。 |
| 输入框保持 12px | iOS 聚焦放大整页，无法还原。`(pointer: coarse)` 下 ≥16px。 |
| 靠 `overflow-x: auto` 解决宽表 | 用户看不到右侧列，也不知道能滑。降列/卡片化。 |
| 藏了控件不搬焦点 | 焦点掉到 `body`，键盘/读屏用户迷路。 |
| 手机默认落在内容页却删了返回 | 其它分区再也进不去。页面栏必须有返回。 |
| 加载态被列表页挡住 | 永远看不到「正在读取/重试」。`shown` 强制内容页。 |
| `scrollTo({ top: 0 })` | jsdom 没有它，单测红。写 `scrollTop = 0`。 |
| 只看代码 / 只跑一条宽度 | 320、横屏、平板三档会漏。每档都截图看。 |
| 用 UA 判断手机 | 一律 `(pointer: coarse)` / 容器宽度。 |
| 用 `pointermove` 做边缘跟手 | `pointermove` 取消不了滚动，手指一动就 `pointercancel`；用非 passive `touchmove`，且只在候选手势期间挂。 |
| 在 `popstate` 里 `pushState` | 把用户的返回变成「又前进一格」，后退键直接失效。 |
| 给整页写 `touch-action: pan-y` | 页面内横向滚动/图表手势一起废掉；让位靠目标祖先的 `touch-action` 判据，不要改整页。 |
| 从页面任意位置起手右滑 | 图表拖动、翻页器、标的切换都会被误伤；只从左缘 28px 起手。 |
| 让鼠标拖动翻页器切页 | 抢占文字选择；鼠标拖动留给选字，触摸/触控板/页签/键盘翻页。 |
| 只测滑动手势，不测系统返回 | 手势与 history 是两条路径；`history.back()` 才是手机 back 的等价物。 |
| 绑手势前先判 `(pointer: coarse)` 或宽度 | 触屏桌面与 WebView 会漏；`(pointer: coarse)` 只用于输入样式，手势层只认 touch 事件本身，边缘坐标决定起手。 |
| 在 CSS 注释里写反引号 | 模板提前结束，构建自检红。 |

## 完成前自检

- [ ] 390px 下先量了现状（卡片宽度、正文可用宽度），再决定「重排」还是「降列」。
- [ ] 桌面端量过：卡片尺寸、控件高度、初始焦点都没变。
- [ ] 窄档用 `@container`；唯一的 `@media` 是 `(pointer: coarse)`（如果有）。
- [ ] 触屏输入框 ≥16px、触控目标 ≥40px。
- [ ] 页面栈整页：左缘右滑跟手、松手退栈、非左缘不误触；`history.back()` 也退栈。
- [ ] 图表/翻页器/横向列表上的横滑不会退整页；手势只认触摸，桌面鼠标与宽栏行为没变。
- [ ] 隐藏控件时焦点有人接；换页回顶部。
- [ ] 320 / 390 / 横屏 / 平板四档都截了图并亲眼打开过；横向溢出为 0。
- [ ] 加载/失败态在手机上能看到且可重试。
- [ ] 单测钉的是状态与结构（不是可见性）；样式守卫同步更新。
- [ ] `pnpm --filter dsh-invest run build` 的五条自检通过。


---

📡 Signals: [free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
