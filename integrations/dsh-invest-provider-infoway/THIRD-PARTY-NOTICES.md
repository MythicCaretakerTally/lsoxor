# Third-party notices

- **Infoway API**(`https://data.infoway.io`,文档 `https://docs.infoway.io`)——
  行情数据归 Infoway 及其上游交易所所有,按
  [Infoway 服务条款](https://docs.infoway.io/readme) 使用。本包**不重新分发**数据:
  每次读取都由用户自己的 API Key 在运行时发起。没有 Key 时本包不产生任何请求。
- 本包不内置、不缓存 Infoway 的响应到仓库或发布产物里;宿主侧的读缓存与本包的目录缓存
  都是运行期内存缓存。
- 美股与沪深交易所的休市日清单是**公开的官方安排**(NYSE / 沪深交易所的节假日休市公告),
  不是上游数据。
- 本包是独立的第三方接入,与 Infoway 没有隶属关系;Infoway 不背书本包。


---

[📡 free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
