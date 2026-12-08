/**
 * 首页样式表(作用域化 + 容器查询)。
 *
 * 三条规矩与核心一致:
 *  1. 每个顶层选择器都以 `.dsh-invest-home-*` 开头 —— 裸元素选择器或与宿主撞名的
 *     类会污染整个 DSH;
 *  2. 主题令牌只用宿主声明过的名字,并且都带 fallback(读不到时仍有可读颜色);
 *  3. 响应式走容器查询,不用视口 media —— 面板宽度跟随侧栏折叠/拖拽,而视口不动。
 *
 * 页头的滚动淡出与粘滞是**纯 CSS 变量**驱动的:滚动处理器只写 `--home-scroll` / `--home-fade`
 * 与 `data-scrolled`,不触发 React 重渲染。两个变量写在页头自己身上(`scroll.ts` 的
 * `applyHeaderScroll`)—— 它们会被后代继承,写在滚动容器上会让整页跟着重算样式。
 *
 * @module dsh-invest-home/client/styles
 */

export const HOME_CSS = `
/*
 * 令牌在页面根与**账号弹窗**上都定义:弹窗 portal 到 body,不在页面根的子树里,
 * 否则里面所有 var(--home-*) 都会因为读不到值而整条失效。
 */
.dsh-invest-home-root,
.dsh-invest-home-detail,
.dsh-invest-home-account-dialog,
.dsh-invest-home-customize-dialog,
.dsh-invest-home-ranking-settings-dialog,
.dsh-invest-home-update-dialog,
.dsh-invest-home-search-overlay {
  --home-up: var(--dsh-invest-up, var(--dsw-alias-state-error-primary, #f6465d));
  --home-down: var(--dsh-invest-down, var(--dsw-alias-state-success-primary, #0ecb81));
  --home-muted: var(--dsw-alias-label-tertiary, #8a8f98);
  --home-text-soft: var(--dsw-alias-label-secondary, #a8adb5);
  --home-text: var(--dsw-alias-label-primary, #e6e8eb);
  --home-border: var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.22));
  --home-border-strong: var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.32));
  --home-bg: var(--dsw-alias-bg-base, transparent);
  --home-layer: var(--dsw-alias-bg-layer-1, rgba(128, 128, 128, 0.06));
  --home-hover: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.10));
  /* 宿主的业务蓝在亮/暗两套里都够对比度;不用写死的浅蓝(白底只有 ~3.2:1)。 */
  --home-accent: var(--dsw-alias-state-business-primary, #2563eb);
  --home-mono: var(--dsw-alias-font-mono, ui-monospace, SFMono-Regular, monospace);
  --home-warn: var(--dsw-alias-state-warn-label, #c08a2e);
  /* 卡片材料:比页面底稍亮一层,不靠每张卡一条投影堆体积。 */
  --home-card-bg: color-mix(in srgb, var(--home-layer) 86%, var(--home-bg));
  --home-card-bg-hover: color-mix(in srgb, var(--home-layer) 100%, var(--home-bg));
}

.dsh-invest-home-root {
  /*
   * 纵向 flex:短页(只有一条列表)时,翻页器要吃掉头与 tab 条之外的剩余高度,
   * 否则内容下方的空白落在视口之外,横滑/滚轮在那里没有接收者 —— 看起来就是
   * 「只有卡片那点区域能操作」。
   */
  display: flex;
  flex-direction: column;
  position: relative;
  height: 100%;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  overscroll-behavior: contain;
  -webkit-overflow-scrolling: touch;
  color: var(--home-text);
  background: var(--home-bg);
  container-type: inline-size;
  font-size: 13px;
  line-height: 1.45;
  box-sizing: border-box;
  /* 一级导航是浮层：首页自己让开它（竖栏让左、底部横栏让下，另一档是 0）。 */
  padding-left: var(--dsh-invest-nav-inset-left, 0px);
  padding-bottom: var(--dsh-invest-nav-inset-bottom, 0px);
}

.dsh-invest-home-hero {
  box-sizing: border-box;
  flex: none;
  position: relative;
  overflow: hidden;
  padding: 12px 14px;
  min-height: 62px;
}

.dsh-invest-home-hero-inner {
  position: relative;
  display: flex;
  align-items: center;
  gap: 8px;
  transform: translate3d(0, calc(var(--home-scroll, 0px) * 0.35), 0);
  opacity: calc(1 - var(--home-fade, 0));
  will-change: transform, opacity;
}

/*
 * 顶部搜索:夹在头像与消息之间,外观是输入框、语义是按钮。
 * 宽屏开 symbol search 弹窗,窄屏压页面栈的一整页。
 */
.dsh-invest-home-search-trigger {
  display: flex;
  align-items: center;
  gap: 8px;
  box-sizing: border-box;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 34px;
  padding: 0 10px;
  border: 1px solid var(--home-border-strong);
  border-radius: 9px;
  background: color-mix(in srgb, var(--home-text) 5%, transparent);
  color: var(--home-muted);
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}

.dsh-invest-home-search-trigger-text {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-home-search-trigger:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--home-accent) 65%, transparent);
  outline-offset: 1px;
}

.dsh-invest-home-avatar {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 38px;
  height: 38px;
  padding: 0;
  overflow: hidden;
  border: 1px solid var(--home-border);
  border-radius: 999px;
  color: var(--home-text);
  background: var(--home-layer);
  cursor: pointer;
}

.dsh-invest-home-avatar img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.dsh-invest-home-avatar-initials {
  font-size: 14px;
  font-weight: 500;
  text-transform: uppercase;
  letter-spacing: 0.02em;
}

.dsh-invest-home-avatar[data-status='loading'] .dsh-invest-home-avatar-initials {
  opacity: 0.4;
}

@media (hover: hover) {
  .dsh-invest-home-avatar:hover {
    border-color: color-mix(in srgb, var(--home-accent) 55%, var(--home-border));
  }

  .dsh-invest-home-icon:hover {
    color: var(--home-text);
    background: var(--home-hover);
  }

  .dsh-invest-home-search-trigger:hover {
    border-color: color-mix(in srgb, var(--home-accent) 45%, var(--home-border-strong));
    color: var(--home-text-soft);
  }
}

.dsh-invest-home-icon {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 34px;
  height: 34px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 9px;
  color: var(--home-text-soft);
  background: transparent;
  cursor: pointer;
}

.dsh-invest-home-icon-badge {
  position: absolute;
  top: 1px;
  right: 1px;
  min-width: 15px;
  height: 15px;
  box-sizing: border-box;
  padding: 0 4px;
  border-radius: 8px;
  background: var(--home-accent);
  color: var(--dsw-alias-label-on-color, #fff);
  font-size: 9px;
  font-weight: 500;
  line-height: 15px;
  text-align: center;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-home-icon[aria-expanded='true'] {
  border-color: var(--home-border);
  color: var(--home-text);
  background: var(--home-hover);
}


/*
 * 插件更新按钮:有新版/更新中/需重启/上次失败时才出现。窄容器(<=320px)退化成
 * 34px 图标 + 一个强调点 —— desktop 在折叠侧栏时用的也是「点而不是字」。
 */
.dsh-invest-home-update-slot {
  /* 外层只是个 portal 宿主:让按钮仍留在 hero 的横向 flex 里参与排布。 */
  display: contents;
}

.dsh-invest-home-update {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  flex: none;
  min-height: 30px;
  padding: 0 10px 0 8px;
  border: 1px solid color-mix(in srgb, var(--home-accent) 45%, var(--home-border));
  border-radius: 999px;
  color: var(--home-accent);
  background: color-mix(in srgb, var(--home-accent) 12%, transparent);
  font-size: 12px;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
}

.dsh-invest-home-update[data-phase='failed'] {
  border-color: color-mix(in srgb, var(--home-up) 45%, var(--home-border));
  color: var(--home-up);
  background: color-mix(in srgb, var(--home-up) 12%, transparent);
}

.dsh-invest-home-update[data-phase='updating'] {
  cursor: default;
}

.dsh-invest-home-update-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
}

.dsh-invest-home-update-dot {
  display: none;
}

.dsh-invest-home-update-spin {
  animation: dsh-invest-home-spin 900ms linear infinite;
}

@media (hover: hover) {
  .dsh-invest-home-update:hover {
    border-color: color-mix(in srgb, var(--home-accent) 70%, var(--home-border));
  }

  .dsh-invest-home-update[data-phase='updating']:hover {
    border-color: color-mix(in srgb, var(--home-accent) 45%, var(--home-border));
  }
}

/* 一次性结果提示:在 hero 与 tab 条之间,占一行但不参与粘滞。 */
.dsh-invest-home-update-banner {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
  padding: 7px 8px 7px 12px;
  border-top: 1px solid var(--home-border);
  border-bottom: 1px solid var(--home-border);
  color: var(--home-text-soft);
  background: color-mix(in srgb, var(--home-layer) 70%, var(--home-bg));
  font-size: 12px;
}

.dsh-invest-home-update-banner[data-outcome='failed'],
.dsh-invest-home-update-banner[data-outcome='cancelled'] {
  color: var(--home-up);
}

.dsh-invest-home-update-banner-text {
  flex: 1 1 auto;
  min-width: 0;
}

.dsh-invest-home-update-banner-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 24px;
  height: 24px;
  margin-inline-start: auto;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 6px;
  color: inherit;
  background: transparent;
  cursor: pointer;
}

.dsh-invest-home-update-dialog-body {
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: 13px;
}

.dsh-invest-home-update-dialog-versions {
  margin: 0;
  color: var(--home-text);
}

.dsh-invest-home-update-dialog-hint {
  margin: 0;
  color: var(--home-text-soft);
}

.dsh-invest-home-update-dialog-warn {
  margin: 0;
  color: var(--home-warn);
}

.dsh-invest-home-update-dialog-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 14px;
}

.dsh-invest-home-stick {
  flex: none;
  position: sticky;
  top: 0;
  z-index: 2;
  display: flex;
  align-items: stretch;
  gap: 2px;
  padding: 0 2px;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;
  background: color-mix(in srgb, var(--home-bg) 96%, transparent);
  -webkit-backdrop-filter: blur(12px);
  backdrop-filter: blur(12px);
  border-bottom: 1px solid transparent;
  transition: border-color 160ms ease, box-shadow 160ms ease;
}

.dsh-invest-home-stick::-webkit-scrollbar {
  display: none;
}

.dsh-invest-home-root[data-scrolled='true'] .dsh-invest-home-stick {
  border-bottom-color: var(--home-border-strong);
  box-shadow: 0 10px 18px -14px rgba(0, 0, 0, 0.35);
}

.dsh-invest-home-tab {
  position: relative;
  /*
   * 窄屏也把整行铺满:每个 tab 分掉剩余宽度。52px 是两颗 13px 汉字的
   * 标签加 12px 内边距的下限;装不下就让 stick 横滑,不把标签压出省略号。
   */
  flex: 1 0 auto;
  box-sizing: border-box;
  min-width: 52px;
  min-height: 38px;
  padding: 0 12px;
  border: 0;
  background: transparent;
  color: var(--home-text-soft);
  font-size: 13px;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;
}

.dsh-invest-home-tab::after {
  content: '';
  position: absolute;
  left: 50%;
  bottom: 0;
  width: 0;
  height: 2px;
  border-radius: 2px;
  background: var(--home-accent);
  transform: translateX(-50%);
  transition: width 160ms ease;
}

/* 宽容器里 tab 等宽;窄容器按内容宽度分剩余空间。 */
@container (min-width: 560px) {
  .dsh-invest-home-tab {
    flex: 1 1 0;
    text-align: center;
  }
}

.dsh-invest-home-tab[aria-selected='true'] {
  color: var(--home-text);
}

.dsh-invest-home-tab[aria-selected='true']::after {
  width: 22px;
}

.dsh-invest-home-tab:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--home-accent) 70%, transparent);
  outline-offset: -2px;
  border-radius: 8px;
}

.dsh-invest-home-pager-viewport {
  /* 与根节点的 flex 配套:基准高度仍是当前页的实测高度,剩余空间由它吃掉。 */
  flex: 1 0 auto;
  position: relative;
  /* track 没铺满视口(短页)时,下面那条缝也要按 pan-y 判定,不然浏览器会双轴抢。 */
  touch-action: pan-y;
  /*
   * clip 而不是 hidden:视口里放的是 n 页宽的 track,而 hidden 仍然是一个可编程
   * 滚动的容器 —— 指针/焦点落在某一页上时浏览器可以把视口横向滚走,整页内容
   * 就与 tab 条错位。clip 只裁切,不产生滚动位置。
   */
  overflow: hidden;
  overflow: clip;
  transition: height 180ms ease;
}

.dsh-invest-home-pager {
  display: flex;
  align-items: flex-start;
  touch-action: pan-y;
  /* transform 由 pager.tsx 直接写在元素上:自定义属性会继承,白白波及四页面板。 */
  transition: transform 220ms cubic-bezier(0.22, 0.61, 0.36, 1);
  will-change: transform;
}

.dsh-invest-home-pager[data-dragging='true'] {
  transition: none;
  cursor: grabbing;
}

/* 跨多页跳转:中间页可能没挂载,滑过去是空白,直接落位。 */
.dsh-invest-home-pager[data-instant='true'] {
  transition: none;
}

.dsh-invest-home-panel {
  /*
   * 必须 border-box:flex-basis 的 100% 是对内容盒算的,横向内边距会让
   * 每页比视口宽,transform 一联动整页就右移并被裁掉一条。
   */
  box-sizing: border-box;
  flex: 0 0 100%;
  min-width: 0;
  padding: 10px 8px 18px;
}

.dsh-invest-home-discover-cards {
  box-sizing: border-box;
  /* 横向留白已经由 tab 面板(.dsh-invest-home-panel)给过,这里只留纵向节奏。 */
  padding: 2px 0 4px;
}

.dsh-invest-home-masonry {
  /*
   * 槽间距一个变量吃两处:列间距与卡槽底留白。纵向不用 row-gap(行高是 8px
   * 的跨度单位,row-gap 会把这套测量弄成两套口径),所以两处必须同时改。
   */
  --home-masonry-gap: 12px;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-auto-rows: 8px;
  column-gap: var(--home-masonry-gap);
  /*
   * 网格项默认 stretch 到自己的网格区域高度;那样量到的就是「已经拉伸过」的
   * 高度,跨度永远收敛到 1 行。start 让项保持内容高度,量到的才是卡片真正需要
   * 的行数。
   */
  align-items: start;
}

.dsh-invest-home-masonry-item {
  min-width: 0;
  /* 卡片之间的纵向留白算进量到的高度里,否则跨度会少一行、卡片贴在一起。 */
  padding-bottom: var(--home-masonry-gap);
  grid-column: span 1;
}

@container (min-width: 520px) {
  .dsh-invest-home-masonry {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .dsh-invest-home-masonry-item[data-span='2'] {
    grid-column: span 2;
  }
}

/*
 * 宽容器只加**偶数**列:默认布局里 10 张卡有 7 张跨 2 列,奇数列时每行都会剩下
 * 一个单列空档,dense 只能拿后面的小卡去补 —— 实测 3 列时第 10 张会跑到第 5 位,
 * 用户刚在弹窗里排好的顺序看起来就废了。偶数列里 2 列一档正好整除,顺序不变。
 *
 * 每档单列都落在 300px 上下(卡片自己的表在 260–380px 才开始切列);再窄就不加列。
 * dense 从 4 列起:那时一张高卡留下的洞没有后续短卡会补,不 dense 会出现整列高的
 * 空白。2 列不加 —— 那里本来就没有洞,严格 DOM 顺序让拖拽插入线更好预期。
 */
@container (min-width: 1280px) {
  .dsh-invest-home-masonry {
    grid-template-columns: repeat(4, minmax(0, 1fr));
    grid-auto-flow: row dense;
    --home-masonry-gap: 16px;
  }
}

@container (min-width: 1960px) {
  .dsh-invest-home-masonry {
    grid-template-columns: repeat(6, minmax(0, 1fr));
  }
}

/*
 * 热榜只有两张默认卡(下游可以加),固定 4/6 列会让卡片挤在左侧、右半边留白。
 * 这里按**能放几列放几列**并让空轨道坍塌:两张卡在宽容器里各占一半。
 */
@container (min-width: 2680px) {
  .dsh-invest-home-masonry {
    grid-template-columns: repeat(8, minmax(0, 1fr));
  }
}

.dsh-invest-home-card {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  min-width: 0;
  overflow: hidden;
  border: 1px solid var(--home-border);
  border-radius: 10px;
  background: var(--home-card-bg);
  /* 一条内高光取代投影:十张卡不叠十层阴影,层次仍在。 */
  box-shadow: inset 0 1px 0 color-mix(in srgb, var(--home-text) 6%, transparent);
  transition: border-color 160ms ease, background-color 160ms ease;
}

.dsh-invest-home-card:focus-within {
  border-color: color-mix(in srgb, var(--home-accent) 38%, var(--home-border));
}

@media (hover: hover) {
  .dsh-invest-home-card:hover {
    border-color: color-mix(in srgb, var(--home-accent) 30%, var(--home-border));
    background: var(--home-card-bg-hover);
  }
}

.dsh-invest-home-card-head {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 7px 10px;
  border-bottom: 1px solid color-mix(in srgb, var(--home-border) 72%, transparent);
}

.dsh-invest-home-card-head-text {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  min-width: 0;
}

.dsh-invest-home-card-title {
  flex: 1 1 auto;
  min-width: 0;
  margin: 0;
  padding: 0;
  overflow: hidden;
  border: 0;
  background: transparent;
  color: var(--home-text);
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 500;
  line-height: 1.25;
  text-align: left;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-home-card-title[type='button'] {
  cursor: pointer;
}

.dsh-invest-home-card-title[type='button']:hover {
  color: color-mix(in srgb, var(--home-accent) 72%, var(--home-text));
}

.dsh-invest-home-card-title[type='button']:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--home-accent) 65%, transparent);
  outline-offset: 2px;
  border-radius: 4px;
}

/* 数据状态章:实时/缓存/读取中/离线;颜色只承载状态,不装饰。 */
.dsh-invest-home-card-chip {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 4px;
  align-self: center;
  padding: 0 5px;
  border: 1px solid var(--home-border);
  border-radius: 999px;
  color: var(--home-muted);
  background: color-mix(in srgb, var(--home-text) 3%, transparent);
  font-size: 9.5px;
  font-variant-numeric: tabular-nums;
  line-height: 1.6;
  white-space: nowrap;
}

.dsh-invest-home-card-chip-dot {
  flex: none;
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: currentColor;
}

/*
 * 实时是默认态:只用一个小绿点 + 灰字,不再给一整枚彩色胶囊。缓存/离线才是
 * 异常,它们保留边框与底色 —— 一张页面上不该有十枚都在喊的胶囊。
 */
.dsh-invest-home-card-chip[data-tone='live'] {
  border-color: transparent;
  color: var(--home-muted);
  background: transparent;
}

.dsh-invest-home-card-chip[data-tone='live'] .dsh-invest-home-card-chip-dot {
  background: var(--home-down);
}

.dsh-invest-home-card-chip[data-tone='cached'] {
  border-color: color-mix(in srgb, var(--home-warn) 34%, transparent);
  color: var(--home-warn);
  background: color-mix(in srgb, var(--home-warn) 8%, transparent);
}

/*
 * 失败态用警告琥珀,不用错误红:这个界面里红/绿是涨跌方向。圆点空心 —— 没有读数,
 * 与缓存那枚实心点区分开(它们同色,形状是第二层信号)。
 */
.dsh-invest-home-card-chip[data-tone='error'] {
  border-color: color-mix(in srgb, var(--home-warn) 38%, transparent);
  color: var(--home-warn);
  background: color-mix(in srgb, var(--home-warn) 8%, transparent);
}

.dsh-invest-home-card-chip[data-tone='error'] .dsh-invest-home-card-chip-dot {
  background: transparent;
  box-shadow: inset 0 0 0 1px currentColor;
}

.dsh-invest-home-card-chip[data-tone='loading'] .dsh-invest-home-card-chip-dot {
  animation: dsh-invest-home-pulse 1.2s ease-in-out infinite;
}

.dsh-invest-home-card-dot {
  display: inline-block;
  flex: none;
  align-self: center;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--home-muted);
}

.dsh-invest-home-card-dot[data-status='available'] {
  background: var(--home-down);
}

/* 有状态章时不再单画一个「可用」圆点:同一件事被说两遍,右侧会挤成三个点。 */
.dsh-invest-home-card-chip + .dsh-invest-home-card-dot {
  display: none;
}

.dsh-invest-home-card-variant {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  align-self: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  color: var(--home-muted);
  background: transparent;
  cursor: pointer;
  opacity: 0.62;
}

.dsh-invest-home-card:hover .dsh-invest-home-card-variant,
.dsh-invest-home-card-variant:focus-visible {
  opacity: 1;
}

.dsh-invest-home-card-variant:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--home-accent) 65%, transparent);
  outline-offset: 1px;
}

@media (hover: hover) {
  .dsh-invest-home-card-variant:hover {
    background: var(--home-hover);
  }
}

.dsh-invest-home-card-handle {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  align-self: center;
  width: 22px;
  height: 22px;
  margin: 0 -4px 0 -2px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--home-muted);
  cursor: grab;
  touch-action: none;
  opacity: 0.45;
  transition: opacity 120ms ease, background-color 120ms ease;
}

.dsh-invest-home-card:hover .dsh-invest-home-card-handle,
.dsh-invest-home-card-handle:focus-visible {
  opacity: 1;
}

.dsh-invest-home-card-handle:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--home-accent) 65%, transparent);
  outline-offset: 1px;
}

@media (hover: hover) {
  .dsh-invest-home-card-handle:hover {
    background: var(--home-hover);
    color: var(--home-text-soft);
  }
}

.dsh-invest-home-card-body {
  flex: 1 1 auto;
  min-height: 0;
  padding: 8px 10px 10px;
}

/*
 * 卡片 body 的失败态:左侧一道警告色状态轨 + 原因 + 重试。不再套第二层卡片
 * (卡里再画一个圆角框是「卡片套卡片」);原因最多两行,细节留在这行的 title 里。
 */
/*
 * 这个块两处用到:卡片 body(在 home 根节点里)与整页榜单(在核心页面栈里,
 * 没有 home 的令牌)。每个值都退到宿主令牌,两处都不会丢样式。
 */
.dsh-invest-home-card-state {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  /* 贴内容:原因与重试是一句话,宽卡里也不许拉成一条通栏横幅。 */
  width: fit-content;
  max-width: 100%;
  margin: 2px 0 1px;
  padding: 6px 8px 6px 9px;
  border-left: 2px solid
    color-mix(in srgb, var(--home-warn, var(--dsw-alias-state-warn-label, #b26b00)) 62%, transparent);
  border-radius: 0 6px 6px 0;
  background:
    color-mix(in srgb, var(--home-warn, var(--dsw-alias-state-warn-label, #b26b00)) 6%, transparent);
}

.dsh-invest-home-card-state-text {
  display: -webkit-box;
  flex: 1 1 auto;
  min-width: 0;
  margin: 0;
  overflow: hidden;
  overflow-wrap: anywhere;
  color: var(--home-text, var(--dsw-alias-label-primary, #e6e8eb));
  font-size: 12.5px;
  line-height: 1.45;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.dsh-invest-home-card-state-action {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  min-height: 22px;
  padding: 0 9px;
  border: 1px solid
    var(--home-border-strong, var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.32)));
  border-radius: 6px;
  background: transparent;
  color: var(--home-text-soft, var(--dsw-alias-label-secondary, #a8adb5));
  font: inherit;
  font-size: 11.5px;
  font-weight: 500;
  line-height: 1.4;
  white-space: nowrap;
  cursor: pointer;
}

.dsh-invest-home-card-state-action:focus-visible {
  outline: 2px solid
    color-mix(in srgb, var(--home-accent, var(--dsw-alias-state-business-primary, #2563eb)) 65%, transparent);
  outline-offset: 1px;
}

@media (hover: hover) {
  .dsh-invest-home-card-state-action:hover {
    color: var(--home-text, var(--dsw-alias-label-primary, #e6e8eb));
    background: var(--home-hover, var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.10)));
  }
}

.dsh-invest-home-card-skeleton {
  display: flex;
  flex-direction: column;
  gap: 9px;
  padding: 6px 0 4px;
}

.dsh-invest-home-card-skeleton-line {
  display: block;
  height: 9px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--home-text) 7%, transparent);
}

.dsh-invest-home-card-skeleton-line:nth-child(2) { width: 78%; }
.dsh-invest-home-card-skeleton-line:nth-child(3) { width: 52%; }

/* 头部的读取中圆点与(可选)body 的加载态共用这一个脉冲。 */
@keyframes dsh-invest-home-pulse { from { opacity: 1 } 50% { opacity: 0.45 } to { opacity: 1 } }

.dsh-invest-home-card-placeholder,
.dsh-invest-home-card-missing {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 4px 2px 6px;
}

.dsh-invest-home-card-placeholder-title,
.dsh-invest-home-card-missing-title {
  color: var(--home-text);
  font-size: 13px;
  font-weight: 500;
}

.dsh-invest-home-card-placeholder-hint,
.dsh-invest-home-card-missing-hint {
  color: var(--home-muted);
  font-size: 12px;
  overflow-wrap: anywhere;
}

/*
 * 布局控制面还没到时的状态条:卡片仍然按 seed 默认布局画出来(fail open),
 * 这一行只负责说明「这是默认布局」。
 */

/* 卡片末尾的 7×24 信息流:时间在左,标题与摘要按阅读顺序排。 */
.dsh-invest-home-feed {
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid var(--home-border);
}

.dsh-invest-home-feed-head {
  display: flex;
  align-items: baseline;
  gap: 7px;
  margin-bottom: 2px;
}

.dsh-invest-home-feed-title {
  color: var(--home-text);
  font-size: 12px;
  font-weight: 500;
}

.dsh-invest-home-feed-subtitle {
  color: var(--home-muted);
  font-size: 10px;
}

.dsh-invest-home-feed-list {
  display: flex;
  flex-direction: column;
}

.dsh-invest-home-feed-item {
  position: relative;
  display: grid;
  grid-template-columns: 42px minmax(0, 1fr);
  gap: 8px;
  padding: 7px 0;
  border-bottom: 1px solid color-mix(in srgb, var(--home-border) 55%, transparent);
}

/*
 * 点击面积铺满整条:标题链接的 ::after 盖住时间与摘要,留白也算进来。
 * 链接本身仍只包标题 —— 读屏器的链接名与「外部链接落点」拿到的页面标题
 * 都还是标题,不会变成「时间 + 标题 + 摘要」。
 */
.dsh-invest-home-feed-item.is-link {
  cursor: pointer;
}

.dsh-invest-home-feed-item.is-link .dsh-invest-home-feed-item-title a::after {
  content: '';
  position: absolute;
  inset: 0;
}

.dsh-invest-home-feed-item.is-link:focus-within {
  border-radius: 6px;
  outline: 2px solid color-mix(in srgb, var(--home-accent) 65%, transparent);
  outline-offset: -1px;
}

@media (hover: hover) {
  .dsh-invest-home-feed-item.is-link:hover {
    border-radius: 6px;
    background: var(--home-hover);
  }
}

.dsh-invest-home-feed-time {
  padding-top: 1px;
  color: var(--home-muted);
  font-family: var(--home-mono);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.dsh-invest-home-feed-body {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.dsh-invest-home-feed-item-title {
  margin: 0;
  color: var(--home-text);
  font-size: 12px;
  font-weight: 500;
  line-height: 1.45;
  overflow-wrap: anywhere;
}

.dsh-invest-home-feed-summary {
  margin: 0;
  color: var(--home-text-soft);
  font-size: 11px;
  line-height: 1.45;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  overflow-wrap: anywhere;
}

.dsh-invest-home-feed-item-title a {
  color: inherit;
  text-decoration: none;
}

.dsh-invest-home-feed-item-title a:hover { text-decoration: underline; text-underline-offset: 2px; }

.dsh-invest-home-feed-state {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 9px 2px;
  color: var(--home-muted);
  font-size: 11px;
}

.dsh-invest-home-feed-retry {
  padding: 2px 8px;
  border: 1px solid var(--home-border);
  border-radius: 6px;
  background: transparent;
  color: var(--home-text);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}

.dsh-invest-home-feed-end {
  padding: 10px 2px 2px;
  color: var(--home-muted);
  font-size: 10px;
  text-align: center;
}

.dsh-invest-home-feed-sentinel {
  height: 1px;
}

@container (max-width: 360px) {
  .dsh-invest-home-feed-item {
    grid-template-columns: 36px minmax(0, 1fr);
    gap: 6px;
  }
}

/*
 * 宽容器里信息流按列排:一条快讯横跨 2000px 的页宽时,一行标题要扫过大半屏才读得
 * 完。列数仍按容器宽度走(右栏与全局面板各按自己的宽度),不是视口宽度。
 */
@container (min-width: 900px) {
  .dsh-invest-home-feed-list {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    column-gap: 20px;
  }
}

@container (min-width: 1500px) {
  .dsh-invest-home-feed-list {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}

@container (min-width: 2200px) {
  .dsh-invest-home-feed-list {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}

.dsh-invest-home-discover-notice {
  margin: 2px 0 10px;
  padding: 6px 10px;
  border-radius: 8px;
  background: var(--home-hover);
  color: var(--home-text-soft);
  font-size: 12px;
}

.dsh-invest-home-discover-empty {
  margin: 4px 0 12px;
  padding: 22px 16px;
  border: 1px dashed var(--home-border-strong);
  border-radius: 10px;
  text-align: center;
}

.dsh-invest-home-discover-empty-title {
  color: var(--home-text);
  font-size: 14px;
  font-weight: 500;
}

.dsh-invest-home-discover-empty-hint {
  margin-top: 5px;
  color: var(--home-text-soft);
  font-size: 12px;
}

.dsh-invest-home-discover-customize {
  display: block;
  width: 100%;
  box-sizing: border-box;
  padding: 10px 12px;
  border: 1px dashed var(--home-border-strong);
  border-radius: 10px;
  background: transparent;
  color: var(--home-text-soft);
  font-size: 12px;
  cursor: pointer;
}

.dsh-invest-home-discover-customize:hover {
  color: var(--home-text);
  background: var(--home-hover);
}

/*
 * 网格之后的尾巴不再横跨整个宽容器:一条 2000px 宽的虚线按钮看起来像页面边框,
 * 而不是「列表末尾的一个动作」。收起成一个居中的动作条。
 */
@container (min-width: 960px) {
  .dsh-invest-home-discover-customize,
  .dsh-invest-home-discover-empty {
    max-width: 560px;
    margin-inline: auto;
  }
}

/*
 * 自定义首页弹窗:行是「标题 + 开关 + 上/下 + 跨度」。弹窗 portal 到 body,
 * 所以令牌也定义在 .dsh-invest-home-customize-dialog 上(见文件头)。
 */
.dsh-invest-home-customize {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}

.dsh-invest-home-customize-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: min(52vh, 420px);
  overflow-y: auto;
  overscroll-behavior: contain;
}

.dsh-invest-home-customize-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto auto auto;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  border: 1px solid var(--home-border);
  border-radius: 8px;
  background: var(--home-layer);
}

.dsh-invest-home-customize-row-title {
  min-width: 0;
  overflow: hidden;
  color: var(--home-text);
  font-size: 13px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-home-customize-row-action,
.dsh-invest-home-customize-row-span {
  box-sizing: border-box;
  min-height: 26px;
  padding: 2px 8px;
  border: 1px solid var(--home-border);
  border-radius: 6px;
  color: var(--home-text-soft);
  background: transparent;
  font-size: 12px;
  line-height: 1;
  cursor: pointer;
}

.dsh-invest-home-customize-row-action {
  min-width: 26px;
  padding-inline: 0;
}

.dsh-invest-home-customize-row-action:disabled,
.dsh-invest-home-customize-row-span:disabled {
  cursor: default;
  opacity: 0.45;
}

.dsh-invest-home-customize-row-action:hover:not(:disabled),
.dsh-invest-home-customize-row-span:hover:not(:disabled) {
  color: var(--home-text);
  background: var(--home-hover);
}

.dsh-invest-home-customize-row-action:focus-visible,
.dsh-invest-home-customize-row-span:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--home-accent) 65%, transparent);
  outline-offset: 1px;
}

.dsh-invest-home-customize-status {
  margin: 0;
  color: var(--home-text-soft);
  font-size: 13px;
}

.dsh-invest-home-customize-error {
  margin: 0;
  color: var(--home-up);
  font-size: 12px;
  overflow-wrap: anywhere;
}

.dsh-invest-home-customize-hint {
  margin: 0;
  color: var(--home-muted);
  font-size: 12px;
}

.dsh-invest-home-customize-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

/* 拖拽:插入位置线占满一行;被拖的卡半透明,提示它正被移动。 */
.dsh-invest-home-drag-line {
  grid-column: 1 / -1;
  height: 2px;
  margin: 2px 0 6px;
  border-radius: 2px;
  background: color-mix(in srgb, var(--home-accent) 70%, transparent);
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--home-accent) 35%, transparent);
}

.dsh-invest-home-masonry-item[data-dragging='true'] {
  opacity: 0.55;
}

.dsh-invest-home-discover-reorder-error {
  margin: 6px 0 10px;
  color: var(--home-up);
  font-size: 12px;
}

/*
 * 详情栈:同一内容区换成详情。发现面留在 DOM 里(它的状态与焦点目标都要留着),
 * 用 hidden 隐藏;类规则不能盖过 UA 的 [hidden] 显示,所以把 display 说清楚。
 */
.dsh-invest-home-discover-main[hidden] {
  display: none;
}

.dsh-invest-home-detail {
  box-sizing: border-box;
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}

/*
 * 详情栈的底色与页面栈同源(核心已用宿主的 dsw-alias 令牌);这里只兜住
 * 详情内容自己的背景,免得 provider 的卡片透出底页。
 */
.dsh-invest-home-detail {
  background: var(--dsw-alias-bg-base, #fff);
}

.dsh-invest-home-detail-body {
  flex: 1;
  min-width: 0;
  min-height: 0;
  padding: 12px;
}

.dsh-invest-home-page-empty {
  margin: 0;
  padding: 24px 12px;
  color: var(--home-muted);
  font-size: 13px;
}

.dsh-invest-home-account-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-height: 0;
  /* 老内核不认 dvh 时退回 vh;两条都可读,后者覆盖前者。 */
  max-height: calc(100vh - 180px);
  max-height: min(560px, calc(100dvh - 180px));
  overflow-y: auto;
  overscroll-behavior: contain;
  /* 弹窗 portal 到 body,不在 .dsh-invest-home-root 的容器里:宽档要自己判。 */
  container-type: inline-size;
}

/* 390 视口下弹窗正文只有 294px:主操作铺满整行,不要缩在左上角。 */
@container (max-width: 320px) {
  .dsh-invest-home-account-action {
    align-self: stretch;
    width: 100%;
  }
}

.dsh-invest-home-account-text {
  color: var(--home-text-soft);
  font-size: 13px;
  overflow-wrap: anywhere;
}

.dsh-invest-home-account-hint {
  margin-top: 4px;
  color: var(--home-muted);
  font-size: 12px;
  overflow-wrap: anywhere;
}

.dsh-invest-home-account-row {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.dsh-invest-home-account-avatar {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 40px;
  height: 40px;
  overflow: hidden;
  border-radius: 999px;
  background: var(--home-hover);
  color: var(--home-text);
  font-size: 15px;
  font-weight: 500;
  text-transform: uppercase;
}

.dsh-invest-home-account-avatar img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.dsh-invest-home-account-action {
  align-self: flex-start;
  margin-top: 8px;
}

.dsh-invest-home-account-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 14px;
  font-weight: 500;
}

.dsh-invest-home-account-handle {
  color: var(--home-muted);
  font-size: 12px;
  overflow-wrap: anywhere;
}

.dsh-invest-home-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 30px;
  padding: 5px 12px;
  border: 1px solid var(--home-border);
  border-radius: 8px;
  color: var(--home-text);
  background: transparent;
  font-size: 12px;
  cursor: pointer;
}

@media (hover: hover) {
  .dsh-invest-home-button:hover:not(:disabled) {
    background: var(--home-hover);
  }
}

.dsh-invest-home-button.is-primary {
  border-color: color-mix(in srgb, var(--home-accent) 60%, var(--home-border));
  background: color-mix(in srgb, var(--home-accent) 16%, transparent);
}

.dsh-invest-home-button:disabled {
  cursor: default;
  opacity: 0.55;
}

/*
 * 搜索浮层:portal 到 body,所以只靠 .dsh-invest-home-search-overlay 上的令牌
 * (见文件头)。输入框不用 type=search —— Chrome 会再画一个原生清除键,和我们
 * 自己的那个并排变成两个叉。
 */
.dsh-invest-home-search {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}

.dsh-invest-home-search-field {
  display: flex;
  align-items: center;
  gap: 8px;
  box-sizing: border-box;
  padding: 0 10px;
  border: 1px solid var(--home-border-strong);
  border-radius: 8px;
  background: color-mix(in srgb, var(--home-text) 5%, transparent);
}

.dsh-invest-home-search-field:focus-within {
  border-color: color-mix(in srgb, var(--home-accent) 60%, var(--home-border-strong));
}

.dsh-invest-home-search-glyph {
  flex: none;
  color: var(--home-muted);
}

.dsh-invest-home-search-input {
  flex: 1 1 auto;
  min-width: 0;
  height: 34px;
  padding: 0;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--home-text);
  font-size: 13px;
}

.dsh-invest-home-search-input::placeholder {
  color: var(--home-muted);
}

.dsh-invest-home-search-clear {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 26px;
  height: 26px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--home-muted);
  cursor: pointer;
}

.dsh-invest-home-search-clear:hover {
  color: var(--home-text);
  background: var(--home-hover);
}

.dsh-invest-home-search-results {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 0;
  padding: 0;
  max-height: min(48vh, 380px);
  overflow-y: auto;
  overscroll-behavior: contain;
  list-style: none;
}

.dsh-invest-home-search-option {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 7px 10px;
  border-radius: 8px;
  cursor: pointer;
}

.dsh-invest-home-search-option[data-active='true'] {
  background: var(--home-hover);
}

.dsh-invest-home-search-option[aria-disabled='true'] {
  cursor: default;
  opacity: 0.5;
}

.dsh-invest-home-search-option-icon {
  display: inline-flex;
  flex: none;
}

.dsh-invest-home-search-option-title {
  overflow: hidden;
  color: var(--home-text);
  font-size: 13px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-home-search-option-subtitle {
  overflow: hidden;
  color: var(--home-muted);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-home-search-state {
  padding: 8px 2px;
  color: var(--home-text-soft);
  font-size: 13px;
}

.dsh-invest-home-search-state-hint {
  margin-top: 4px;
  color: var(--home-muted);
  font-size: 12px;
}

.dsh-invest-home-search-error {
  color: var(--home-up);
  font-size: 12px;
  overflow-wrap: anywhere;
}

.dsh-invest-home-search-retry {
  align-self: flex-start;
  margin-top: 8px;
}

.dsh-invest-home-empty {
  margin: 18px 14px;
  padding: 24px 16px;
  border: 1px dashed var(--home-border-strong);
  border-radius: 10px;
  text-align: center;
}

.dsh-invest-home-empty-title {
  color: var(--home-text);
  font-size: 14px;
  font-weight: 500;
}

.dsh-invest-home-empty-hint {
  margin-top: 5px;
  color: var(--home-text-soft);
  font-size: 12px;
}

.dsh-invest-home-empty-action {
  margin-top: 12px;
  padding: 6px 12px;
  border: 1px solid var(--home-border-strong);
  border-radius: 8px;
  background: transparent;
  color: var(--home-text);
  font-size: 12px;
  cursor: pointer;
}

.dsh-invest-home-empty-action:hover {
  background: var(--home-hover);
}

.dsh-invest-home-spinner {
  width: 16px;
  height: 16px;
  border: 2px solid var(--home-border);
  border-top-color: var(--home-accent);
  border-radius: 50%;
  animation: dsh-invest-home-spin 900ms linear infinite;
}

@keyframes dsh-invest-home-spin {
  to {
    transform: rotate(360deg);
  }
}

/*
 * 触屏:输入框提到 16px,否则 iOS Safari 聚焦时会把整页放大且无法还原;
 * 触控目标至少 40px。能力查询不是宽度查询,所以放在容器查询之前。
 */
@media (pointer: coarse) {
  .dsh-invest-home-icon {
    width: 40px;
    height: 40px;
  }

  .dsh-invest-home-avatar {
    width: 40px;
    height: 40px;
  }

  .dsh-invest-home-search-trigger {
    min-height: 40px;
    padding-inline: 12px;
  }

  .dsh-invest-home-update {
    min-height: 40px;
    padding-inline: 12px;
  }

  .dsh-invest-home-update-banner-close {
    width: 32px;
    height: 32px;
  }

  .dsh-invest-home-tab {
    min-height: 44px;
    padding: 0 14px;
  }

  .dsh-invest-home-search-input {
    height: 40px;
    font-size: 16px;
  }

  .dsh-invest-home-search-option {
    min-height: 40px;
    padding-block: 9px;
  }

  .dsh-invest-home-search-clear,
  .dsh-invest-home-account-action {
    min-height: 40px;
  }

  .dsh-invest-home-detail-back {
    min-height: 40px;
    padding-inline: 12px;
  }

  .dsh-invest-home-search-clear {
    width: 40px;
  }

  .dsh-invest-home-button {
    min-height: 40px;
    padding: 8px 14px;
    font-size: 13px;
  }

  .dsh-invest-home-customize-row {
    gap: 4px;
  }

  .dsh-invest-home-customize-row-action,
  .dsh-invest-home-customize-row-span {
    min-height: 40px;
  }

  .dsh-invest-home-customize-row-action {
    min-width: 40px;
  }
}

@container (max-width: 360px) {
  .dsh-invest-home-hero {
    padding-inline: 10px;
  }

  .dsh-invest-home-card-body {
    padding: 9px 10px 10px;
  }

  .dsh-invest-home-empty {
    margin-inline: 10px;
  }

  .dsh-invest-home-tab {
    padding-inline: 10px;
  }
}

@container (max-width: 320px) {
  .dsh-invest-home-update {
    width: 34px;
    padding: 0;
    border-radius: 9px;
  }

  .dsh-invest-home-update-label {
    display: none;
  }

  .dsh-invest-home-update-dot {
    display: block;
    position: absolute;
    top: 3px;
    right: 3px;
    width: 7px;
    height: 7px;
    border-radius: 999px;
    background: var(--home-accent);
  }

  .dsh-invest-home-update[data-phase='failed'] .dsh-invest-home-update-dot {
    background: var(--home-up);
  }

  .dsh-invest-home-update[data-phase='updating'] .dsh-invest-home-update-dot {
    display: none;
  }
}

@container (max-width: 280px) {
  .dsh-invest-home-hero-inner {
    gap: 4px;
  }
}

/* ── 卡片来源(卡片的数据来自 provider 的 dataset) ────────────── */
.dsh-invest-home-card-source {
  flex: none;
  margin-left: 8px;
  overflow: hidden;
  color: var(--home-muted);
  font-size: 11px;
  font-weight: 400;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* ── 热榜卡片 body(卡片本身走发现页同一套外框与网格) ───────────────── */

.dsh-invest-home-hotrank-more:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--home-accent) 65%, transparent);
  outline-offset: -1px;
}

/* 骨架与真行同一套网格,数据到达时列表不跳。 */



.dsh-invest-home-sr {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  border: 0;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}

/* ── 榜单行 ──────────────────────────────────────────────────────── */
.dsh-invest-home-hotrank {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0;
  list-style: none;
}

.dsh-invest-home-hotrank-row {
  display: grid;
  grid-template-columns: 24px minmax(0, 1fr) auto;
  /* 行顶对齐:带归因的行比别的行多一行,居中对齐会把涨跌幅压到第二行的高度上。 */
  align-items: start;
  column-gap: 10px;
  width: 100%;
  margin: 0;
  padding: 7px 0;
  appearance: none;
  border: 0;
  border-top: 1px solid color-mix(in srgb, var(--home-border) 45%, transparent);
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
}

.dsh-invest-home-hotrank-row.is-link {
  cursor: pointer;
}

.dsh-invest-home-hotrank-row.is-link:hover {
  background: var(--home-hover);
}

.dsh-invest-home-hotrank-row.is-link:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--home-accent) 65%, transparent);
  outline-offset: -2px;
}

.dsh-invest-home-hotrank > li:first-child .dsh-invest-home-hotrank-row {
  border-top: 0;
}

.dsh-invest-home-hotrank-rank {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border-radius: 6px;
  color: var(--home-muted);
  font-family: var(--home-mono);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

/* 只有前三名有底色:名次越靠前越重,4 名之后退成普通数字。 */
.dsh-invest-home-hotrank-rank[data-tier='top'] {
  color: var(--home-text);
  background: color-mix(in srgb, var(--home-text) 8%, transparent);
  font-weight: 600;
}

.dsh-invest-home-hotrank-rank[data-first='true'] {
  background: color-mix(in srgb, var(--home-text) 13%, transparent);
}

.dsh-invest-home-hotrank-identity {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.dsh-invest-home-hotrank-name-line {
  display: flex;
  align-items: baseline;
  gap: 7px;
  min-width: 0;
}

.dsh-invest-home-hotrank-name {
  overflow: hidden;
  color: var(--home-text);
  font-size: 13px;
  font-weight: 500;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-home-hotrank-ticker {
  flex: none;
  color: var(--home-muted);
  font-family: var(--home-mono);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-home-hotrank-reason {
  overflow: hidden;
  color: var(--home-muted);
  font-size: 11.5px;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-home-hotrank-pct {
  justify-self: end;
  min-width: 62px;
  padding-top: 1px;
  font-family: var(--home-mono);
  font-size: 12px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  text-align: right;
  white-space: nowrap;
}

.dsh-invest-home-hotrank-pct.is-up { color: var(--home-up); }
.dsh-invest-home-hotrank-pct.is-down { color: var(--home-down); }
.dsh-invest-home-hotrank-pct.is-flat { color: var(--home-muted); }

.dsh-invest-home-hotrank-state {
  margin: 0;
  padding: 12px 0;
  color: var(--home-muted);
  font-size: 12px;
}

.dsh-invest-home-hotrank-more {
  appearance: none;
  display: block;
  width: 100%;
  margin: 2px 0 0;
  padding: 6px 0 2px;
  border: 0;
  border-top: 1px solid color-mix(in srgb, var(--home-border) 45%, transparent);
  background: transparent;
  color: var(--home-accent);
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  text-align: center;
  cursor: pointer;
}

/* ── 整页榜单(页面栈) ────────────────────────────────────────────── */
.dsh-invest-home-hotpage {
  container-type: inline-size;
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  background: var(--dsw-alias-bg-base, transparent);
  color: var(--dsw-alias-label-primary, #e6e8eb);
  font-size: 13px;
}

.dsh-invest-home-hotpage-head {
  position: sticky;
  top: 0;
  z-index: 1;
  display: flex;
  flex: none;
  align-items: center;
  gap: 10px;
  padding: 10px 14px;
  border-bottom: 1px solid var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.22));
  background: inherit;
}

.dsh-invest-home-hotpage-back {
  appearance: none;
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 7px;
  background: transparent;
  color: inherit;
  cursor: pointer;
}

.dsh-invest-home-hotpage-back:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--dsw-alias-state-business-primary, #2563eb) 65%, transparent);
  outline-offset: -1px;
}

.dsh-invest-home-hotpage-heading {
  flex: 1;
  min-width: 0;
}

.dsh-invest-home-hotpage-title {
  margin: 0;
  overflow: hidden;
  color: inherit;
  font-size: 14px;
  font-weight: 600;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-home-hotpage-sub {
  margin: 1px 0 0;
  overflow: hidden;
  color: var(--dsw-alias-label-tertiary, #8a8f98);
  font-size: 11px;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-home-hotpage-body {
  flex: 1;
  min-height: 0;
  padding: 2px 14px 24px;
  overflow: auto;
}

.dsh-invest-home-hotpage-list {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0;
  list-style: none;
}

.dsh-invest-home-hotpage-row {
  display: grid;
  grid-template-columns: 30px minmax(0, 1fr) auto;
  align-items: start;
  column-gap: 10px;
  padding: 9px 0;
  border-top: 1px solid color-mix(in srgb, var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.22)) 45%, transparent);
}

.dsh-invest-home-hotpage-row:first-child {
  border-top: 0;
}

.dsh-invest-home-hotpage-rank {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1px;
}

.dsh-invest-home-hotpage-rank-num {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border-radius: 6px;
  color: var(--dsw-alias-label-tertiary, #8a8f98);
  font-family: var(--dsw-alias-font-mono, ui-monospace, monospace);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-home-hotpage-rank[data-tier='top'] .dsh-invest-home-hotpage-rank-num {
  color: inherit;
  background: color-mix(in srgb, currentColor 8%, transparent);
  font-weight: 600;
}

.dsh-invest-home-hotpage-rank[data-first='true'] .dsh-invest-home-hotpage-rank-num {
  background: color-mix(in srgb, currentColor 13%, transparent);
}

.dsh-invest-home-hotpage-delta {
  color: var(--dsw-alias-label-tertiary, #8a8f98);
  font-family: var(--dsw-alias-font-mono, ui-monospace, monospace);
  font-size: 9.5px;
  font-variant-numeric: tabular-nums;
  line-height: 1.1;
}

.dsh-invest-home-hotpage-identity {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.dsh-invest-home-hotpage-name-line {
  display: flex;
  align-items: baseline;
  gap: 7px;
  min-width: 0;
}

.dsh-invest-home-hotpage-name {
  overflow: hidden;
  color: inherit;
  font-size: 13px;
  font-weight: 500;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-home-hotpage-ticker {
  flex: none;
  color: var(--dsw-alias-label-tertiary, #8a8f98);
  font-family: var(--dsw-alias-font-mono, ui-monospace, monospace);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-home-hotpage-tag {
  flex: none;
  padding: 0 5px;
  border: 1px solid color-mix(in srgb, var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.22)) 80%, transparent);
  border-radius: 4px;
  color: var(--dsw-alias-label-secondary, #a8adb5);
  font-size: 10px;
  line-height: 1.6;
  white-space: nowrap;
}

.dsh-invest-home-hotpage-reason {
  overflow: hidden;
  color: var(--dsw-alias-label-tertiary, #8a8f98);
  font-size: 11.5px;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-home-hotpage-pct {
  justify-self: end;
  min-width: 64px;
  padding-top: 1px;
  font-family: var(--dsw-alias-font-mono, ui-monospace, monospace);
  font-size: 12.5px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  text-align: right;
  white-space: nowrap;
}

.dsh-invest-home-hotpage-pct.is-up { color: var(--dsw-alias-state-error-primary, #f6465d); }
.dsh-invest-home-hotpage-pct.is-down { color: var(--dsw-alias-state-success-primary, #0ecb81); }
.dsh-invest-home-hotpage-pct.is-flat { color: var(--dsw-alias-label-tertiary, #8a8f98); }

.dsh-invest-home-hotpage-state {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 10px;
  padding: 28px 0;
  color: var(--dsw-alias-label-tertiary, #8a8f98);
  font-size: 12px;
}

/* 失败态自带状态轨与留白,外层不再叠一段 28px 的空。 */
.dsh-invest-home-hotpage-state[data-kind='error'] {
  gap: 0;
  padding: 10px 0;
}



.dsh-invest-home-hotpage-skel-row {
  display: grid;
  grid-template-columns: 30px minmax(0, 1fr) auto;
  align-items: center;
  column-gap: 10px;
  padding: 12px 0;
}

/* 整页 50 行:宽容器里单列会拉成一条细线,分两栏/三栏。 */
@container (min-width: 1100px) {
  .dsh-invest-home-hotpage-list {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    column-gap: 40px;
  }

  .dsh-invest-home-hotpage-row:nth-child(2) {
    border-top: 0;
  }
}

@container (min-width: 1700px) {
  .dsh-invest-home-hotpage-list {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }

  .dsh-invest-home-hotpage-row:nth-child(3) {
    border-top: 0;
  }
}

@container (max-width: 380px) {
  .dsh-invest-home-hotrank-row {
    grid-template-columns: 22px minmax(0, 1fr) auto;
    column-gap: 8px;
  }

  .dsh-invest-home-hotrank-rank {
    width: 20px;
    height: 20px;
    font-size: 10.5px;
  }

  .dsh-invest-home-hotrank-name {
    font-size: 12.5px;
  }

  .dsh-invest-home-hotrank-pct {
    min-width: 56px;
  }

  .dsh-invest-home-hotpage-body {
    padding-inline: 12px;
  }

  .dsh-invest-home-hotpage-row,
  .dsh-invest-home-hotpage-skel-row {
    grid-template-columns: 26px minmax(0, 1fr) auto;
    column-gap: 8px;
  }

  .dsh-invest-home-hotpage-pct {
    min-width: 58px;
  }
}

@media (hover: hover) {
  .dsh-invest-home-hotrank-more:hover,
  .dsh-invest-home-hotpage-back:hover {
    background: var(--home-hover);
  }
}

@media (pointer: coarse) {
  .dsh-invest-home-card-state-action,
  .dsh-invest-home-hotrank-more,
  .dsh-invest-home-hotpage-back {
    min-height: 40px;
  }
}

/* 用户关了动效就不位移:翻页仍发生,只是没有 220ms 的过程。 */
@media (prefers-reduced-motion: reduce) {
  .dsh-invest-home-pager,
  .dsh-invest-home-pager-viewport {
    transition: none;
  }
}

/* ── 热榜(分类榜单) ─────────────────────────────────────────────── */
.dsh-invest-home-ranking {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  padding: 4px 0 20px;
  overflow: hidden;
}

.dsh-invest-home-ranking-cats {
  display: flex;
  gap: 4px;
  min-width: 0;
  max-width: 100%;
  margin-inline: auto;
  overflow-x: auto;
  padding: 2px 2px 6px;
  scrollbar-width: none;
}

.dsh-invest-home-ranking-cats > :first-child {
  margin-inline-start: auto;
}

.dsh-invest-home-ranking-cats > :last-child {
  margin-inline-end: auto;
}


.dsh-invest-home-ranking-cats-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.dsh-invest-home-ranking-cats-row .dsh-invest-home-ranking-cats {
  flex: 1 1 auto;
  min-width: 0;
  margin-inline: 0;
}

.dsh-invest-home-ranking-settings-button {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  margin-inline-start: auto;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 6px;
  color: var(--home-muted);
  background: transparent;
  cursor: pointer;
}

.dsh-invest-home-ranking-settings-button:hover {
  border-color: var(--home-border);
  color: var(--home-text);
  background: var(--home-hover);
}

.dsh-invest-home-ranking-settings-button:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--home-accent) 65%, transparent);
  outline-offset: 1px;
}

.dsh-invest-home-ranking-all-hidden {
  padding: 32px 12px;
  color: var(--home-muted);
  text-align: center;
}

 .dsh-invest-home-ranking-settings-dialog[role='dialog'] {
  background: var(--dsw-alias-bg-base, #fff) !important;
  box-shadow: 0 18px 48px rgba(0, 0, 0, 0.28);
}

.dsh-invest-home-ranking-settings-dialog .dsh-invest-home-ranking-settings {
  display: flex;
  flex-direction: column;
  gap: 10px;
  max-height: min(60vh, 520px);
  overflow: auto;
}

.dsh-invest-home-ranking-settings-group {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 6px;
  border: 1px solid color-mix(in srgb, var(--home-border) 70%, transparent);
  border-radius: 8px;
}

.dsh-invest-home-ranking-settings-head {
  display: flex;
  min-width: 0;
}

.dsh-invest-home-ranking-settings-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding-inline-start: 10px;
}

.dsh-invest-home-ranking-settings-switch {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  min-width: 0;
  padding: 5px 7px;
  border: 0;
  border-radius: 6px;
  color: var(--home-text);
  background: transparent;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.dsh-invest-home-ranking-settings-switch:hover {
  background: var(--home-hover);
}

.dsh-invest-home-ranking-settings-switch[aria-checked='false'] {
  color: var(--home-muted);
}

.dsh-invest-home-ranking-settings-switch::after {
  content: '—';
  flex: none;
  color: var(--home-muted);
  font-size: 11px;
}

.dsh-invest-home-ranking-settings-switch[aria-checked='true']::after {
  content: '✓';
  color: var(--home-accent);
}

.dsh-invest-home-ranking-settings-switch.is-category {
  font-weight: 600;
}

.dsh-invest-home-ranking-settings-switch-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-home-ranking-settings-foot {
  display: flex;
  justify-content: flex-end;
}

.dsh-invest-home-ranking-settings-done {
  padding: 5px 12px;
  border: 1px solid var(--home-border);
  border-radius: 6px;
  color: var(--home-text);
  background: var(--home-hover);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.dsh-invest-home-ranking-cats::-webkit-scrollbar {
  display: none;
}

.dsh-invest-home-ranking-cat {
  flex: none;
  padding: 5px 10px;
  border: 0;
  border-radius: 999px;
  color: var(--home-muted);
  background: transparent;
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
}

.dsh-invest-home-ranking-cat[aria-selected='true'] {
  color: var(--home-text);
  background: var(--home-hover);
}

.dsh-invest-home-ranking-catpanel[hidden] {
  display: none;
}

.dsh-invest-home-ranking-category {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.dsh-invest-home-ranking-chips {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 4px;
  padding: 0 2px;
}

.dsh-invest-home-ranking-chip {
  padding: 3px 9px;
  border: 1px solid var(--home-border);
  border-radius: 999px;
  color: var(--home-muted);
  background: transparent;
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}

.dsh-invest-home-ranking-chip[aria-pressed='true'] {
  border-color: color-mix(in srgb, var(--home-accent) 45%, var(--home-border));
  color: var(--home-accent);
  background: color-mix(in srgb, var(--home-accent) 10%, transparent);
}

.dsh-invest-home-ranking-panel-body {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.dsh-invest-home-ranking-table {
  display: flex;
  flex-direction: column;
}

.dsh-invest-home-ranking-head,
.dsh-invest-home-ranking-row {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  min-width: 0;
}

.dsh-invest-home-ranking-head {
  box-sizing: border-box;
  padding: 2px 4px 6px;
  color: var(--home-muted);
  font-size: 11px;
}

.dsh-invest-home-ranking-row {
  box-sizing: border-box;
  margin: 0;
  padding: 8px 4px;
  border: 0;
  border-top: 1px solid color-mix(in srgb, var(--home-border) 45%, transparent);
  border-radius: 6px;
  color: inherit;
  background: none;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.dsh-invest-home-ranking-row[data-static='true'] {
  cursor: default;
}

.dsh-invest-home-ranking-row:not([data-static='true']):hover {
  background: var(--home-hover);
}

.dsh-invest-home-ranking-list {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0;
  list-style: none;
}

.dsh-invest-home-ranking-list > li {
  margin: 0;
  padding: 0;
}

.dsh-invest-home-ranking-rank {
  flex: none;
  width: 24px;
  color: var(--home-muted);
  font-family: var(--home-mono);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.dsh-invest-home-ranking-rank[data-tier='top'] {
  color: var(--home-accent);
  font-weight: 600;
}

.dsh-invest-home-ranking-identity {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  gap: 1px;
  min-width: 0;
}

.dsh-invest-home-ranking-name-line {
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
}

.dsh-invest-home-ranking-name {
  overflow: hidden;
  color: var(--home-text);
  font-size: 13px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-home-ranking-code,
.dsh-invest-home-ranking-subtitle {
  overflow: hidden;
  color: var(--home-muted);
  font-family: var(--home-mono);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-invest-home-ranking-subtitle {
  max-width: 100%;
}

.dsh-invest-home-ranking-metric {
  flex: none;
  min-width: 54px;
  color: var(--home-text-soft);
  font-family: var(--home-mono);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  text-align: right;
  white-space: nowrap;
}

.dsh-invest-home-ranking-metric.is-up {
  color: var(--home-up);
}

.dsh-invest-home-ranking-metric.is-down {
  color: var(--home-down);
}

.dsh-invest-home-ranking-foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 8px 4px 0;
  color: var(--home-muted);
  font-size: 11px;
}

.dsh-invest-home-ranking-status.is-warn {
  color: var(--home-warn);
}

.dsh-invest-home-ranking-retry {
  padding: 0;
  border: 0;
  color: var(--home-accent);
  background: none;
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}

.dsh-invest-home-ranking-state,
.dsh-invest-home-ranking-empty {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 24px 6px;
  color: var(--home-muted);
  font-size: 12px;
}

.dsh-invest-home-ranking-sentinel {
  height: 1px;
}

.dsh-invest-home-ranking-skeleton {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 10px 4px;
}

.dsh-invest-home-ranking-loading {
  color: var(--home-muted);
  font-size: 12px;
}

.dsh-invest-home-ranking-skel-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.dsh-invest-home-ranking-skel {
  display: block;
  height: 10px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--home-text) 7%, transparent);
}

.dsh-invest-home-ranking-skel.is-rank {
  width: 18px;
  height: 18px;
  border-radius: 6px;
}

.dsh-invest-home-ranking-skel.is-name {
  flex: 1;
  width: 46%;
}

.dsh-invest-home-ranking-skel.is-metric {
  width: 52px;
}

@container (max-width: 720px) {
  .dsh-invest-home-ranking-metric[data-tier='tertiary'],
  .dsh-invest-home-ranking-head .dsh-invest-home-ranking-metric[data-tier='tertiary'] {
    display: none;
  }
}

@container (max-width: 520px) {
  .dsh-invest-home-ranking-metric[data-tier='secondary'],
  .dsh-invest-home-ranking-head .dsh-invest-home-ranking-metric[data-tier='secondary'] {
    display: none;
  }

  .dsh-invest-home-ranking-metric {
    min-width: 48px;
  }
}

/* ── 今天炒什么(首页卡片与详情) ───────────────────────────────────── */

.dsh-invest-home-today-summary-bar {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin: 0 0 2px;
  padding: 0 0 5px;
  border-bottom: 1px solid color-mix(in srgb, var(--home-border) 60%, transparent);
  color: var(--home-muted);
  font-size: 10px;
}

.dsh-invest-home-today-count {
  color: var(--home-text);
  font-weight: 500;
}

.dsh-invest-home-today-latest {
  margin-left: auto;
  font-variant-numeric: tabular-nums;
}

.dsh-invest-home-today-list {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0;
  list-style: none;
}

.dsh-invest-home-today-row {
  display: grid;
  grid-template-columns: 3.6em minmax(0, 1fr);
  gap: 7px;
  padding: 5px 0;
  border-bottom: 1px solid color-mix(in srgb, var(--home-border) 45%, transparent);
}

.dsh-invest-home-today-row:last-child {
  border-bottom: 0;
}

.dsh-invest-home-today-row[data-lead='true'] {
  padding: 3px 0 8px;
}

.dsh-invest-home-today-time {
  padding-top: 1px;
  color: var(--home-muted);
  font-family: var(--home-mono);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.dsh-invest-home-today-main {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.dsh-invest-home-today-title {
  margin: 0;
  color: var(--home-text);
  font-size: 12px;
  font-weight: 500;
  line-height: 1.45;
  overflow-wrap: anywhere;
}

.dsh-invest-home-today-row[data-lead='true'] .dsh-invest-home-today-title {
  font-size: 13.5px;
  font-weight: 600;
}

.dsh-invest-home-today-title a {
  color: inherit;
  text-decoration: none;
}

@media (hover: hover) {
  .dsh-invest-home-today-title a:hover {
    text-decoration: underline;
    text-underline-offset: 2px;
  }
}

.dsh-invest-home-today-summary {
  display: -webkit-box;
  margin: 0;
  overflow: hidden;
  color: var(--home-text-soft);
  font-size: 11.5px;
  line-height: 1.5;
  overflow-wrap: anywhere;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.dsh-invest-home-today-state {
  margin: 0;
  color: var(--home-muted);
  font-size: 12px;
}

.dsh-invest-home-today-detail-list {
  display: flex;
  flex-direction: column;
}

.dsh-invest-home-today-caption {
  margin: 0 0 6px;
  color: var(--home-muted);
  font-size: 11px;
}

.dsh-invest-home-today-detail-row {
  display: grid;
  grid-template-columns: 3.8em minmax(0, 1fr);
  gap: 10px;
  padding: 8px 0;
  border-bottom: 1px solid color-mix(in srgb, var(--home-border) 45%, transparent);
}

.dsh-invest-home-today-detail-row:last-child {
  border-bottom: 0;
}

.dsh-invest-home-today-detail-time {
  display: flex;
  flex-direction: column;
  gap: 1px;
  color: var(--home-muted);
  font-family: var(--home-mono);
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
  line-height: 1.35;
}

.dsh-invest-home-today-detail-clock {
  color: var(--home-text-soft);
}

.dsh-invest-home-today-detail-main {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

/* ── 引导(用创造模式加页面) ───────────────────────────────────── */
.dsh-invest-home-guide {
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 2px 0 24px;
}

.dsh-invest-home-guide-hero {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 14px;
  border: 1px solid var(--home-border);
  border-radius: 12px;
  background:
    radial-gradient(120% 90% at 100% 0%, color-mix(in srgb, var(--home-accent) 12%, transparent), transparent 60%),
    var(--home-card-bg);
}

.dsh-invest-home-guide-title {
  margin: 0;
  color: var(--home-text);
  font-size: 16px;
  font-weight: 500;
  line-height: 1.35;
}

.dsh-invest-home-guide-intro {
  margin: 0;
  color: var(--home-text-soft);
  font-size: 12.5px;
  line-height: 1.6;
}

.dsh-invest-home-guide-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.dsh-invest-home-guide-action {
  flex: 0 0 auto;
}

.dsh-invest-home-guide-hint {
  color: var(--home-muted);
  font-size: 11.5px;
  line-height: 1.5;
}

.dsh-invest-home-guide-status {
  color: var(--home-muted);
  font-size: 11.5px;
}

.dsh-invest-home-guide-status.is-failed {
  color: var(--home-warn);
  overflow-wrap: anywhere;
}

.dsh-invest-home-guide-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.dsh-invest-home-guide-section-head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px 10px;
}

.dsh-invest-home-guide-section-title {
  margin: 0;
  color: var(--home-text-soft);
  font-size: 12px;
  font-weight: 500;
  letter-spacing: 0.02em;
}

.dsh-invest-home-guide-steps {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.dsh-invest-home-guide-step {
  display: flex;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid var(--home-border);
  border-radius: 10px;
  background: var(--home-card-bg);
}

.dsh-invest-home-guide-step-index {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--home-accent) 16%, transparent);
  color: var(--home-accent);
  font-family: var(--home-mono);
  font-size: 11px;
  font-weight: 500;
}

.dsh-invest-home-guide-step-copy {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.dsh-invest-home-guide-step-title {
  color: var(--home-text);
  font-size: 13px;
  font-weight: 500;
}

.dsh-invest-home-guide-step-detail {
  color: var(--home-text-soft);
  font-size: 12px;
  line-height: 1.55;
}

.dsh-invest-home-guide-examples {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.dsh-invest-home-guide-example {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  border: 1px solid var(--home-border);
  border-radius: 10px;
  background: var(--home-card-bg);
}

.dsh-invest-home-guide-example-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
}

.dsh-invest-home-guide-example-title {
  margin: 0;
  color: var(--home-text);
  font-size: 13.5px;
  font-weight: 500;
}

.dsh-invest-home-guide-where {
  flex: none;
  padding: 1px 8px;
  border: 1px solid color-mix(in srgb, var(--home-accent) 40%, var(--home-border));
  border-radius: 999px;
  color: color-mix(in srgb, var(--home-accent) 80%, var(--home-text));
  font-size: 11px;
}

.dsh-invest-home-guide-example-summary {
  margin: 0;
  color: var(--home-text-soft);
  font-size: 12px;
  line-height: 1.55;
}

.dsh-invest-home-guide-prompt {
  margin: 0;
  padding: 10px 12px;
  border: 1px solid var(--home-border);
  border-radius: 8px;
  background: color-mix(in srgb, var(--home-text) 4%, transparent);
  color: var(--home-text-soft);
  font-family: var(--home-mono);
  font-size: 12px;
  line-height: 1.65;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.dsh-invest-home-guide-example-foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.dsh-invest-home-guide-note {
  margin: 0;
  padding: 0 2px;
  color: var(--home-muted);
  font-size: 11.5px;
  line-height: 1.6;
}

@container (max-width: 400px) {
  .dsh-invest-home-guide-hero {
    padding: 12px;
  }

  .dsh-invest-home-guide-actions {
    align-items: stretch;
  }

  .dsh-invest-home-guide-action {
    flex: 1 1 100%;
    width: 100%;
  }
}

@media (pointer: coarse) {
  .dsh-invest-home-guide-action {
    min-height: 40px;
  }
}

`;

/** 样式表元素的 id(重复挂载时按它去重)。 */
const STYLE_ID = 'dsh-invest-home-styles';

/**
 * 把样式表注入文档(幂等)。
 * @returns 本次是否真的注入了。
 */
export function ensureStyles(): boolean {
  if (typeof document === 'undefined') return false;
  if (document.getElementById(STYLE_ID) !== null) return false;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = HOME_CSS;
  document.head.appendChild(style);
  return true;
}
