# AGENTS.md — dsh-invest-executor-session-title

executor session 标题的纯函数层：派生、折叠、写入计划。它没有运行期状态，也不做 IO。行为与公共出口见 [README](./README.md)，这一节只写改代码时会踩的坑。

## 边界

- 只依赖 `dsh-invest-executor-session-format`（唯一 `dependencies`），且只用 `import type`。不要 import persistence / projection / session / api / host / React / Node 内置；不要加时钟、随机数、网络或 LLM —— 标题必须是 header 的纯函数。
- `title/title` 事件由 session writer 追加，本包只产出不带 `seq` / `time` 的 pending 事件。不要在这里补序号：序号属于 writer 的单调计数。
- 公共出口只从 `src/index.ts` 增加，`exports` 只留 `"."`。下游按包名 import，`src/title.ts` 不是公共 API。
- manifest 与 tsconfig 的形状被 `packages/dsh-invest/tests/host/executor-workspace-layout.spec.ts` 钉住（`private: true`、`0.1.0`、`exports['.']` 指向 `./src/index.ts`、`test` / `typecheck` 两个脚本、`tsconfig.json` 的 `include` 恰为 `['src/**/*.ts']`、`tsconfig.tests.json` 含 `tests/**/*.ts` 与 `vitest.config.ts`）。不要在包内加子路径导出或第三个 tsconfig。

## 不变量

- **`derive` 跑在 manual 判断之前**。`planTitleWrite` 先算 `derived`，再检查 `current.source === 'manual'`；因此 header 组合为空时，即使日志里已有手工标题，也会抛 `missing-executors`。这条没有任何用例钉住。想改成「手工标题短路」是行为变更，必须同时补 `tests/title-replay.spec.ts` 的用例。
- **去重键是 `pluginId/kind`**，`executorId` / `accountId` / `venue` 都不参与。改去重键会直接改变标签集合，进而改变派生文本：已存在的会话重开时会因为「文本不等」而追加一条新的自动标题，事件条数因此变化。
- **`mode` 的三分支不能压成两分支**：`hasPaper && hasLive → mixed`，然后才是 `hasLive ? live : paper`。空 `executors` 走不到这里（先抛 `missing-executors`）；若将来放宽空组合，`mode` 会静默变成 `paper`。
- **`suffix.length >= MAX_TITLE_LENGTH` 这条分支没有被现有用例覆盖**（测试里的 suffix 只有 39 字符）。它返回 `suffix.slice(3)`，丢掉前导 ` · `，整行仍可能超过 80。任何「标题一定 ≤ 80」的断言在多 label 组合上都会失败。
- **`titleReducer` 对 `source` 故意宽松**：只判定 `'manual'`，其余一律折叠成 `'auto'`，不抛错；严格拒绝非法 source 是格式层 `assertTitleEvent` 的职责。把它改成抛错是行为变更，而现有用例只覆盖 `'manual'` 与缺省两种情况。
- **错误码没有用例钉住**。测试只断言 `toThrow(TitleError)`，不看 `code` 与 `message` 前缀。`missing-executors` / `invalid-title` 这两个 code 是日志分流与 spec 措辞的依据，改它属于公共契约变更，要同步补断言。
- **`missing-executors` 与格式层撞名**：`SessionFormatError` 也有同名 code（`compose.executors` 不在 1..64 时抛）。调用方要区分「格式层拒了 header」与「本包拿到空组合」，只能看 `name` 或 `instanceof`，不能只看 `code`。
- **`append` 的拒绝原样上抛**：没有 try/catch、没有重试、没有「先记状态再写」。`appendSessionTitle` 返回的文本只在 append resolve 之后才有效。
- **去重没有内部状态**。调用方必须把刚追加的事件喂回 `events`，否则下一次调用会再追加一条。不要为了「省事」在模块里加缓存或单例：那是共享状态，会把两个会话串在一起。

## 改动判据

- 标题文案、格式、截断、去重、手工优先级 → 本包。
- header 形状、`title/title` 的事件名或 payload 键 → `packages/session/dsh-invest-executor-session-format`，并同步 spec 与 53 条事件清单。
- 写日志、`seq`、flush、锁 → `packages/session/dsh-invest-executor-session-persistence-jsonl`；创建会话时写第一条标题的接线 → session / persistence 的创建路径，不在本包。
- 会话列表 / wire 里的标题字段 → api 的 view model；本包不新增「读取整份会话」的能力。
- 想接 LLM 生成标题：不属于本包。spec §10.1 明确不用 `dsh-session-title-llm`，executor 标题由 header 确定性给出。
- 改公共出口前先 grep 消费点：当前只有 `packages/api/dsh-invest-executor-api/src/source.ts` 的 `foldTitle` 用 `latestTitle`。

## 验证

```bash
pnpm --filter dsh-invest-executor-session-title exec tsc --noEmit -p tsconfig.json
pnpm --filter dsh-invest-executor-session-title exec tsc --noEmit -p tsconfig.tests.json
pnpm --filter dsh-invest-executor-session-title exec vitest run
```

- 基线是 4 个 spec / 18 条用例全绿。三条命令都在仓库根跑；不要在根目录 `npx vitest`（pnpm isolated linker 下根看不到本包的 vitest）。
- 断言行为：`toThrow(TitleError)` 或 `toThrow('missing-executors')`、返回文本/对象。本包不写 `console`，不要去 spy 它。
- 动派生规则就在 `tests/title.spec.ts` 补一行矩阵；动状态转移就补 `tests/title-replay.spec.ts` 里 plan 那张五行表的一行（none / auto-equal / auto-diff / manual-equal / manual-diff），否则手工优先级会静默漂移。
- `suffix >= 80` 与 `source` 宽松折叠目前没有用例；改这两处必须顺手补。

## 相关文档

- spec：`docs/invest/index.html` §08（8.1 header 不含 title；8.2 `title/*` 行）与 §13.1
- plan：[`2026-11-21-invest-executor-06-session-title.md`](../../../docs/superpowers/plans/2026-11-21-invest-executor-06-session-title.md)
- 相邻包：`../dsh-invest-executor-session-format`（header / 事件类型 / `assertTitleEvent`）、`../dsh-invest-executor-session`（会话句柄）、`../dsh-invest-executor-session-persistence`（写日志 seam）、`../../api/dsh-invest-executor-api`（`foldTitle` 消费 `latestTitle`）


---

📡 free trading signals — daily picks → [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
