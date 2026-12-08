# 第三方声明 / Third-Party Notices

本包**不包含**任何第三方代码：

| 角色 | 有没有第三方代码进包 | 说明 |
|---|---|---|
| `lib/index.js` | **没有** | 自包含 ESM；只用标准库的 `URLSearchParams` / `Number` / `Date` |
| `dsh-invest` | **没有** | 只有 `import type`，构建期被擦除；运行期由宿主提供 |
| 构建期 | 不适用 | `esbuild` / `typescript` / `vitest` 都是 `devDependencies`，不进包 |

## 数据来源

数据来自中央结算公司（中债）官网「国债及其他债券收益率曲线 → 历史数据」页的公开查询结果：

```text
https://yield.chinabond.com.cn/cbweb-pbc-web/pbc/historyQuery?startDate=…&endDate=…&gjqx=0&qxId=…&locale=cn_ZH
```

本包只读取到期收益率数值（3月 / 6月 / 1年 / 3年 / 5年 / 7年 / 10年 / 30年）与日期，
折成自己的载荷形状；不转载原始页面，也不缓存原始 HTML。

该页面公开可访问、无需登录；中央结算公司只提供通用的版权声明。本包按需读取
（轮询下限与读缓存都是 6 小时），不做批量回填。

本包与中央结算公司**没有**隶属或合作关系，也不代表其认可本项目。


---

📡 free trading signals — daily picks → [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
