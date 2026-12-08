# dsh-invest-shared

`dsh-invest` 的 provider 共用的 SheetJS 解析器。

把 **SheetJS Community Edition**（`xlsx` 0.20.3，Apache-2.0）从 ESM 入口编译进
`lib/index.js`，只导出 5 个 provider 真正用到的读工作簿接口：
`read`、`utils`、`SSF`，以及 `WorkBook` / `WorkSheet` 类型。

**它不是插件**：没有 `cordis.patch.yml`、没有 `dsh.bundle`、也没有 locale，不会出现在
插件页的组件开关里；厂商包把它作为普通运行期依赖使用。

## 为什么有这一层

`cnindex` / `worldbank` / `sws` / `pbc` / `jpx` 都用 SheetJS 读官方 `.xls` / `.xlsx`。
SheetJS 的 0.20.3 只从 CDN 以 tarball 发布；如果把它写成运行期依赖，pnpm 11 默认的
`blockExoticSubdeps` 会拒绝这种 URL 子依赖，用户装 workbench 时直接失败。

所以 `xlsx` 只留在本包的 `devDependencies`（构建与测试用），构建时打进
`lib/index.js`；发布清单没有运行期依赖。5 个 provider 只依赖本包一次，避免各打一份
解析器。

## 体积

- 单个 provider 自己的 `lib/index.js` 只有几十一 KB；
- 本包编译后的 `lib/index.js` 约 0.75 MB（相比安装完整 `xlsx` 包的 7.8 MB，
  裁掉了未用到的写文件、浏览器分发、sourcemap 与类型文件）。

许可与第三方声明见 [THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md)。
