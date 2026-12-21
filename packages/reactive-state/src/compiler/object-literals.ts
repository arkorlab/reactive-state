import type { PropertyPaths } from '../program.ts';
import { literal } from './splice.ts';

/** Object literals the compile writes of maps of its own: of ids, of names, of the paths a client reads. */

/**
 * A key of a map the compile writes, as an object literal writes it: computed for `__proto__` — a
 * component's or a module's id may be one — which, written as it is, sets the object's prototype.
 */
export function keyOf(key: string): string {
  return key === '__proto__' ? `[${literal(key)}]` : literal(key);
}

/** An object literal of `record`, of each value as `write` writes it, on one line. */
export function objectLiteral<Value>(
  record: Readonly<Record<string, Value>>,
  write: (value: Value) => string,
): string {
  const entries = Object.entries(record).map(([name, value]) => `${keyOf(name)}: ${write(value)}`);
  return `{ ${entries.join(', ')} }`;
}

/** The paths of each prop a client reads, as an object literal writes them. */
export function pathsLiteral(paths: PropertyPaths): string {
  return objectLiteral(paths, (each) => JSON.stringify(each));
}
