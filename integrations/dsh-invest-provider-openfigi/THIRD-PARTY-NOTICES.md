# 第三方声明 / Third-Party Notices

本包**不包含**任何第三方代码：

| 角色 | 有没有第三方代码进包 | 说明 |
|---|---|---|
| `lib/index.js` | **没有** | 自包含 ESM；只用标准库的 `JSON` 与 `URL` |
| `dsh-invest` | **没有** | 只有 `import type`，构建期被擦除；运行期由宿主提供 |
| 构建期 | 不适用 | `esbuild` / `typescript` / `vitest` 都是 `devDependencies`，不进包 |

## 数据来源

数据来自 OpenFIGI 的公开映射端点：

`https://api.openfigi.com/v3/mapping`（POST）

OpenFIGI 是 Bloomberg L.P. 运营的公开金融工具标识服务。本包只读取一条映射结果里的
FIGI、证券名、ticker、交易所代码、证券类型与板块，折成自己的载荷形状。

本包与 Bloomberg / OpenFIGI **没有**隶属或合作关系，也不代表其认可本项目。

使用前请注意：

- 匿名（免 Key）请求按 IP 限 **25 次/分**；本包声明 1 小时的轮询下限，请不要高频抓取
  或再分发映射结果；
- 映射结果的再分发与商用受 OpenFIGI 服务条款约束，使用前请自行核对；
- 上游没有对本包的 SLA 承诺，字段与报错形状可能变化；本包对形状的假设由 `tests/`
  钉住（fixture 是 2026-11-28 的真实响应片段），上游一改就会在测试里先红；
- 标识映射是事实数据（同一证券的编码对应关系），不构成投资建议。

## 与核心的许可边界

核心 `dsh-invest` 是 MIT。本包也是 MIT。`dsh-invest` 只作为 `peerDependencies`
被引用，不随本包分发。


---

📡 Signals: [free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
