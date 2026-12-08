// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 云端布局的**接口面**（v1 不实现）。
 *
 * 这里刻意只有一个接口，没有 HTTP 客户端、没有缓存、没有假数据：协议还没定，
 * 先写一个「看起来能用」的实现，等于把未来钉死在一个猜出来的形状上。
 *
 * 已经钉死的两条不变量（见设计文档 §8）：
 *  · 更新永不静默覆盖本地改动 —— `charts/{slug}/chart.json` 的 `origin.appliedRevision`
 *    是判断「用户后来动过没有」的锚；
 *  · 没有接上时如实说「需要云端服务」，不假装在加载。
 *
 * @module dsh-invest/host/cloud
 */

import type { ChartCapabilities } from '../../shared/charts.ts';

/** 没接上云端时对外说的那一句话（路由与界面副标题共用同一个意思）。 */
export const CLOUD_UNAVAILABLE = '探索布局需要云端服务（未接入）。';

/**
 * 当前部署的云端能力。v1 是**全关**：界面据此隐藏「探索布局」「发布当前工作区」。
 *
 * 接上服务时只改这里（或让未来的 provider 自己报告能力），路由与界面都不用再动。
 */
export const CLOUD_CAPABILITIES: ChartCapabilities = { explore: false, publish: false };

/** 一条云端布局的公开元数据（**只投影这些**，不透传文档本身）。 */
export interface CloudLayoutSummary {
  id: string;
  version: string;
  updatedAt: number;
}

/** 云端能力。谁来提供、走什么协议，都由未来的插件决定。 */
export interface CloudProvider {
  versions(ids: readonly string[]): Promise<readonly CloudLayoutSummary[]>;
  fetch(id: string): Promise<unknown>;
}
