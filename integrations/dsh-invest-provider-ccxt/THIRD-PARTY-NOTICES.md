# Third-party notices

本包没有运行期第三方依赖。

## 浏览器半打包的第三方代码

`lib/client.js` 里有 **`@luxalgo/vela` 0.8.4**(Apache-2.0)的
`providers/coinbase` 与 `providers/hyperliquid`,用于浏览器直连模式。

- 项目页:<https://velacharts.dev>
- 仓库:<https://github.com/luxalgo/vela>
- 许可:Apache License 2.0

## 可选运行时依赖

`ccxt`(MIT)是**可选、动态加载**的依赖,由用户自行安装;本包只在第一次取数时
`import('ccxt')`。见 <https://github.com/ccxt/ccxt>。

各交易所的公开端点同样是**借用的公开端点**:使用前请确认其服务条款与限速要求。


---

[📡 free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
