/** 毫秒时间戳 → 规范 ISO；0/非有限值视为没有。 */
export function instantOf(at: number | undefined): string | undefined {
  if (at === undefined || !Number.isFinite(at) || at <= 0) return undefined;
  return new Date(at).toISOString();
}
