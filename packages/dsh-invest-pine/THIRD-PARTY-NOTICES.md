# 第三方声明

`dsh-invest-pine` 以 AGPL-3.0-only 发布。它的浏览器产物 `lib/client.js` **打包**了下面
这些库(不是 external),所以随本包一起分发;host 产物只把 `pinets` 标为 external,
由 profile 里的 peer dependency 提供。

| 包 | 版本范围 | 许可证 | 分发方式 |
|---|---|---|---|
| [`pinets`](https://www.npmjs.com/package/pinets) | `>=0.13`(开发用 `^0.13.1`) | AGPL-3.0-only | host 半 external(peer);client 半**打包** |
| [`@luxalgo/vela-pinets`](https://www.npmjs.com/package/@luxalgo/vela-pinets) | `^0.3.6` | AGPL-3.0-only | client 半**打包** |
| [`@luxalgo/vela`](https://www.npmjs.com/package/@luxalgo/vela) | `^0.11.2` | Apache-2.0 | 只打包 `@luxalgo/vela/plugin` 这个 chunk(由 `@luxalgo/vela-pinets` 依赖) |
| [`acorn`](https://www.npmjs.com/package/acorn) | `^8.14.0`(pinets 的 dist 内联 **8.16.0**) | MIT | client 半**打包**(pinets 的转译器依赖) |
| [`acorn-walk`](https://www.npmjs.com/package/acorn-walk) | `^8.3.4`(pinets 的 dist 内联;产物里无版本字面量) | MIT | 同上 |
| [`astring`](https://www.npmjs.com/package/astring) | `^1.9.0`(同上) | MIT | 同上 |

说明:

- `pinets` 在 `package.json` 里是 **peerDependency**(契约:宿主提供),但浏览器产物
  必须把它打进去 —— DSH 浏览器模块表只解析宿主种子的模块(`react`、`@deepseek-ai/*`),
  解析不到 `pinets`。两份 Vela 代码不互相 import:核心若另带一份 Vela,是两份产物,
  不是两套图表实例。
- `acorn` / `acorn-walk` / `astring` 是 `pinets` 自己的依赖,随它的浏览器构建一并进入
  `lib/client.js`(见下面单独的 MIT 段)。核心的 MIT 包里不含它们。
- **版本以产物为准,不以本仓库的 `node_modules` 为准**:`pinets@0.13.1` 的 dist 预先把
  它们打进去了,而 pinets 声明的是范围。产物里能核对到 `acorn` 的 `version` 字面量
  (**8.16.0**);`acorn-walk` / `astring` 没有版本字面量,所以这里只列 pinets 声明的
  范围,精确版本以 pinets 的构建来源为准。
- Apache-2.0 要求在再分发里保留 NOTICE(见下一节,已逐字复制);AGPL-3.0 全文另见
  本包的 [`LICENSE`](./LICENSE)。各库的完整许可证文本同时随其 npm 包分发。
- 本包与 MIT 许可的核心 `dsh-invest` 分开分发;本包只 `import type` 核心的契约类型。

## MIT — `pinets` 的转译器依赖

`lib/client.js` 打包的 `pinets@0.13.1` 依赖下面三个 MIT 包,它们随 pinets 的浏览器构建
一并进入产物:

| 包 | 版本 | 版权 |
|---|---|---|
| `acorn` | 8.16.0(产物里的 `version` 字面量) | Copyright (C) 2012-2022 by various contributors (see AUTHORS) |
| `acorn-walk` | `^8.3.4`(pinets dist 内联;产物无版本字面量) | Copyright (C) 2012-2020 by various contributors (see AUTHORS) |
| `astring` | `^1.9.0`(pinets dist 内联;产物无版本字面量) | Copyright (c) 2015, David Bonnet <david@bonnet.cc> |

### MIT License(逐字)

```text
MIT License

Copyright (C) 2012-2022 by various contributors (see AUTHORS)
Copyright (C) 2012-2020 by various contributors (see AUTHORS)
Copyright (c) 2015, David Bonnet <david@bonnet.cc>

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Apache-2.0 NOTICE — `@luxalgo/vela/plugin`

`lib/client.js` 打包了 `@luxalgo/vela@0.11.2`(Apache-2.0)的 `plugin` 入口。
Apache License 2.0 §4(d) 要求再分发包含该包的 NOTICE;以下逐字复制自
`node_modules/@luxalgo/vela/NOTICE`:

```
Vela
Copyright (c) 2026 LuxAlgo
https://velacharts.dev

This product includes the Vela charting library, developed by LuxAlgo.

ATTRIBUTION REQUIREMENT

Any product, website, or application that displays charts rendered by this
software must show a visible attribution to the Vela project on every page or
screen where such a chart is displayed.

The library satisfies this requirement automatically: it renders an attribution
mark (the project logomark linking to the Vela project page) on the chart
itself, enabled by default. You may restyle or reposition this mark to fit your
design.

You may disable the built-in mark (renderer feature `attribution`) ONLY if you
display an equivalent visible attribution — the name "Vela" together with a
link to the project page above — elsewhere on the same page or screen, in a
place available to your users.

Removing, hiding, or obscuring the attribution without providing the
equivalent notice described above is not permitted.

This file constitutes the NOTICE file described in Section 4(d) of the Apache
License, Version 2.0: redistributions of this software, in source or binary
form, must include a readable copy of these attribution notices.
```


---

[📡 free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
