// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 自动化任务的 domain 声明。
 *
 * 一个 domain、三张表、`per-record`:
 *  · `tasks` —— 一条任务一个文档;数量少、读多写少;
 *  · `runs` —— 一次执行一个文档;会随运行增长,由服务按任务裁剪;
 *  · `hits` —— 事件提醒的命中记录;每个任务保留最近 200 条;
 *  · `alerts` —— 价格预警的定义与用户意图;
 *  · `price_hits` —— 价格预警的命中记录;每个预警保留最近 200 条。
 *
 * 三张表共享同一条写链,于是「先写 run、再改 task」的落盘顺序是确定的。
 * 宿主 domain 层不提供跨表事务,全序是它能给的最强保证。
 *
 * 版本只增不改:当前 schema 必须能解码所有已存行;新增字段必须是 optional 并在读取时
 * 归一化。`hits` 是纯新增表,tasks/runs 形状不动,所以版本仍是 1 —— 没有 v2,也没有
 * `compatibleVersions`:旧库原地打开,新表为空。
 *
 * @module dsh-invest-schedule/host/domain
 */

import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain';
import {
  SCHEDULE_DOMAIN_NAME,
  SCHEDULE_DOMAIN_VERSION,
  runSchema,
  taskSchema,
  type ScheduleRun,
  type ScheduleTask,
} from '../shared/schedule.ts';
import { eventHitSchema, type EventHit } from '../shared/event-alert.ts';
import { priceAlertRecordSchema, priceHitSchema, type PriceAlertRecord, type PriceHit } from '../shared/price-alert.ts';

/** 自动化任务的 domain。 */
export const scheduleDomain = defineDomain({
  name: SCHEDULE_DOMAIN_NAME,
  version: SCHEDULE_DOMAIN_VERSION,
  layout: 'per-record',
  tables: {
    tasks: domainTable<string, ScheduleTask>(taskSchema),
    runs: domainTable<string, ScheduleRun>(runSchema),
    hits: domainTable<string, EventHit>(eventHitSchema),
    alerts: domainTable<string, PriceAlertRecord>(priceAlertRecordSchema),
    price_hits: domainTable<string, PriceHit>(priceHitSchema),
  },
});

/** domain 的类型。 */
export type ScheduleDomain = typeof scheduleDomain;
