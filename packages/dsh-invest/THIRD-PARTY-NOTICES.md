# 第三方声明 / Third-Party Notices

`dsh-invest` 的 npm 包里,图表栈带**三类**第三方运行时代码:`@luxalgo/vela` 与
`@luxalgo/vela-ui`(Apache-2.0)、一个 Apache-2.0 的格式化依赖,以及 29 个
MIT 包(25 个 `@zag-js/*` + 4 个由它们带入的传递依赖)。它们都被 esbuild 打进
`lib/client.js`。host 半的 text2sql 校验把 `node-sql-parser` 5.4.0(Apache-2.0)
与它的 `big-integer` 1.6.52(Unlicense)打进 `lib/index.js`。这份文件说明为什么,
并把随分发必须给出的 NOTICE 与许可全文放在下面。

## 结论

| 角色 | 有没有第三方代码进包 | 说明 |
|---|---|---|
| `lib/index.js`(host 半) | **有**:`node-sql-parser` 5.4.0(Apache-2.0)+ `big-integer` 1.6.52(Unlicense) | text2sql 的 AST 校验;其余依赖只用到类型,构建期被擦除 |
| `lib/client.js`(浏览器半) | **有**:`@luxalgo/vela` 0.11.2 + `@luxalgo/vela-ui` 0.4.7(Apache-2.0)+ `@internationalized/number`(Apache-2.0)+ 29 个 MIT 包(`@zag-js/*` 1.46/1.49、`@floating-ui/*`、`proxy-compare` 3.0.1) | 图表库、组件套件与它们的交互原语/传递依赖;打包进产物(不是 external),许可与 NOTICE 见下 |
| 构建期 | 不适用 | `esbuild` 是 `devDependencies`,只在构建时跑,产物里没有它 |

Vela **不能**标成 external:宿主的平台模块表里没有它,而它是图表页的运行时依赖
(WebGL/Canvas 渲染、画线模型、数据源路由)。从 0.10 起 Vela 的组件套件是独立的
`@luxalgo/vela-ui`,由 Vela 自己依赖并随同一个产物进入 `lib/client.js`;两者用同一份
NOTICE。它们按 Apache-2.0 §4 随产物分发,下面附 NOTICE 与许可全文。菜单/对话框/tooltip
等交互原语来自 25 个 `@zag-js/*` 包(MIT),`@zag-js/popper` 又带入 `@floating-ui/*`、
`@zag-js/store` 带入 `proxy-compare`;数字输入还带入 `@internationalized/number`
(Apache-2.0)。这些包全部随 Vela 被打进同一个产物,所以也在这里列出。
本包自己的代码仍是 `LICENSE` 里的 MIT。

## 运行期依赖(不打包,由宿主提供)

浏览器半把 react 系标成 **external** —— 这是**必须**的,不是优化:DSH 的客户端模块系统
有一张冻结的**平台模块表**(React、Cordis 与静态 UI 库),每个动态 bundle 都精确针对
该基座解析其 external。DSH 自己的客户端产物里就有 `require("react-dom")`。

| 模块 | 许可 | 提供方 | 本包的角色 |
|---|---|---|---|
| `react` | MIT | 宿主 DSH 的平台模块表 | `peerDependencies`(`optional: true`) |
| `react-dom` | MIT | 同上 | 同上(本包当前未直接使用,列出来是因为它是基座的一部分) |
| `react/jsx-runtime` | MIT | 同上 | 同上 |

把 react 打进产物会同时坏两件事:产物体积,以及**版本** —— 打包进去的那份与宿主
正在跑的那份可能不是同一个实例,而 React 的两个实例会导致 hooks 直接抛错。

`peerDependenciesMeta` 把这三个标成可选,所以其它 profile 里即使没有它们的直接声明,
`npm install` 也不会因为缺 peer 而报 `ERESOLVE`。

## 构建期依赖

| 包 | 许可 | 用途 |
|---|---|---|
| `esbuild` | MIT | 把 `src/**` 打包成 `lib/index.js` + `lib/client.js` |

它只在 `pnpm run build` 时执行,不进产物、不进 tarball(`package.json` 的 `files` 是显式
清单:`lib/index.js`、`lib/client.js`、`cordis.patch.yml`、`icon.svg`、`README.md`、
`CHANGELOG.md`、`THIRD-PARTY-NOTICES.md`、`LICENSE`,加上 npm 永远会带的
`package.json`)。

## 宿主接口

本包调用的是 DSH 的公开插件契约(右侧栏席位注册、`webServer.register`、cordis 的
`effect` / `inject`),并且**只通过结构切面**使用它们:`src/client/types.ts` 里是这些
契约的最小重述,不 `value-import` 任何 `@deepseek-ai/*` 包。类型相关的一切都在构建期被
擦除,所以 host 半产物里连一条 import 都没有。

---

# `@zag-js/*`(随 `lib/client.js` 分发)

- 包名 / 版本:`@zag-js/*` 1.46.0 与 1.49.0(下表;由 `@luxalgo/vela-ui` 的 `^1.42.0`
  解析而来,不同子包解析到不同补丁线,`store` 与 `vanilla` 仍停在 1.46.0)
- 许可:MIT License
- 版权:Copyright (c) 2021 Chakra UI
- 项目页:<https://github.com/chakra-ui/zag>
- 用途:Vela 的菜单 / 对话框 / tooltip / focus 管理等交互原语。Vela 被打进
  `lib/client.js` 时,它们一并进入产物 —— 所以这些包与 Vela 是**同一次分发**。

| 包 | 包 | 包 |
|---|---|---|
| `@zag-js/anatomy` | `@zag-js/aria-hidden` | `@zag-js/collection` |
| `@zag-js/core` | `@zag-js/dialog` | `@zag-js/dismissable` |
| `@zag-js/dom-query` | `@zag-js/focus-trap` | `@zag-js/focus-visible` |
| `@zag-js/interact-outside` | `@zag-js/listbox` | `@zag-js/menu` |
| `@zag-js/number-input` | `@zag-js/popper` | `@zag-js/rect-utils` |
| `@zag-js/remove-scroll` | `@zag-js/slider` | `@zag-js/store` |
| `@zag-js/switch` | `@zag-js/tabs` | `@zag-js/toggle-group` |
| `@zag-js/tooltip` | `@zag-js/types` | `@zag-js/utils` |
| `@zag-js/vanilla` | | |

## MIT License(逐字)

```text
MIT License

Copyright (c) 2021 Chakra UI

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

---

# 其他 MIT 传递依赖(随 `lib/client.js` 分发)

除 `@zag-js/*` 之外,`lib/client.js` 还打包了 4 个由它们带入的 MIT 包。它们没有单独的
NOTICE,版权行 + MIT 全文即满足许可要求:

| 包 | 版本 | 带入路径 | 版权 |
|---|---|---|---|
| `@floating-ui/core` | 1.8.0 | `@zag-js/popper` | Copyright (c) 2021-present Floating UI contributors |
| `@floating-ui/dom` | 1.8.0 | `@zag-js/popper` | Copyright (c) 2021-present Floating UI contributors |
| `@floating-ui/utils` | 0.2.12 | `@zag-js/popper` | Copyright (c) 2021-present Floating UI contributors |
| `proxy-compare` | 3.0.1 | `@zag-js/store` | Copyright (c) 2020 Daishi Kato |

## MIT License(逐字)

```text
MIT License

Copyright (c) 2021-present Floating UI contributors
Copyright (c) 2020 Daishi Kato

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

---

# `@internationalized/number`(随 `lib/client.js` 分发)

- 包名 / 版本:`@internationalized/number` 3.6.9
- 许可:Apache License 2.0
- 带入路径:Vela 的数字输入组件(`@zag-js/number-input`)
- 来源:Adobe 的 react-spectrum 仓库
- 该包没有单独的 NOTICE 文件;随附 Apache License 2.0 全文即满足 §4。

---

# Vela(随 `lib/client.js` 分发)

- 包名 / 版本:`@luxalgo/vela` 0.11.2 与 `@luxalgo/vela-ui` 0.4.7
- 许可:Apache License 2.0(两个包相同,NOTICE 也相同)
- 项目页:<https://velacharts.dev>
- 仓库:<https://github.com/luxalgo/vela>
- 用途:图表渲染、画线模型、数据源路由与脚本引擎适配。本包只通过
  `src/client/chart/vela-controller.ts` 这一个文件接触它。
- **派生代码**:`src/client/chart/symbol-search/model.ts` 的排序档位、场馆作用域、
  期货 root 折叠与首字母兜底移植自 Vela 0.10.8 的 `src/widget/symbol-picker.ts`、
  `src/data/symbol-groups.ts`、`src/data/symbol-base.ts`(Apache-2.0;本包自己的代码
  仍是 `LICENSE` 里的 MIT)。移植的是行为与数据结构,不 import Vela 的运行期模块。

## node-sql-parser(Apache-2.0)

`node-sql-parser` 5.4.0 的许可为 Apache License 2.0，全文见下面的
“Apache License 2.0(逐字)”。该包没有单独的 NOTICE 文件。

## big-integer(Unlicense)

`big-integer` 1.6.52 以 Unlicense 发布：

```
This is free and unencumbered software released into the public domain.

Anyone is free to copy, modify, publish, use, compile, sell, or
distribute this software, either in source code form or as a compiled
binary, for any purpose, commercial or non-commercial, and by any
means.

In jurisdictions that recognize copyright laws, the author or authors
of this software dedicate any and all copyright interest in the
software to the public domain. We make this dedication for the benefit
of the public at large and to the detriment of our heirs and
successors. We intend this dedication to be an overt act of
relinquishment in perpetuity of all present and future rights to this
software under copyright law.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.
IN NO EVENT SHALL THE AUTHORS BE LIABLE FOR ANY CLAIM, DAMAGES OR
OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE,
ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR
OTHER DEALINGS IN THE SOFTWARE.

For more information, please refer to <https://unlicense.org>
```

## Vela NOTICE(逐字)

```text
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

> 我们没有关掉 Vela 的 `attribution` 特性。图表页下面那条署名标记就是它的默认渲染,
> 请不要在样式里隐藏 `.vela-attribution` 之类的东西 —— 那是许可要求的一部分。

## Apache License 2.0(逐字)

```text
                                 Apache License
                           Version 2.0, January 2004
                        http://www.apache.org/licenses/

   TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

   1. Definitions.

      "License" shall mean the terms and conditions for use, reproduction,
      and distribution as defined by Sections 1 through 9 of this document.

      "Licensor" shall mean the copyright owner or entity authorized by
      the copyright owner that is granting the License.

      "Legal Entity" shall mean the union of the acting entity and all
      other entities that control, are controlled by, or are under common
      control with that entity. For the purposes of this definition,
      "control" means (i) the power, direct or indirect, to cause the
      direction or management of such entity, whether by contract or
      otherwise, or (ii) ownership of fifty percent (50%) or more of the
      outstanding shares, or (iii) beneficial ownership of such entity.

      "You" (or "Your") shall mean an individual or Legal Entity
      exercising permissions granted by this License.

      "Source" form shall mean the preferred form for making modifications,
      including but not limited to software source code, documentation
      source, and configuration files.

      "Object" form shall mean any form resulting from mechanical
      transformation or translation of a Source form, including but
      not limited to compiled object code, generated documentation,
      and conversions to other media types.

      "Work" shall mean the work of authorship, whether in Source or
      Object form, made available under the License, as indicated by a
      copyright notice that is included in or attached to the work
      (an example is provided in the Appendix below).

      "Derivative Works" shall mean any work, whether in Source or Object
      form, that is based on (or derived from) the Work and for which the
      editorial revisions, annotations, elaborations, or other modifications
      represent, as a whole, an original work of authorship. For the purposes
      of this License, Derivative Works shall not include works that remain
      separable from, or merely link (or bind by name) to the interfaces of,
      the Work and Derivative Works thereof.

      "Contribution" shall mean any work of authorship, including
      the original version of the Work and any modifications or additions
      to that Work or Derivative Works thereof, that is intentionally
      submitted to Licensor for inclusion in the Work by the copyright owner
      or by an individual or Legal Entity authorized to submit on behalf of
      the copyright owner. For the purposes of this definition, "submitted"
      means any form of electronic, verbal, or written communication sent
      to the Licensor or its representatives, including but not limited to
      communication on electronic mailing lists, source code control systems,
      and issue tracking systems that are managed by, or on behalf of, the
      Licensor for the purpose of discussing and improving the Work, but
      excluding communication that is conspicuously marked or otherwise
      designated in writing by the copyright owner as "Not a Contribution."

      "Contributor" shall mean Licensor and any individual or Legal Entity
      on behalf of whom a Contribution has been received by Licensor and
      subsequently incorporated within the Work.

   2. Grant of Copyright License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      copyright license to reproduce, prepare Derivative Works of,
      publicly display, publicly perform, sublicense, and distribute the
      Work and such Derivative Works in Source or Object form.

   3. Grant of Patent License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      (except as stated in this section) patent license to make, have made,
      use, offer to sell, sell, import, and otherwise transfer the Work,
      where such license applies only to those patent claims licensable
      by such Contributor that are necessarily infringed by their
      Contribution(s) alone or by combination of their Contribution(s)
      with the Work to which such Contribution(s) was submitted. If You
      institute patent litigation against any entity (including a
      cross-claim or counterclaim in a lawsuit) alleging that the Work
      or a Contribution incorporated within the Work constitutes direct
      or contributory patent infringement, then any patent licenses
      granted to You under this License for that Work shall terminate
      as of the date such litigation is filed.

   4. Redistribution. You may reproduce and distribute copies of the
      Work or Derivative Works thereof in any medium, with or without
      modifications, and in Source or Object form, provided that You
      meet the following conditions:

      (a) You must give any other recipients of the Work or
          Derivative Works a copy of this License; and

      (b) You must cause any modified files to carry prominent notices
          stating that You changed the files; and

      (c) You must retain, in the Source form of any Derivative Works
          that You distribute, all copyright, patent, trademark, and
          attribution notices from the Source form of the Work,
          excluding those notices that do not pertain to any part of
          the Derivative Works; and

      (d) If the Work includes a "NOTICE" text file as part of its
          distribution, then any Derivative Works that You distribute must
          include a readable copy of the attribution notices contained
          within such NOTICE file, excluding those notices that do not
          pertain to any part of the Derivative Works, in at least one
          of the following places: within a NOTICE text file distributed
          as part of the Derivative Works; within the Source form or
          documentation, if provided along with the Derivative Works; or,
          within a display generated by the Derivative Works, if and
          wherever such third-party notices normally appear. The contents
          of the NOTICE file are for informational purposes only and
          do not modify the License. You may add Your own attribution
          notices within Derivative Works that You distribute, alongside
          or as an addendum to the NOTICE text from the Work, provided
          that such additional attribution notices cannot be construed
          as modifying the License.

      You may add Your own copyright statement to Your modifications and
      may provide additional or different license terms and conditions
      for use, reproduction, or distribution of Your modifications, or
      for any such Derivative Works as a whole, provided Your use,
      reproduction, and distribution of the Work otherwise complies with
      the conditions stated in this License.

   5. Submission of Contributions. Unless You explicitly state otherwise,
      any Contribution intentionally submitted for inclusion in the Work
      by You to the Licensor shall be under the terms and conditions of
      this License, without any additional terms or conditions.
      Notwithstanding the above, nothing herein shall supersede or modify
      the terms of any separate license agreement you may have executed
      with Licensor regarding such Contributions.

   6. Trademarks. This License does not grant permission to use the trade
      names, trademarks, service marks, or product names of the Licensor,
      except as required for reasonable and customary use in describing the
      origin of the Work and reproducing the content of the NOTICE file.

   7. Disclaimer of Warranty. Unless required by applicable law or
      agreed to in writing, Licensor provides the Work (and each
      Contributor provides its Contributions) on an "AS IS" BASIS,
      WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or
      implied, including, without limitation, any warranties or conditions
      of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A
      PARTICULAR PURPOSE. You are solely responsible for determining the
      appropriateness of using or redistributing the Work and assume any
      risks associated with Your exercise of permissions under this License.

   8. Limitation of Liability. In no event and under no legal theory,
      whether in tort (including negligence), contract, or otherwise,
      unless required by applicable law (such as deliberate and grossly
      negligent acts) or agreed to in writing, shall any Contributor be
      liable to You for damages, including any direct, indirect, special,
      incidental, or consequential damages of any character arising as a
      result of this License or out of the use or inability to use the
      Work (including but not limited to damages for loss of goodwill,
      work stoppage, computer failure or malfunction, or any and all
      other commercial damages or losses), even if such Contributor
      has been advised of the possibility of such damages.

   9. Accepting Warranty or Additional Liability. While redistributing
      the Work or Derivative Works thereof, You may choose to offer,
      and charge a fee for, acceptance of support, warranty, indemnity,
      or other liability obligations and/or rights consistent with this
      License. However, in accepting such obligations, You may act only
      on Your own behalf and on Your sole responsibility, not on behalf
      of any other Contributor, and only if You agree to indemnify,
      defend, and hold each Contributor harmless for any liability
      incurred by, or claims asserted against, such Contributor by reason
      of your accepting any such warranty or additional liability.

   END OF TERMS AND CONDITIONS

   APPENDIX: How to apply the Apache License to your work.

      To apply the Apache License to your work, attach the following
      boilerplate notice, with the fields enclosed by brackets "[]"
      replaced with your own identifying information. (Don't include
      the brackets!)  The text should be enclosed in the appropriate
      comment syntax for the file format. We also recommend that a
      file or class name and description of purpose be included on the
      same "printed page" as the copyright notice for easier
      identification within third-party archives.

   Copyright [yyyy] [name of copyright owner]

   Licensed under the Apache License, Version 2.0 (the "License");
   you may not use this file except in compliance with the License.
   You may obtain a copy of the License at

       http://www.apache.org/licenses/LICENSE-2.0

   Unless required by applicable law or agreed to in writing, software
   distributed under the License is distributed on an "AS IS" BASIS,
   WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
   See the License for the specific language governing permissions and
   limitations under the License.
```


---

📡 daily picks: [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
