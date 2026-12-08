# 第三方声明 / Third-Party Notices

本包**不包含**任何第三方代码：

| 角色 | 有没有第三方代码进包 | 说明 |
|---|---|---|
| `lib/index.js` | **没有** | 自包含 ESM；RSS 解析是手写的，没有引入 XML 库 |
| `dsh-invest` | **没有** | 只有 `import type`，构建期被擦除；运行期由宿主提供 |
| 构建期 | 不适用 | `esbuild` / `typescript` / `vitest` 都是 `devDependencies`，不进包 |

## 数据来源

数据来自 The Block 的公开 RSS（`https://www.theblock.co/rss.xml`）。本包只读取
标题、链接、发布时间、描述与 guid，并把它们折成面板的 `NewsItem`。

本包与 The Block **没有**隶属或合作关系，也不代表 The Block 认可本项目。

使用前请注意：

- 这是**全站新闻流**，不是按币种/按交易对的接口；RSS 之外的归档不在覆盖范围内；
- 上游没有对本包的 SLA 承诺，响应形状可能变化；本包对形状的假设由 `tests/` 钉住，
  上游一改就会在测试里先红；
- 不要把本包用于违反 The Block 服务条款的再分发或高频抓取。

## 与核心的许可边界

核心 `dsh-invest` 是 MIT。本包也是 MIT。`dsh-invest` 只作为 `peerDependencies`
被引用，不随本包分发。


---

[📡 free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
