# dsh-invest-canvas

> 设计稿:`docs/canvas/index.html` —— 模型、卡片契约、动作表、选型与交互细节。

投资逻辑画布:把「看什么、怎么摆、什么条件下提醒你」摆成一张自己的图,而不是又一个行情页。

## 安装(预发布通道)

本包是**独立的实验包**,只发 `next`,不随 `dsh-invest-workbench` 一起安装:

```bash
dsh plugin --profile web add dsh-invest-canvas@next
```

开发时按目录 link 安装:`dsh plugin --profile web add <repo>/packages/dsh-invest-canvas`。

- **多张画布**:一张画布一个目录,`<workspace>/.dsh/invest/canvas/<slug>/layout.json`;
  新建 / 命名 / 切换 / 删除,重启可恢复。
- **自由卡片**:拖拽、网格吸附、对齐辅助线(吸附可关)、最小尺寸、层叠、启停。
- **因果连线**:卡片之间带箭头的有向边,可选中、可断线;删卡连带删线。
- **每张卡自己声明订阅**:`id + scene + params`,场景由宿主解析成实际 dataset;卡片里
  不写死数据源。
- **扩展点**:`dsh-invest-canvas.types` 注册卡片类型(同 id 取 priority 最小者),
  `dsh-invest-canvas.agents` 给「自定义卡」提供任意渲染。
- **窄屏**:画布仍可平移/缩放,点卡片全屏只读;编辑留桌面。
- **agent 等价**:`canvas.*` 动作注册进 `investActions`,经唯一的 `invest_action` 暴露。

## 对下游插件的接口

```ts
import type { CanvasCardProps, CanvasCardTypeComponent } from 'dsh-invest-canvas/client/service';

const MyCard: CanvasCardTypeComponent = Object.assign(function MyCard(props: CanvasCardProps) {
  return createElement('div', null, JSON.stringify(props.card.config));
}, {
  cardType: { label: { zh: '我的卡', en: 'My card' }, order: 100 },
});

ctx.slots.inject('dsh-invest-canvas.types', () => ctx.slots.register(
  { name: 'dsh-invest-canvas.types', id: 'my-card', order: 100, priority: -1 },
  MyCard,
));
```

只 `import type`,不要 value-import 本包(`client/service` 没有任何值导出)。

## 开发

```bash
pnpm --filter dsh-invest-canvas run build
pnpm --filter dsh-invest-canvas exec vitest run
```
