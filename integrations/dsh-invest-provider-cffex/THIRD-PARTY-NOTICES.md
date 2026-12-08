# 第三方声明 / Third-Party Notices

本包**不包含**任何第三方代码：

| 角色 | 有没有第三方代码进包 | 说明 |
|---|---|---|
| `lib/index.js` | **没有** | 自包含 ESM；只用标准库的 `TextDecoder` / `URL` |
| `dsh-invest` | **没有** | 只有 `import type`，构建期被擦除；运行期由宿主提供 |
| 构建期 | 不适用 | `esbuild` / `typescript` / `vitest` 都是 `devDependencies`，不进包 |

## 数据来源

数据来自中国金融期货交易所官网公开发布的数据文件：

`http://www.cffex.com.cn/fzjy/mrhq/<yyyymm>/<dd>/<yyyymmdd>_1.csv`（日行情，期货与期权同表）
`http://www.cffex.com.cn/sj/ccpm/<yyyymm>/<dd>/<product>_1.csv`（会员持仓排名）

本包只读取行情字段（开高低收、结算、成交、持仓、Delta）与排名字段（会员简称、名次、手数），
折成自己的载荷形状；不转载原始文件。

交易所只提供通用的版权声明，未见「日行情文件不得抓取」的专门条款。本包只做按日、按需、
带缓存的读取（6 小时一次），不做批量回填。

本包与中金所**没有**隶属或合作关系，也不代表其认可本项目。
