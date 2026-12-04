/**
 * A validated rendering's own data in observable key order, with arrays distinct from records.
 * Canonical hashing of this representation executes no inherited serialization or traversal hooks.
 * Props and protocol identities keep their independent canonical ordering.
 */
export function orderedRendering(value: unknown): unknown {
  if (typeof value !== 'object' || value === null) return value;
  const entries: unknown[] = [];
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      const item: unknown = Object.getOwnPropertyDescriptor(value, String(index))?.value;
      entries.push(orderedRendering(item));
    }
    return ['array', entries];
  }
  for (const key of Object.keys(value)) {
    const item: unknown = Object.getOwnPropertyDescriptor(value, key)?.value;
    if (item !== undefined) entries.push([key, orderedRendering(item)]);
  }
  return ['object', entries];
}
