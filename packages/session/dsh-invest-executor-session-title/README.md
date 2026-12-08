# dsh-invest-executor-session-title

[English](README.en.md) | 中文

executor session 的标题层：标题是 log-only 的 `title/title` 事件，由不可变 header 确定性派生，只在文本变化时追加；header 里没有 title 字段，也没有 per-session 的 sidecar 文件。

## 职责

它拥有三件事。

第一是**派生**：`deriveExecutorSessionTitle(header, options?)` 把 header 的组合读成一行
`<strategy> · <labels> · <mode>`。`strategy` 取 `options.strategyName`（必须是非空字符串），
否则用 `DEFAULT_TITLE_STRATEGY`（`'执行会话'`）；`labels` 是每个 executor 的
`pluginId/kind`，按 `header.compose.executors` 的顺序、按精确 label 去重（首次出现胜出）；
`mode` 的取法是「全 paper → `paper`，全 live → `live`，两者都有 → `mixed`」。派生是纯函数：
不读时钟、不走网络、不调 LLM，也不把 `strategyName` 写回 header —— 同一份 header 永远给出同一行。

第二是**折叠**：`titleReducer` / `latestTitle` 从事件流里取最新一条 `title/title`。不是
`title/title` 的事件按引用原样返回（不复制、不报错），所以整份日志可以一次喂进去。

第三是**写入计划**：`titleEventIfChanged` / `planTitleWrite` 比较「派生出来的文本」与「当前状态」，
返回一条待追加的 `title/title` 事件或 `undefined`；`appendSessionTitle` 是唯一的便捷 seam，
它把计划交给调用方注入的 `append` 回调，自己不做任何 IO。

它不拥有这些：不解析 header（`parseExecutorSessionHeader`、`compose.executors` 的数量与唯一性
校验都在 `dsh-invest-executor-session-format`）、不写日志也不补 `seq` / `time`（那是 session
writer 的事）、不持久化、不做投影、不判断一条事件是否属于当前 session。手工标题怎么落库、
账户与 venue 要不要展示、什么时候该刷新标题，都由调用方决定。

失败时怎样：唯一的错误类是 `TitleError`（`name === 'TitleError'`），`message` 以 `code` 开头，
`code` 只有两个值 —— `missing-executors`（header 组合为空，fail closed，不返回半截标题）与
`invalid-title`（`title/title` 的 `data` 不是对象，或 `text` 不是字符串）。`append` 回调的拒绝
原样向上抛，本包不重试、不吞异常。

## 在依赖图中的位置

| 方向 | 包 | 说明 |
|---|---|---|
| 上游 | `dsh-invest-executor-session-format` | 唯一的 `dependencies`；只用 `import type` 取 `ExecutorEvent` 与 `ExecutorSessionHeader`，没有运行期 import |
| 下游 | `dsh-invest-executor-api` | `src/source.ts` 的 `foldTitle` 调 `latestTitle(events)?.text ?? ''` |
| 无源码边 | 核心 `dsh-invest` | `package.json` 的 `devDependencies` 声明了它（14 包的构建装配），`src` 没有 import |

三条 import 规则：下游一律按包名 import；`exports` 只声明 `"."`，不要 deep import
`src/title.ts`；本包不 import persistence、projection、session、api、host、React 或 Node 内置。

## 公共出口

### 常量与错误

```ts
export const DEFAULT_TITLE_STRATEGY = '执行会话';
export const MAX_TITLE_LENGTH = 80;

export class TitleError extends Error {
  readonly code: 'missing-executors' | 'invalid-title';

  constructor(code: 'missing-executors' | 'invalid-title', detail: string);
}
```

### 派生

```ts
export function deriveExecutorSessionTitle(
  header: ExecutorSessionHeader,
  options: { strategyName?: string } = {},
): string;
```

### 状态与折叠

```ts
export type TitleSource = 'auto' | 'manual';

export interface TitleState {
  readonly text: string;
  readonly source: TitleSource;
}

export type PendingTitleEvent = Omit<ExecutorEvent, 'seq' | 'time'>;

export function titleReducer(state: TitleState, event: ExecutorEvent): TitleState;
export function titleReducer(state: TitleState | undefined, event: ExecutorEvent): TitleState | undefined;

export function latestTitle(events: readonly ExecutorEvent[]): TitleState | undefined;
```

### 写入计划

```ts
export function titleEventIfChanged(
  previous: TitleState | undefined,
  nextText: string,
  source: TitleSource = 'auto',
): PendingTitleEvent | undefined;

export function planTitleWrite(
  header: ExecutorSessionHeader,
  options: { strategyName?: string } | undefined,
  events: readonly ExecutorEvent[],
): PendingTitleEvent | undefined;

export async function appendSessionTitle(options: {
  header: ExecutorSessionHeader;
  events: readonly ExecutorEvent[];
  append: (event: PendingTitleEvent) => Promise<void>;
  strategyName?: string;
}): Promise<string | undefined>;
```

`PendingTitleEvent` 只有 `type` 与 `data`（以及可选的 `ignorable`）；`seq` / `time` 由 session
writer 补，本包不碰序号。

## 使用

下面这段取自 `tests/title-writer.spec.ts`，把 header 展开成测试 fixture 的形状；两次调用共用同一份
`events`，所以能看出「第二次不再追加」：

```ts
import type { ExecutorEvent, ExecutorSessionHeader } from 'dsh-invest-executor-session-format';
import { appendSessionTitle, type PendingTitleEvent } from 'dsh-invest-executor-session-title';

const header: ExecutorSessionHeader = {
  type: 'executor-session',
  version: 1,
  executorSessionId: 'es_1',
  createdAt: 1_760_000_000_000,
  origin: 'agent',
  clock: { schedule: { kind: 'every', everyMs: 60_000 } },
  compose: {
    executors: [{
      executorId: 'paper:binance:linear-usdt',
      pluginId: 'binance',
      kind: 'perp',
      mode: 'paper',
      accountId: 'a1',
      venue: 'binance',
      accountRef: 'vault:paper',
    }],
  },
  risk: { mode: 'human-approval', limits: {} },
};

const events: ExecutorEvent[] = [];
const appended: PendingTitleEvent[] = [];
const append = async (event: PendingTitleEvent): Promise<void> => {
  appended.push(event);
  events.push({ ...event, seq: events.length + 1, time: events.length + 1 });
};

await appendSessionTitle({ header, events, append });
// '执行会话 · binance/perp · paper'；appended 一条

await appendSessionTitle({ header, events, append });
// 仍是 '执行会话 · binance/perp · paper'；appended 仍是一条
```

重放一个已有会话不需要派生，直接读最新事件：

```ts
import { latestTitle } from 'dsh-invest-executor-session-title';

latestTitle(events); // { text: '执行会话 · binance/perp · paper', source: 'auto' }
latestTitle([]);     // undefined
```

## 不变量

- **同一 header 永远得到同一标题**。派生里没有时钟、随机数、网络或缓存；`header.clock` 与
  `createdAt` 不参与，`accountId` / `venue` / `accountRef` 也不参与。多加一个输入就是改标题语义。
- **paper 与 live 混合必须叫 `mixed`**，不能落成 `paper` 或 `live`：这条由「两个布尔量」的取法
  保证，不是靠 label 文本里有没有 `binance` 之类的字样。
- **派生只读 `header.compose.executors`**，绝不修改 header，也不把 `strategyName` 写进去。
- **标题只追加**。`titleEventIfChanged` / `planTitleWrite` 产出的是「待追加事件」，没有删除、重写或
  就地修改历史事件的入口；要换标题就再追加一条。
- **手工标题永不被自动派生覆盖**：`current.source === 'manual'` 时 `planTitleWrite` 一律返回
  `undefined`。注意 `derive` 在 manual 分支之前执行，所以空组合会先抛 `missing-executors`
  —— 手工标题挡不住这次 fail closed。
- **文本相等就不追加**，比较是精确字符串：不去空白、不 trim、不做 Unicode 归一化。`'组合 '` 与
  `'组合'` 是两个不同的标题。
- **80 字符上限只压 `strategy` 段**。labels 与 mode 从不截断；发生截断时保留 `budget - 1` 个字符
  再补 `…`，所以截断后的 strategy 段恰好占满 budget。当 ` · labels · mode` 后缀本身就 ≥ 80 时，
  返回 `suffix.slice(3)`（去掉前导 ` · `），此时整行仍可能超过 80。
- **`titleReducer` 只认 `title/title`**：其他类型按引用返回输入状态；`title/title` 的 `data` 必须是
  普通对象且 `text` 是字符串，否则抛 `invalid-title`；`source` 不是 `'manual'` 的一律折叠成
  `'auto'`（宽松），非法 source 由格式层的 `assertTitleEvent` 拒绝。
- **去重靠调用方把新事件喂回来**：`appendSessionTitle` / `planTitleWrite` 没有内部状态，也不读日志。
  追加后如果把事件丢了，下一次调用会再追加一条。
- **没有标题文件、没有 header 字段**：正文只有 `title/title` 事件这一个出处（spec §08.1 的 header
  明确不含 title）。

## 已知限制与后续

- **写入侧还没有运行期调用方**。当前仓库里只有 `dsh-invest-executor-api` 的 `foldTitle` 消费
  `latestTitle`；`deriveExecutorSessionTitle` / `planTitleWrite` / `appendSessionTitle` 尚未接到
  会话创建路径。创建会话时写第一条标题的接线属于 session / persistence 一侧。
- **去重键是 `pluginId/kind`，不是完整 executor**。同一 plugin/kind 的两个不同账户（甚至不同
  venue 或不同 `executorId`）只产生一个 label，`mode` 仍然按全部 executor 求混合；所以账户与
  venue 不会出现在标题里，两个「同机器、不同账户」的会话标题相同。
- **长度按 UTF-16 code unit 计**（`String#length`），截断用 `slice`。策略名含代理对（例如 emoji）
  时，预算边界可能落在代理对中间，切出半个字符。
- **手工标题不受 80 限制**。`titleReducer` 不裁剪 `text`，80 只约束自动派生出来的那一行。
- **没有 LLM、没有异步摘要**。标题只能是 header 的纯函数，或调用方显式给的手工文本。

## 开发

```bash
pnpm --filter dsh-invest-executor-session-title exec tsc --noEmit -p tsconfig.json
pnpm --filter dsh-invest-executor-session-title exec tsc --noEmit -p tsconfig.tests.json
pnpm --filter dsh-invest-executor-session-title exec vitest run
```

- spec：`docs/invest/index.html` §08（8.1 header 不含 title；8.2 `title/*` 行）与 §13.1
- plan：[`2026-11-21-invest-executor-06-session-title.md`](../../../docs/superpowers/plans/2026-11-21-invest-executor-06-session-title.md)
- 相邻包：`dsh-invest-executor-session-format`（[目录](../dsh-invest-executor-session-format)）、
  `dsh-invest-executor-session`（[目录](../dsh-invest-executor-session)）、
  `dsh-invest-executor-api`（[目录](../../api/dsh-invest-executor-api)）
