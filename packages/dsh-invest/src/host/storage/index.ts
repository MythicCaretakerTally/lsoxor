/**
 * 存储层的公开面(host 半)。
 *
 * 三块:声明的形状与自检(`shape.ts`)、记录类型与校验器(`records.ts`)、
 * 宿主运行期结构面(`face.ts`)、以及门面本身(`store.ts`)。
 * 打开 domain、读写、状态三态都在 `InvestStore` 上。
 * @module dsh-invest/host/storage
 */

export * from './validate.ts';
export * from './shape.ts';
export * from './records.ts';
export * from './domains.ts';
export * from './face.ts';
export * from './store.ts';
