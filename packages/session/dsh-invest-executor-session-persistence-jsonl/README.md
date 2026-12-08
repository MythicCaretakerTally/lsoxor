# dsh-invest-executor-session-persistence-jsonl

executor session 的唯一落盘实现：一目录一会话，`session.jsonl`（header 第一行）+ `session.lock`。

## 目录与文件

```
<root>/<encoded sessionId>/
  session.jsonl   header 第一行，之后每行一条事件
  session.lock    跨进程独占（真实文件，非 flock）
```

`<root>` 就是工作区自己的 executor-session 目录，所以没有项目分组层。root 必须是绝对路径；id 先拒绝空串与含 `/`、`\`、NUL、`..` 的值，再经 `encodeURIComponent` 变成单个路径段。

## 公共出口

```ts
export function createJsonlExecutorSessionPersistence(options: {
  readonly root: string;
  readonly onWarning?: (warning: ExecutorSessionWarning) => void;
}): ExecutorSessionPersistence;

export function sessionDirectory(root: string, sessionId: string): string;
export function sessionFile(directory: string): string; // session.jsonl
export function acquireSessionLock(directory: string): Promise<SessionLock>;
```

`ExecutorSessionPersistence` / `ExecutorSessionWriter` 来自 `dsh-invest-executor-session-persistence`。

- `create(header)` 只建目录与锁；首个非空 `append` 或 `flush` 才落 header。
- `open(id)` 拿锁、读全量、截掉撕裂尾部。
- `list()` 扫描 root：跳过未实体化会话，坏会话发 `unreadable-session` 后继续。
- `read(id)` 返回 `structuredClone` 过的事件；`readHeader(id)` 用 `undefined` 表示「没有这条」。

## 不变量

- **header 是不可变的第一行**。只在首次实体化时写入；`create()` 与 `append([])` 一个字节都不落。
- **`append` 先整批校验 `seq` 再写**。不连续抛 `duplicate`，文件与内存尾号都不变，后续连续批次仍要能成功。失败回滚用写入前的 `sizeBefore`：为 `0` 时 `unlink`，否则 `truncate`。
- **`append` / `flush` 在 resolve 前 `fsync`**。`flush` 兼作屏障与实体化；失败后 writer 仍能重试。
- **撕裂尾部只丢最后一行**。判据只有「文件不以 `\n` 结束」；中间行损坏、最后一行完整但非法、`seq` 缺口都是 `io`，绝不跳过坏行继续读。`open` 在持锁期间把文件截到 `validBytes`。
- **读不拿锁**。`read()` / `list()` 不创建 writer、不建目录、不建文件。
- **一个目录一份日志**。文件名固定 `session.jsonl`；`create()` 在文件已存在时抛 `duplicate`，不覆盖。
- **锁是真实文件**。`open(path, 'wx')` 创建；陈旧锁只在本机、记录可解析、pid 已死的条件下回收一次；损坏或来自外部主机的锁一直挡住 `duplicate` —— 绝不删无法归属的锁。
- **`read()` 返回副本**。事件经 `structuredClone` 返回，改返回值不影响下一次读。

## 已知限制

- **没有 rollover / compaction**：运行期不截断日志；归档与压缩属于后续工具。
- **锁不是 `flock` 或 Windows 命名信号量**：它是 `session.lock` 文件，所以「已 create、尚未实体化」的会话在磁盘上仍有这一把锁（`close` 后消失）。
- **目录项没有 fsync**：`append` / `flush` 同步文件内容，不含父目录；新文件名的持久性交给文件系统。
- **`list()` 是 O(总字节数)**：为算 `lastSeq` 它读完整份日志，没有索引。

## 测试

```bash
pnpm --filter dsh-invest-executor-session-persistence-jsonl exec vitest run
```
