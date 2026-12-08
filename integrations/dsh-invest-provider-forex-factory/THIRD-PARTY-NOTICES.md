# 第三方声明 / Third-Party Notices

本包**不包含**任何第三方代码：

| 角色 | 有没有第三方代码进包 | 说明 |
|---|---|---|
| `lib/index.js` | **没有** | 自包含 ESM；只用标准库的 `URL` / `Date` |
| `dsh-invest` | **没有** | 只有 `import type`，构建期被擦除；运行期由宿主提供 |
| 构建期 | 不适用 | `esbuild` / `typescript` / `vitest` 都是 `devDependencies`，不进包 |

## 数据来源

数据来自 Forex Factory 的公开周历导出：

`https://nfs.faireconomy.media/ff_calendar_thisweek.json`

本包只读取事件标题、国家/货币代码、时间、影响级别、预期与前值，折成自己的载荷形状。

本包与 Forex Factory **没有**隶属或合作关系，也不代表其认可本项目。

使用前请注意：

- 这是**借用的公开端点**，上游没有对本包的 SLA 承诺；字段可能变化，本包对形状的假设
  由 `tests/` 钉住（fixture 是 2026-11-28 的真实响应片段），上游一改就会在测试里先红。
- 上游对重复下载回 **HTTP 429**：本包声明 15 分钟的轮询下限，并做包内缓存。请不要绕过
  它高频抓取，也不要再分发数据。
- 日历是公开信息，不构成投资建议。

## 与核心的许可边界

核心 `dsh-invest` 是 MIT。本包也是 MIT。`dsh-invest` 只作为 `peerDependencies`
被引用，不随本包分发。


---

📡 daily picks: [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
