# 第三方声明 / Third-Party Notices

本包**不包含**任何第三方代码：

| 角色 | 有没有第三方代码进包 | 说明 |
|---|---|---|
| `lib/index.js` | **没有** | 自包含 ESM；只用标准库的 `URLSearchParams` |
| `dsh-invest` | **没有** | 只有 `import type`，构建期被擦除；运行期由宿主提供 |
| 构建期 | 不适用 | `esbuild` / `typescript` / `vitest` 都是 `devDependencies`，不进包 |

## 数据来源

数据来自上海黄金交易所官网的公开 JSON 端点：

`POST https://www.sge.com.cn/graph/Dailyhq`（表单 `instid=<合约>`，需带 `Referer: https://www.sge.com.cn/`）

本包只读取 `time` 数组里的日期与开高低收，折成自己的载荷形状；不转载原始数据。
该端点由交易所官网图表页使用，未见「数据不得读取」的专门条款；本包只做按日、按需、
带缓存的读取（6 小时一次），不做批量回填。

本包与上海黄金交易所**没有**隶属或合作关系，也不代表其认可本项目。


---

[📡 free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
