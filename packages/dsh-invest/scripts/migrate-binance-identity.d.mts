/** 一次性迁移脚本的类型面（只给测试与工具用；不进产物）。 */
export function migrateInstrument(value: unknown): unknown;
export function migrateValue(value: unknown): unknown;
export function parseArgs(argv: readonly string[]): { write: boolean; dirs: string[] };
export function collectFiles(root: string): Promise<string[]>;
