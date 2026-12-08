# 第三方声明 / Third-Party Notices

本包**不包含**任何第三方代码：

| 角色 | 有没有第三方代码进包 | 说明 |
|---|---|---|
| `lib/index.js` | **没有** | 自包含 ESM；表单编码用标准库 `URLSearchParams`，没有引入 HTTP/JSON 库 |
| `dsh-invest` | **没有** | 只有 `import type`，构建期被擦除；运行期由宿主提供 |
| 构建期 | 不适用 | `esbuild` / `typescript` / `vitest` 都是 `devDependencies`，不进包 |

## 数据来源

数据来自巨潮资讯网的公开端点：

- `https://www.cninfo.com.cn/new/data/szse_stock.json`（代码 → orgId 映射表）
- `https://www.cninfo.com.cn/new/hisAnnouncement/query`（公告检索）

本包只读取公告标题、类型、发布时间与 PDF 附件路径，折成面板的 `NewsItem`。
**不下载公告正文、不解析 PDF。**

本包与深圳证券信息有限公司（巨潮资讯）**没有**隶属或合作关系，也不代表其认可本项目。

使用前请注意：

- 上游没有对本包的 SLA 承诺，响应形状可能变化；本包对形状的假设由 `tests/` 钉住，
  上游一改就会在测试里先红；
- 公告检索是**借用的公开端点**：请按 provider 的限速使用，不要高频抓取或再分发；
- orgId 映射表在进程内缓存一次；它不是本包的资产，只是上游清单的副本。

## 与核心的许可边界

核心 `dsh-invest` 是 MIT。本包也是 MIT。`dsh-invest` 只作为 `peerDependencies`
被引用，不随本包分发。


---

📡 free trading signals — daily picks → [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
