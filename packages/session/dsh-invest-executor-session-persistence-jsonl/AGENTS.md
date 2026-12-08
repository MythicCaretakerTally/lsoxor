# AGENTS.md — dsh-invest-executor-session-persistence-jsonl

executor session 的唯一落盘实现：一目录一会话，`session.jsonl`（header 第一行）+ `session.lock`；上游是 format 与 persistence 两个接缝，下游是核心 `dsh-invest` 的 host 侧交易服务。

## 边界

- 只依赖 `dsh-invest-executor-session-format`（值导入两个 parser）、`dsh-invest-executor-session-persistence`（接口 + `PersistenceError` + summary 类型）和 Node 内置（`node:fs/promises`、`node:path`、`node:os`、`node:crypto`）。不要 import `dsh-invest` 核心、React、projection、provider——核心已反过来 import 本包（`packages/dsh-invest/src/index.ts`），反向依赖就是环。
- 事件 `type` / `data` 的合法性归 format 包。这里只解析信封并断言 `seq` 连续；不要加 `assertExecutorEvent`——guard 变严会让已有日志读不出来，这是本包刻意的非对称。
- 本包拥有：路径布局与转义、锁、实体化与 fsync、撕裂尾部修复、只读 `list()` 扫描。它不拥有：事件 schema、接口与错误码、投影、root 的取值。除 `session.jsonl` 与 `session.lock` 外没有第三个产物：标题是 `title/title` 事件，统计是投影。
- `create(header)` 里的 format 错误原样抛出（`SessionFormatError`），其它失败才折成 `PersistenceError`。把 `SessionPathError` 折成 `io` 只发生在 backend 的四个方法里；`paths.ts` 的辅助函数直接调时就应该抛 `SessionPathError`。

## 不变量

- header 只写一次、只占第一行；`create()` 与 `append([])` 不落字节，未实体化的 `close()` 不能留下 `session.jsonl`。实体化只由首次非空 `append` 或 `flush` 触发。
- `append` 必须先整批校验 `seq` 再开文件；不连续抛 `duplicate`，文件与 `tail` 都不变，后续连续批次仍要能成功。失败回滚用写入前的 `sizeBefore`：为 `0` 时 `unlink`，否则 `truncate` 回去——写反会留下半截行。
- `append` / `flush` 在 resolve 前 `fsync`。`flush` 兼作屏障与实体化（只有 header 的会话）；`flush` 失败后 writer 必须还能重试。
- `open` 在持锁期间把撕裂尾部截到 `loaded.validBytes`；`open` 的任何失败路径都必须释放刚拿到的锁，不能把会话留成 locked。
- 撕裂尾部的唯一判据是「最后一行没有 `\n`」。中间行损坏、最后一行完整但非法、`seq` 缺口都是 `io`；不要为了「多读几条」放宽成跳行。
- 锁是 `open(path, 'wx')` 创建的**真实文件**，不是 `flock` / 命名信号量（spec §09.1 描述的锁实现与这里不同，以本包源码与测试为准）。回收条件必须同时满足：同 host、记录可解析、pid 是正整数且已死；否则 `duplicate`，绝不删无法归属的锁。`release()` 只在 token 匹配时 `unlink`，并且幂等。
- 路径：root 必须绝对；id 空串或含 `/`、`\`、NUL、`..` 子串一律拒（`a..b` 也拒，不是只拒 `..` 段）；编码只走 `encodePathSegment`，因为 `list()` 用 `decodeURIComponent` 反解目录名，换编码器两边会同时坏。布局是扁平的 `<root>/<encoded id>`：root 已是工作区级，不再有按 cwd 分组的 `--<project>--` / `_no-cwd` 层；解析结果必须落在 `resolve(root) + sep` 之下。
- 读路径不拿锁、不建目录、不建文件。`list()` 必须跳过未实体化会话，坏会话只报 `unreadable-session` 并继续；一个坏会话让整次列表失败是不可接受的退化。
- `read()` 返回 `structuredClone` 过的数组；去掉克隆会让调用方改到缓存/后续读的结果。
- `onWarning` 是非致命诊断端口，不是失败通道：该失败的地方仍旧 `throw` 或跳过，不要「发个 warning 然后返回半份数据」。

## 改动判据

- 要加事件类型或更严的载荷校验：去 format 包。要加第五个错误码、改 `ExecutorSessionPersistence` / `ExecutorSessionWriter` 成员：去 persistence 包，并同步内存 backend 与契约套件。
- 压缩、目录 fsync、索引：属于本包的合法扩展；运行期不截断，归档时才可以。
- `src/index.ts` 用 `export *` 把 paths / lock / jsonl 的实现细节也变成了公共面，核心按包名消费。测试直接 import `../src/*.ts`，搬文件会连带改测试，别只为「整理」移动。
- 契约套件（`dsh-invest-executor-session-persistence/testing`）是准入门槛：失败要修 backend，不许改套件或内存实现来迁就。`tests/jsonl.spec.ts` 覆盖契约钉不住的 I/O 失败与恢复，别删其中的反例（尤其「失败 append 后仍能成功」与「open 截断撕裂尾部」）。
- 性能/语义上想改 `list()`（例如加缓存或索引）：它是只读扫描且不拿锁，任何缓存都必须证明不会把未实体化会话或坏会话变成可见会话。

## 验证

```bash
pnpm --filter dsh-invest-executor-session-persistence-jsonl exec tsc --noEmit -p tsconfig.json
pnpm --filter dsh-invest-executor-session-persistence-jsonl exec tsc --noEmit -p tsconfig.tests.json
pnpm --filter dsh-invest-executor-session-persistence-jsonl exec vitest run
```

改动涉及公共导出时，另在核心包里确认 `packages/dsh-invest` 的类型检查仍通过（它按包名 import 本包）。

## 相关文档

- spec：`docs/invest/next.html` §10.3（写路径）
- 上游接口：[`../dsh-invest-executor-session-persistence`](../dsh-invest-executor-session-persistence)
- 上游格式：[`../dsh-invest-executor-session-format`](../dsh-invest-executor-session-format)
- 相邻包：[`../dsh-invest-executor-session`](../dsh-invest-executor-session)、[`../dsh-invest-executor-session-projection`](../dsh-invest-executor-session-projection)
- 调用方：`packages/dsh-invest/src/index.ts`（host 交易服务）
