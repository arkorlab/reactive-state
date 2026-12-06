/** Parses a canonical non-negative integer property key (`'0'`, `'1'`, ...) into an index. */
export function arrayIndex(key: string): number | undefined {
  const index = Number(key);
  return Number.isSafeInteger(index) && index >= 0 && String(index) === key ? index : undefined;
}
