/** 一次性迁移脚本的类型面（只给测试与工具用；不进产物）。 */
export function migrateExecutorId(value: unknown): unknown;
export function migrateValue(value: unknown): unknown;
export function collectDatabases(root: string, live?: boolean): Promise<string[]>;
