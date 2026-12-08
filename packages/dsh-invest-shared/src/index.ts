/**
 * SheetJS 的共享入口。
 *
 * 只导出 provider 真正常用的读工作簿 API;esbuild 据此把 xlsx 包里写文件、
 * 浏览器分发、类型与 sourcemap 这些大片代码裁掉。构建产物里的这一份
 * 由 5 个 provider 作为运行期依赖共享,而不是各打一份。
 */
export { read } from 'xlsx';
export { SSF, utils } from 'xlsx';
export type { WorkBook, WorkSheet } from 'xlsx';
