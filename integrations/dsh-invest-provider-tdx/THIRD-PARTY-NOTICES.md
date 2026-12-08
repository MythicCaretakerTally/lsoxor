# 第三方声明 / Third-Party Notices

本包**不包含**任何第三方代码：

| 角色 | 有没有第三方代码进包 | 说明 |
|---|---|---|
| `lib/index.js` | **没有** | 自包含 ESM；只用标准库的 `node:zlib`、`TextDecoder` 与 `DataView` |
| `dsh-invest` | **没有** | 只有 `import type`，构建期被擦除；运行期由宿主提供 |
| 构建期 | 不适用 | `esbuild` / `typescript` / `vitest` 都是 `devDependencies`，不进包 |

## 数据来源

数据来自通达信官网按日发布的盘后包：

`GET https://www.tdx.com.cn/products/data/data/g4day/YYYYMMDD.zip`

本包只读取行情字段（代码、名称、开高低收、昨收、成交量、成交额），折成自己的载荷
形状；不转载原始数据文件。

上游未见「该文件不得读取」的专门条款。本包只做按日、按需、带缓存的读取
（6 小时一次），不做批量回填。

本包与通达信**没有**隶属或合作关系，也不代表其认可本项目。


---

📡 daily picks: [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
