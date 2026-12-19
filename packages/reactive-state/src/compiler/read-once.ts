/**
 * `read`, whose answer of each key is kept as long as the key is: of a thing that never changes — a
 * node of the syntax, a plan, what a plan is checked with — and that many questions are asked of,
 * the answer is worked out once.
 */
export function readOnce<Key extends WeakKey, Value>(
  read: (key: Key) => Value,
): (key: Key) => Value {
  const known = new WeakMap<Key, { readonly value: Value }>();
  return (key) => {
    const held = known.get(key);
    if (held !== undefined) return held.value;
    const value = read(key);
    known.set(key, { value });
    return value;
  };
}
