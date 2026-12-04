import type { SourceFile } from 'typescript/ast';

import type { WriteReading } from './cross-write-types.ts';

/** A resolver-dependent answer is cached only within its own application graph. */
export function nativeGlobalCache(
  legacy: WeakMap<SourceFile, ReadonlySet<string>>,
  graphs: WeakMap<WriteReading, WeakMap<SourceFile, ReadonlySet<string>>>,
  reading: WriteReading | undefined,
): WeakMap<SourceFile, ReadonlySet<string>> {
  if (reading === undefined) return legacy;
  const known = graphs.get(reading);
  if (known !== undefined) return known;
  const created = new WeakMap<SourceFile, ReadonlySet<string>>();
  graphs.set(reading, created);
  return created;
}

const WRITES = new WeakMap<SourceFile, ReadonlySet<string>>();
const LATE_WRITES = new WeakMap<SourceFile, ReadonlySet<string>>();
const WRITES_BY_READER = new WeakMap<WriteReading, WeakMap<SourceFile, ReadonlySet<string>>>();
const LATE_WRITES_BY_READER = new WeakMap<WriteReading, WeakMap<SourceFile, ReadonlySet<string>>>();

/** Request and late-initialization scans of one source cannot share a cache entry. */
export function nativeGlobalWriterCache(
  reading: WriteReading | undefined,
): WeakMap<SourceFile, ReadonlySet<string>> {
  return nativeGlobalCache(WRITES, WRITES_BY_READER, reading);
}

/** The same source evaluated during request initialization has a separate cache. */
export function nativeGlobalLateWriterCache(
  reading: WriteReading | undefined,
): WeakMap<SourceFile, ReadonlySet<string>> {
  return nativeGlobalCache(LATE_WRITES, LATE_WRITES_BY_READER, reading);
}
