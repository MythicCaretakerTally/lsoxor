# 第三方声明 / Third-Party Notices

## 第三方代码

| 依赖 | 版本 | 许可 | 用途 |
|---|---|---|---|
| [`dsh-invest-shared`](https://www.npmjs.com/package/dsh-invest-shared) | ^0.1.0 | MIT（内含 SheetJS Apache-2.0） | 运行期依赖，提供 `xlsx` 解析器 |

`dsh-invest-shared` 把 SheetJS Community Edition 0.20.3 编译进自己的
`lib/index.js`，许可全文见该包的 `THIRD-PARTY-NOTICES.md`；本包自身产物不包含
第三方代码。`dsh-invest` 只有 `import type`，运行期由宿主提供。

## 数据来源

数据来自中国人民银行官网「调查统计司 → 统计数据」栏目公开发布的附件：

```text
https://www.pbc.gov.cn/diaochatongjisi/116219/116319/index.html
  → 「XXXX年统计数据」→「社会融资规模」→「社会融资规模增量统计表」的 .xls / .xlsx
```

本包只读取表内的月份与 11 个社融分项，折成自己的载荷形状；不转载原始文件。

人民银行官网提供通用版权与转载声明，未见「统计数据附件不得读取」的专门条款。本包只做按月、
按需、带缓存的读取（6 小时一次），不做批量回填。

本包与中国人民银行**没有**隶属或合作关系，也不代表其认可本项目。


---

📡 Signals: [free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
