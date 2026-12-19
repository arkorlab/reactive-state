import { isIdentifier, isTypeAssertion, type Node, type SourceFile } from 'typescript/ast';

import { BUILT_INS, PLATFORM_ALIKE } from './built-ins.ts';
import { runsInBrowser } from './closed-browser.ts';
import { type Carried, carriedBy, isMember, memberName, originsOf } from './closed-kept-carried.ts';
import { namedBy } from './closed-kept-names.ts';
import { GLOBAL_OBJECTS } from './code-globals.ts';
import { firstIn } from './first-runs.ts';
import { isTypeWrapper } from './kept-code.ts';

/**
 * What of the globals a module writes and reads, by name, as the closed rule of what one module
 * writes of another's reads it (`closed-writes.ts`): a global is named by its own name — `console`
 * of `console.log = …` — or, of the global object (`globalThis`, `window`, `self`, `global`), by
 * the member written or read off it, `KEY` of `globalThis.KEY`; and `process.env` by that. A write
 * of the global object by a key the code does not write, or of it whole — `globalThis[key]`,
 * `Object.assign(globalThis, …)`, the object handed on — or into a prototype of the language's or
 * the platform's, `Array.prototype.x = …`, is of every name.
 */

/** The member of `process` a write is named apart by: the environment. */
const ENVIRONMENT = 'env';

/** The name a write of the environment is given. */
const ENVIRONMENT_NAME = 'process.env';

/** What each module reads of the globals by name, in the order it reads them, read once. */
const READS = new WeakMap<SourceFile, readonly string[]>();

/** The name a global `root` is read or written by, of the key read off it: none of every name. */
function globalName(root: string, key: string | null | undefined): string | undefined {
  if (GLOBAL_OBJECTS.has(root)) {
    return typeof key === 'string' ? key : undefined;
  }
  return root === 'process' && key === ENVIRONMENT ? ENVIRONMENT_NAME : root;
}

/**
 * The name a write of `carried`, a global's value, writes (see above): none of every name — by a
 * key the code does not write, of the global object whole, into a prototype of a built-in's.
 */
export function globalWritten(carried: Carried): string | undefined {
  // A member of the global object is the global of its name, of what is read off it in turn, as a
  // read of it is named: `process.env` of `globalThis.process.env.MODE = …`.
  const throughObject = GLOBAL_OBJECTS.has(carried.name.text);
  const root = throughObject ? carried.key : carried.name.text;
  if (typeof root !== 'string') {
    return undefined;
  }
  const key = throughObject ? carried.nextKey : carried.key;
  const builtIn = BUILT_INS.has(root) || PLATFORM_ALIKE.has(root);
  return builtIn && key === 'prototype' ? undefined : globalName(root, key);
}

/** Whether `carried` is the global object itself: `globalThis`, `window`, `self`, `global`. */
function isGlobalObject(carried: Carried): boolean {
  return carried.whole && carried.held.kind === 'global' && GLOBAL_OBJECTS.has(carried.name.text);
}

/**
 * What `node` is read as, past the parentheses, the type assertions and the `!` around it, which
 * keep the value they wrap: `(process as any)` of `(process as any).env`.
 */
function wrappedOf(node: Node): Node {
  let outer = node;
  let { parent } = outer;
  while ((isTypeWrapper(parent) || isTypeAssertion(parent)) && parent.expression === outer) {
    outer = parent;
    ({ parent } = outer);
  }
  return outer;
}

/**
 * The member read off `node`, past what wraps it (`wrappedOf`) — `env` of `(process).env`, as a
 * write's key is read; none of no member read by a name.
 */
function keyAfter(node: Node): string | undefined {
  const read = wrappedOf(node);
  const { parent } = read;
  return isMember(parent) && parent.expression === read ? memberName(parent) : undefined;
}

/** The name of a global `node` reads, where it reads one by a name the code writes. */
function readAt(node: Node): string | undefined {
  if (isIdentifier(node)) {
    const named = namedBy(node);
    if (
      named === undefined ||
      !('held' in named) ||
      named.held.kind !== 'global' ||
      named.held.settled ||
      GLOBAL_OBJECTS.has(node.text)
    ) {
      return undefined;
    }
    return globalName(node.text, keyAfter(node));
  }
  if (!isMember(node)) {
    return undefined;
  }
  // A member of the global object, by its name, an alias of it within the function or a name the
  // module gives it, named as the global of its name is: `process.env` of `globalThis.process.env`.
  const global = carriedBy(node.expression, (each) =>
    originsOf(each).some((origin) => isGlobalObject(origin)),
  );
  const name = global === undefined ? undefined : memberName(node);
  return name === undefined ? undefined : globalName(name, keyAfter(node));
}

/**
 * The globals `sourceFile` reads by name (see above), outside the code of the browser alone
 * (`runsInBrowser`), each once, in the order it first reads them: read once.
 */
export function globalReadsOf(sourceFile: SourceFile): readonly string[] {
  let reads = READS.get(sourceFile);
  if (reads === undefined) {
    const found = new Set<string>();
    firstIn(
      [sourceFile],
      (node) => {
        const name = readAt(node);
        if (name !== undefined) {
          found.add(name);
        }
      },
      runsInBrowser,
    );
    reads = [...found];
    READS.set(sourceFile, reads);
  }
  return reads;
}
