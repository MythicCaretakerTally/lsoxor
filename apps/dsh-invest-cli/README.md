# dsh-invest-cli

**`dsh-invest` 命令行**：连上正在运行的 DSH 宿主（没有就自己起一个），把宿主的
**动作注册表**投影成命令。

它不是另一套能力面：装了什么子插件，`list` 里就多哪几条命令；CLI 只认
`GET /actions` 与 `POST /actions/<name>` 这两条路由。

- 零运行期依赖（只用 Node 内置模块）；对核心 `dsh-invest` 只有**类型**依赖。
- 一次调用一次结果，没有流式/订阅。
- 只投影 `side: 'host'` 的动作：客户端动作要那一页在前台，CLI 没有页面。

## 三种用法

| 谁 | 怎么用 |
|---|---|
| **人**在终端 | `dsh-invest list` / `dsh-invest bars BTCUSDT 1m --limit 120` / `dsh-invest doctor` |
| **Agent** 在会话里通过 shell | 环境里已有 `DSH_SESSION_ID`，Executor Session 归属与 live 审批跟着会话走 |
| **没有 DSH 在跑的机器**上的定时脚本与 CI | 第一条命令自己起宿主（`--keep` 可留着），用完退出码分类 |

## 发现顺序

按顺序试，第一个成功的赢（spec §4）：

1. `--url`（配 `--token`）——「我知道它在哪」。
2. `DSH_INVEST_URL` / `DSH_INVEST_TOKEN` —— 人与 CI 用；模型 shell 里这两个会被剥掉。
3. `--endpoint <file>` —— 一份指定的端点记录。
4. `$DSH_HOME/invest/hosts/*.json` —— 桌面 App 与 `dsh web` 可能同时在跑。
   先按 `workspace` 匹配、再按 `startedAt` 倒序，逐条 `GET /actions` 探测（500ms 超时）。
   匹配是**排序偏好**不是过滤：桌面 App 记录里的 workspace 常常是 App 自己的 cwd。
5. `DSH_WEB_URL` 有响应 → 有宿主但没有端点记录（版本太旧）→ **不 spawn**，退出 7。
6. `$DSH_HOME/invest/lake/.writer.lock` 或 `<workspace>/.dsh/invest/lake/.writer.lock`
   里有一个活着的写者 → **不 spawn**，退出 7：这台机器上已经有一个宿主在写这个湖。
7. spawn：`dsh <profile> --no-open --port 0`，`DSH_INVEST_WORKSPACE` 指向本次工作区，
   等 `hosts/<pid>.json` 出现（`--start-timeout`，默认 30s）。`--no-spawn` 时跳过。

`--profile` 缺省 `web`；`desktop` 被拒绝（那条由 Electron 应用独占管理）。

## 命令

| 命令 | 连宿主 | 允许 spawn | 作用 |
|---|---|---|---|
| `dsh-invest` / `dsh-invest list [--group <组>]` | 是 | 是 | 按组列出可用动作；`--json` 打原始 manifest |
| `dsh-invest help [组 [子命令]]` | 是 | **否** | 单个动作的完整说明：参数、返回形状、示例、失败码、联动 |
| `dsh-invest <组> <子命令> [--开关]` | 是 | 是 | 等价于 `call <组>.<子命令>` |
| `dsh-invest call <name> --args '<json>'` | 是 | 是 | 逃生门：任何宿主动作，含没有干净投影的 |
| `dsh-invest doctor` | 是 | 是 | mode / origin / workspace / lake / actions / plugins / session / token |
| `dsh-invest version` | **否** | 否 | 打印 CLI 版本 |
| `dsh-invest --help` / `-h` | **否** | 否 | 静态用法 |

命令面就是投影规则：动作名在**第一个** `.` 处切开，左边是组，右边原样是子命令。
`me.schedule.event-alert.list` 的命令就是 `dsh-invest me schedule.event-alert.list`；没有 `.` 的动作只能走 `call`。

`help` **从不 spawn**：打印帮助不该拿一把湖写锁。没有宿主时它只回一句「先跑 `list`」并退出 5。
带 `--help` 的动作命令（`dsh-invest executor create --help`）走同一条「不 spawn」的路。

帮助是动作自描述面的投影，不是手写文档：`class` / `displayAt` 只在动作声明时出现；
`returns` 展开一层字段（名字、类型、枚举、说明）；`examples` 每条是一份可直接喂给
`--args` 的参数 JSON；`errors` 与 `links` 来自动作自己声明的失败码与联动。

参数来自动作的 `args` schema（`camelCase` → `--kebab-case`）；`required`、`enum`、
`boolean`（`--flag` / `--no-flag` / `--flag=false`）、`array`、`object`（内联 JSON 或 `@file`）
都在本地校验，缺了/错了就不发请求。**保留名**（`json` / `url` / `token` / `workspace` /
`profile` / `timeout` / `endpoint` / `keep` / `no-spawn` / `quiet` / `verbose` / `help` /
`args` / `session-id`）与 `sessionId` 只能走 `--args` 传 —— 帮助里也按这个形状印。
`--args` 与逐字段开关互斥。

`sessionId` **没有命令行开关**：会话身份只从 `DSH_SESSION_ID` 来（能被指定就等于能被冒充）。

## 输出与退出码

stdout 只放结果；进度、警告与 `--keep` 的提示一律 stderr。默认文本，`--json` 切换成
「结果本身」的 JSON（不套信封）；失败时 stdout 为空，stderr 一行人话，`--json` 时是
`{ok:false, code, message, retryable}`。`--fields a,b,c` 只裁顶层字段。

| 码 | 含义 |
|---|---|
| 0 | 成功 |
| 1 | CLI 自己的未预期错误（不是动作失败） |
| 2 | 用法/参数错 |
| 3 | 被拒绝，或需要人 |
| 4 | 超时，状态未知（**不是**失败：同一个幂等键可以重发） |
| 5 | 连不上宿主 / 起不来 / 上游暂时取不到 |
| 6 | 令牌不对 |
| 7 | 契约版本不兼容 / 宿主太旧 / 有认不出的宿主在写湖 |
| 8 | 没有这个动作，或这个部署没实现 |
| 9 | 冲突，要重读 |

业务拒绝（顶层 `ok:true`、结果里是 `{ok:false, code}`）不会被当成成功：`bad-args` → 2、
`order-unknown` → 4、其余 → 3；`--json` 仍原样打印那个对象。

## `--keep`

自起的宿主默认**随 CLI 退出被收掉**（SIGTERM → 5s → SIGKILL）；`--keep` 让它继续跑，
并在 stderr 打一行带 pid 的提示。注意它是短命的采样器：账户采样与触发器盯价随它自己的
进程存活，不随 CLI。

```bash
dsh-invest --keep list        # 起一个宿主并把它留在后台
dsh-invest list               # 之后连上它（端点记录还在）
```

## 开发

```bash
pnpm install
pnpm --filter dsh-invest-cli run check:all   # build + typecheck + test（产物自检）
pnpm --filter dsh-invest-cli run build       # esbuild → bin/dsh-invest.js（bundle + 自检）
```

- `tests/` 一律 import `src/**`，不 import `bin/**`。
- `tests/contract.spec.ts` 用**相对路径** import 核心源码里的 `INVEST_API_VERSION`：
  契约主版本与字段形状漂移必须在这里先红，而不是在用户机器上第一次出现。
- 产物自检（`scripts/build.mjs`）拦三类错误：丢 shebang、核心从 `import type` 漏成运行期
  import、出现 `node:` 之外的裸 import。
