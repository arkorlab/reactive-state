/** Every name of `parts`, each once: what two parts of a middleware read, together. */
export function unionOf(...parts: readonly (Iterable<string> | undefined)[]): Set<string> {
  const union = new Set<string>();
  for (const part of parts) {
    if (part !== undefined) {
      for (const name of part) {
        union.add(name);
      }
    }
  }
  return union;
}
