# 第三方声明 / Third-Party Notices

## 代码

- **xlsx (SheetJS Community Edition)** — Apache-2.0。只用来读申万宏源研究所的
  BIFF8 `.xls` 文件。由运行期依赖 `dsh-invest-shared` 提供（其中编译进了
  SheetJS 0.20.3），本包不打包解析器；许可全文见该包的 `THIRD-PARTY-NOTICES.md`。

## 数据来源

数据来自申万宏源研究所官网公开发布的行业分类文件：

```text
https://www.swsresearch.com/swindex/pdf/SwClass2021/StockClassifyUse_stock.xls
```

本包只读取股票代码、计入日期与行业代码，折成自己的载荷形状；不重新分发原始文件。
访问时带 `user-agent` 与 `referer`（站点对无 UA 的请求回 508），按 6 小时下限、
1 天缓存按需读取。

文件版权归申万宏源研究所所有。本包与其**没有**隶属或合作关系，也不代表其认可本项目。
