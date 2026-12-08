import {
  isElementAccessExpression,
  isExpression,
  isPropertyAccessExpression,
  type Node,
  type SourceFile,
} from 'typescript/ast';

import { browserOnlyIn } from './browser-only.ts';
import type { WriteReading } from './cross-write-types.ts';
import { environmentFormalWrite } from './environment-formal-writes.ts';
import { importedEnvironmentHandoff } from './environment-imported-handoffs.ts';
import { replacesProcessEnvironment } from './environment-process-replacements.ts';
import { environmentProcessSource } from './environment-process-source.ts';
import { runsPerCall } from './kept-code.ts';
import { isScript } from './typescript.ts';
import { firstIn } from './untracked-reads.ts';
import { writtenArgumentBy, writtenBy } from './written.ts';

/** Request-time environment writes and reads share the process-wide native environment. */

const ENVIRONMENT = 'process.env';
const WRITES = new WeakMap<SourceFile, boolean>();
const LATE_WRITES = new WeakMap<SourceFile, boolean>();
const READS = new WeakMap<SourceFile, boolean>();
const WRITES_BY_READER = new WeakMap<WriteReading, WeakMap<SourceFile, boolean>>();
const LATE_WRITES_BY_READER = new WeakMap<WriteReading, WeakMap<SourceFile, boolean>>();
const READS_BY_READER = new WeakMap<WriteReading, WeakMap<SourceFile, boolean>>();

/** An imported helper's environment identity belongs to its application resolution graph. */
function graphCache(
  legacy: WeakMap<SourceFile, boolean>,
  graphs: WeakMap<WriteReading, WeakMap<SourceFile, boolean>>,
  reading: WriteReading | undefined,
): WeakMap<SourceFile, boolean> {
  if (reading === undefined) return legacy;
  const known = graphs.get(reading);
  if (known !== undefined) return known;
  const created = new WeakMap<SourceFile, boolean>();
  graphs.set(reading, created);
  return created;
}

/** The first application module that may write native process.env between calls. */
export function environmentWriter(
  files: Iterable<string>,
  parse: (file: string) => SourceFile,
  resolver?: WriteReading,
  lateFiles: ReadonlySet<string> = new Set(),
): string | undefined {
  for (const file of files) {
    if (!isScript(file)) continue;
    const source = parse(file);
    const late = lateFiles.has(file);
    const cache = late
      ? graphCache(LATE_WRITES, LATE_WRITES_BY_READER, resolver)
      : graphCache(WRITES, WRITES_BY_READER, resolver);
    let writes = cache.get(source);
    if (writes === undefined) {
      writes =
        firstIn(
          [source],
          (node) => environmentWriteAt(node, resolver, late),
          browserOnlyIn(source),
        ) !== undefined;
      cache.set(source, writes);
    }
    if (writes) return file;
  }
  return undefined;
}

/** Whether server-rendered code may read the native environment, including a closed const alias. */
export function readsEnvironment(source: SourceFile, resolver?: WriteReading): boolean {
  const cache = graphCache(READS, READS_BY_READER, resolver);
  let reads = cache.get(source);
  if (reads === undefined) {
    reads =
      firstIn([source], (node) => environmentAt(node, resolver), browserOnlyIn(source)) !==
      undefined;
    cache.set(source, reads);
  }
  return reads;
}

/** Existing assignment and native mutation targets retain their original environment source. */
function environmentWriteAt(
  node: Node,
  resolver?: WriteReading,
  lateInitialization = false,
): string | undefined {
  const primary = writtenBy(node);
  const targets =
    primary === undefined ? writtenArgumentBy(node) : [primary, ...writtenArgumentBy(node)];
  const replacement = replacesProcessEnvironment(node, resolver);
  const handed = importedEnvironmentHandoff(
    node,
    (value) => environmentAt(value, resolver) !== undefined,
  );
  if (!replacement && !handed && targets.length === 0) return undefined;
  if (!lateInitialization && !runsPerCall(node)) return undefined;
  return replacement ||
    handed ||
    targets.some((target) => {
      return (
        environmentAt(target, resolver) !== undefined ||
        environmentFormalWrite(
          node,
          target,
          (value) => environmentAt(value, resolver) !== undefined,
        )
      );
    })
    ? ENVIRONMENT
    : undefined;
}

/** A computed child key still writes the environment whose original receiver is known. */
function environmentAt(node: Node, resolver?: WriteReading): string | undefined {
  let at = node;
  while (isExpression(at)) {
    if (environmentProcessSource(at, 'environment', resolver) === 'environment') return ENVIRONMENT;
    if (!isPropertyAccessExpression(at) && !isElementAccessExpression(at)) break;
    at = at.expression;
  }
  return undefined;
}
