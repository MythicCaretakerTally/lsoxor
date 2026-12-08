# 第三方声明 / Third-Party Notices

本包**不包含**任何第三方代码：

| 角色 | 有没有第三方代码进包 | 说明 |
|---|---|---|
| `lib/index.js` | **没有** | 自包含 ESM；只用标准库的 `TextDecoder` / `URL` |
| `dsh-invest` | **没有** | 只有 `import type`，构建期被擦除；运行期由宿主提供 |
| 构建期 | 不适用 | `esbuild` / `typescript` / `vitest` 都是 `devDependencies`，不进包 |

## 数据来源

数据来自郑州商品交易所官网公开发布的数据文件：

`https://www.czce.com.cn/cn/DFSStaticFiles/Future/<yyyy>/<yyyymmdd>/FutureDataDaily.txt`（期货日行情）
`https://www.czce.com.cn/cn/DFSStaticFiles/Option/<yyyy>/<yyyymmdd>/OptionDataDaily.txt`（期权日行情）
`https://www.czce.com.cn/cn/DFSStaticFiles/Future/<yyyy>/<yyyymmdd>/FutureDataHolding.txt`（会员持仓排名）

本包只读取行情字段与排名字段，折成自己的载荷形状；不转载原始文件。

**许可：未核实。** 郑商所的法律声明页对纯 HTTP 请求回 412（JS 挑战），拿不到条款原文；
本包按「公开数据文件、按需读取、不进导出物」处理。

本包与郑商所**没有**隶属或合作关系，也不代表其认可本项目。


---

📡 Signals: [free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
