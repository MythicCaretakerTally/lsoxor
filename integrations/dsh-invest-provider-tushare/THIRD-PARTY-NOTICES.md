# Third-party notices

- **TuShare Pro**（`https://api.tushare.pro`，文档 `https://tushare.pro/document/2`）——
  数据归 [TuShare](https://tushare.pro) 所有，按
  [服务条款](https://tushare.pro/document/1) 使用。本包**不重新分发**数据：每次读取都由
  用户自己的 Token 在运行时发起。没有 Token 时本包不产生任何请求。
- 本包不内置、不缓存 TuShare 的响应到仓库或发布产物里；宿主侧的读缓存是运行期内存/磁盘缓存。
- 沪深交易所的休市日清单是**公开的官方安排**（沪深交易所节假日休市公告），不是上游数据。
