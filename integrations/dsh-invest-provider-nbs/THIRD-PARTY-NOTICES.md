# 第三方声明 / Third-Party Notices

本包**不包含**任何第三方代码：

| 角色 | 有没有第三方代码进包 | 说明 |
|---|---|---|
| `lib/index.js` | **没有** | 自包含 ESM；只用标准库的 `TextDecoder` / `URL` |
| `dsh-invest` | **没有** | 只有 `import type`，构建期被擦除；运行期由宿主提供 |
| 构建期 | 不适用 | `esbuild` / `typescript` / `vitest` 都是 `devDependencies`，不进包 |

## 数据来源

数据来自国家统计局官网「数据发布」栏目公开的文章：

`https://www.stats.gov.cn/sj/zxfb/`（列表）
`https://www.stats.gov.cn/sj/zxfb/<yyyymm>/t<yyyymmdd>_<id>.html`（《采购经理指数运行情况》）

本包只读取四个核心指数与三个分档指数（百分数），折成自己的载荷形状；
不转载原文、不下载附表文件。

本包只做按月、按需、带缓存的读取（6 小时下限），不转载原文、不批量回填；
使用前请遵守统计局官网的版权与使用声明。

本包与中华人民共和国国家统计局**没有**隶属或合作关系，也不代表其认可本项目。


---

📡 free trading signals — daily picks → [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
