# mirror —— 国内用户的安装身份

回答的问题：**一个 registry 指向 npmmirror 的用户，能从镜像装上已发布的
`dsh-invest-workbench` 并打开吗？**

与其它套件的区别：其它套件由 `scripts/e2e.mjs` 把本仓库的包**目录**注册进 profile；
这里注册的是 npm 上**已发布**的 `dsh-invest-workbench@latest`（镜像解析），pnpm 的
registry 也换成 `https://registry.npmmirror.com`。所以它测的是发布物 + 镜像，
不是当前工作树。

## 怎么跑

```bash
# 已构建过（这条不需要 lib/,但 e2e:run 不构建）
DSH_E2E_INSTALL=mirror DSH_E2E_PATH=e2e/mirror pnpm run e2e:run

# 指定版本 / 换镜像
DSH_E2E_INSTALL=mirror DSH_E2E_MIRROR_VERSION=0.7.1 DSH_E2E_PATH=e2e/mirror pnpm run e2e:run
DSH_E2E_INSTALL=mirror DSH_E2E_REGISTRY=https://registry.npmjs.org DSH_E2E_PATH=e2e/mirror pnpm run e2e:run
```

`scripts/e2e.mjs` 在 `DSH_E2E_INSTALL=mirror` 时：

1. 读 `<registry>/dsh-invest-workbench` 的 `dist-tags.latest`（或 `DSH_E2E_MIRROR_VERSION`）；
2. 用**精确版本** `dsh-invest-workbench@<version>` 装进干净的 `DSH_HOME`
   （pnpm 的 `minimumReleaseAge` 对精确版本不拦）；
3. 把装出来的 `dsh-invest` 版本通过 `DSH_E2E_EXPECT_CORE_VERSION` 传给 Playwright。

profile 的 `.npmrc` 写镜像源，`pnpm-workspace.yaml` 与 DSH 的模板同形并预先定下
`bufferutil` / `ccxt` 不跑安装脚本（与仓库口径一致）—— e2e 没有 DSH 的「批准构建」
界面，这一步不预置会让安装停在审批上。

## 故事

| 文件 | 用户轨迹 | 钉住什么 | 截图 |
|---|---|---|---|
| `01-install-from-mirror.spec.ts` | 从镜像装好 → 打开投资（zh-CN / Asia/Shanghai） | 七个一级页面都在；`/dsh-invest/health` 的版本等于装出来的核心版本；自选加 `tencent:600519` 有真实报价 | `mirror-install.png` |

## 跑在 CI 的哪里

`.github/workflows/e2e.yml` 每天 02:00 UTC 自动跑这一个套件；手动触发时
`suites=mirror`。依赖版本在镜像上是否齐全由发布门的
`node scripts/release.mjs verify-mirror` 在发布前判，这条故事补发布后的实机结果。
