# 第三方声明 / Third-Party Notices

本包**不包含**任何第三方代码：

| 角色 | 有没有第三方代码进包 | 说明 |
|---|---|---|
| `lib/index.js` | **没有** | 自包含 ESM；只用标准库的 `JSON` / `URL` / `Date` |
| `dsh-invest` | **没有** | 只有 `import type`，构建期被擦除；运行期由宿主提供 |
| 构建期 | 不适用 | `esbuild` / `typescript` / `vitest` 都是 `devDependencies`，不进包 |

## 数据来源

数据来自香港交易及结算所有限公司（HKEX）官网「每日市場統計 / Historical Daily」公开发布的
静态数据文件：

`https://www.hkex.com.hk/chi/csm/DailyStat/data_tab_daily_<YYYYMMDD>c.js`

本包只读取北向（沪股通 / 深股通）的成交汇总与十大成交活跃股字段，折成自己的载荷形状；
不转载原始文件。

港交所站点只有通用版权声明，未见「每日数据文件不得读取」的专门条款。本包只做按日、按需、
带缓存的读取（6 小时一次），不做批量回填。

本包与港交所**没有**隶属或合作关系，也不代表其认可本项目。


---

[📡 free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
