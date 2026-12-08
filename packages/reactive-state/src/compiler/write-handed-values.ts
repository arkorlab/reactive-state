import path from 'node:path';

import {
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isAwaitExpression,
  isBinaryExpression,
  isCallExpression,
  isConditionalExpression,
  isElementAccessExpression,
  isExpression,
  isVoidExpression,
  isParenthesizedExpression,
  isExpressionStatement,
  isIdentifier,
  isNewExpression,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isSpreadElement,
  isTaggedTemplateExpression,
  isTemplateExpression,
  type Node,
  type SourceFile,
} from 'typescript/ast';

import { globalOf, unwrapped } from './bounded.ts';
import { followed } from './cross-write-origins.ts';
import type { Held, WriteReading } from './cross-write-types.ts';
import { databaseNames, tableNames } from './database-handle.ts';
import { isKept } from './kept.ts';
import { readsBinding } from './scope.ts';
import { isScript } from './typescript.ts';
import { awaitedContext } from './write-call-returns.ts';
import {
  type HandedCallees,
  isPrimitiveConstant,
  isPrimitiveHeld,
} from './write-handed-callees.ts';
import {
  type Callees,
  holdsAsPart,
  invocationsOf,
  type Resolved,
  writesAt,
} from './write-handed-formals.ts';
import { boundMethodUse } from './write-handed-methods.ts';
import {
  changesReceiver,
  type HandedFunction,
  nativeHanded,
  nativeReceivers,
  writesReceiver,
} from './write-handed-natives.ts';
import { formalsWritten } from './write-handed-uses.ts';
import { heldByValue } from './write-origins.ts';
import { writtenBy } from './written.ts';

/**
 * What a call hands to code that may write it, which writes what it holds: an actual a function
 * the compile reads takes at a formal it may write (`write-handed-uses.ts`), `remember(viewer, id)`
 * of `function remember(target, value) { target.current = value; }` — however the call reaches it
 * (`invocationsOf`) — and every actual of a call of what may be a function of the application's the
 * compile does not read (`write-handed-callees.ts`); and, of a call that runs none it reads, what it
 * is called on and given besides, where it is given a function that may write what it is handed,
 * `[viewer].forEach((each) => { each.current = id; })`, as it is or as what it settles to. Read at
 * every call, at a module's top level too: what it is handed there may be kept, for a later call to
 * write. A constant of a primitive, the database, which the authority tracks, and a global's, which
 * the native globals' own check reads, are none of it.
 */

/** A value a call hands to code that may write it; `settled` where what it settles to may be handed too. */
export interface Handed {
  readonly value: Expression;
  readonly settled: boolean;
}

/** What `node`, a call, a construction or a tagged template, hands to code that may write it. */
export function handedValues(node: Node, callees: Callees): readonly Handed[] {
  const handed: Handed[] = [];
  let read = true;
  // What a function only answers is written where the call's answer is used: not one discarded.
  const used = !discarded(node);
  for (const { resolved, actuals, receiver, idle } of invocationsOf(node, callees)) {
    // What a `bind` no code may run is handed lands at a call that never comes.
    if (idle === true) continue;
    // What runs code the compile does not read, or none of the application's, may still call a
    // function it is given with what it holds.
    if (resolved.unread || resolved.functions.length === 0) read = false;
    for (const actual of actuals) {
      const written =
        resolved.unread ||
        resolved.functions.some((fn) => writesAt(formalsWritten(fn, callees), actual, used));
      if (written) handed.push({ value: actual.value, settled: false });
    }
    // What a borrowed call hands its function as `this`, the function may change; a method of the
    // language's bound to it, as that method uses it (`boundMethodUse`).
    if (receiver !== undefined && receiverChanged(node, receiver, resolved, callees))
      handed.push({ value: receiver, settled: false });
  }
  return read ? handed : [...handed, ...callbacksHanded(node, callees)];
}

/**
 * Whether what `node`, a call, borrows may change `receiver`, what it runs with as `this`: a method
 * of the language's `bind` binds to it, as that method uses it (`boundMethodUse`); another as it
 * reads (`changesReceiver`).
 */
function receiverChanged(
  node: Node,
  receiver: Expression,
  resolved: Resolved,
  callees: Callees,
): boolean {
  const bound = boundMethodUse(node, receiver, callees, (fn) => formalsWritten(fn, callees));
  return bound === undefined ? changesReceiver(resolved) : bound === 'writes';
}

/** Whether what `node`, a call, answers is discarded where it stands: a statement of its own, `void`. */
function discarded(node: Node): boolean {
  let at = node;
  while (isParenthesizedExpression(at.parent)) at = at.parent;
  return isExpressionStatement(at.parent) || isVoidExpression(at.parent);
}

/**
 * Whether `argument` is a function a call hands what it holds that may write it — or, where the
 * call calls it (`called`), one the compile does not read, whatever else it may be.
 */
function writesHanded(argument: Expression, called: boolean, callees: Callees): boolean {
  const { functions, unread } = callees.functionsOf(argument, []);
  const writes = functions.some((fn) => {
    const written = formalsWritten(fn, callees);
    return written.positions.size > 0 || written.returned.size > 0 || written.from !== undefined;
  });
  return writes || (called && unread);
}

/**
 * Whether a call that runs none of the application's functions may run one that writes what it is
 * given: one it is given that may (`writesHanded`) — an array's or a Promise's callback, a mapper,
 * a replacer, a timer's function, as `nativeHanded` reads them, through `call`, `apply` and
 * `Reflect.apply` too — or one the code does not write out, `handed` none.
 */
function runsWriter(handed: readonly HandedFunction[] | undefined, callees: Callees): boolean {
  return (
    handed === undefined ||
    handed.some(({ node: each, called }) => writesHanded(each, called, callees))
  );
}

/**
 * What a call that runs a function that may write what it is handed gives it besides: each argument
 * but the functions it runs, where `handed` tells them (`nativeHanded`) — a function it hands that
 * function is a value as any other, which may hold state, `setTimeout(write, 0, holder)` — and of
 * a call that tells none, each but a function.
 */
function valuesHanded(
  given: readonly Expression[],
  handed: readonly HandedFunction[] | undefined,
  callees: Callees,
): readonly Expression[] {
  const run = new Set((handed ?? []).filter(({ called }) => called).map(({ node }) => node));
  return given.flatMap((each) => {
    const value = isSpreadElement(each) ? each.expression : each;
    if (run.size > 0) return run.has(each) ? [] : [value];
    return callees.functionsOf(value, []).functions.length > 0 ? [] : [value];
  });
}

/**
 * What a call that runs code the compile does not read, or none of the application's, hands a
 * function of the application's that may write what it is handed: what it runs a function on as
 * `this` that may change that but by answering it (`nativeReceivers`, `writesReceiver`) — what it
 * answers holds what that answers, read where that answer is read — a function too; and where it
 * runs one that may write what it is handed (`runsWriter`), what it is called on, and what it is
 * given besides (`valuesHanded`), but the functions it runs, as they are or as what they settle to.
 */
function callbacksHanded(node: Node, callees: Callees): readonly Handed[] {
  if (!isCallExpression(node) && !isNewExpression(node)) return [];
  const receivers = nativeReceivers(node, callees)
    .filter(({ callback }) => writesReceiver(callees.functionsOf(callback, [])))
    .map(({ receiver }) => ({ value: receiver, settled: false }));
  const handed = nativeHanded(node, callees);
  if (!runsWriter(handed, callees)) return receivers;
  const callee = unwrapped(node.expression);
  const receiver =
    isPropertyAccessExpression(callee) || isElementAccessExpression(callee)
      ? [callee.expression]
      : [];
  const others = valuesHanded(node.arguments ?? [], handed, callees);
  return [...receivers, ...[...receiver, ...others].map((value) => ({ value, settled: true }))];
}

/** Whether `held` is the application's database, or a table of it: what a call does with it the authority tracks. */
function isDatabase(held: Held, reading: WriteReading): boolean {
  const { database } = reading;
  if (database === undefined) return false;
  return held.name === database.name && path.resolve(held.holder) === path.resolve(database.file);
}

/** The modules that hold what `node`, a call in `file`, hands to code that may write it (`writtenAcross`). */
export function handedHeld(
  node: Node,
  file: string,
  reading: WriteReading,
  callees: Callees,
): readonly Held[] {
  // Only a call, a construction or a tagged template runs a function (`invocationsOf`).
  if (!isCallExpression(node) && !isNewExpression(node) && !isTaggedTemplateExpression(node)) {
    return [];
  }
  return handedValues(node, callees).flatMap(({ value, settled }) => {
    if (isPrimitiveConstant(value, reading)) return [];
    const views = settled ? [new Map(), awaitedContext(new Map(), [0])] : [new Map()];
    return views
      .flatMap((view) => heldByValue(value, [], view))
      .flatMap((each) => followed(each, file, { reading, seen: new Set() }))
      .filter((held) => {
        return (
          !isDatabase(held, reading) &&
          !isPrimitiveHeld(held, reading) &&
          !reading.commits(node, value, held)
        );
      });
  });
}

/** What `at` is made of that it may be, or hold: members, elements, branches, what a call is given. */
function partsOf(at: Node): readonly Node[] {
  if (isObjectLiteralExpression(at)) {
    return at.properties.flatMap((member): readonly Node[] => {
      if (isPropertyAssignment(member)) return [member.initializer];
      if (isShorthandPropertyAssignment(member)) return [member.name];
      return isSpreadAssignment(member) ? [member.expression] : [];
    });
  }
  // What a call answers may be what it is given, or what a method of it is called on.
  if (isCallExpression(at) || isNewExpression(at)) {
    const callee = unwrapped(at.expression);
    const receiver =
      isPropertyAccessExpression(callee) || isElementAccessExpression(callee)
        ? [callee.expression]
        : [];
    return [...receiver, ...(at.arguments ?? [])];
  }
  if (isTaggedTemplateExpression(at)) {
    return isTemplateExpression(at.template)
      ? at.template.templateSpans.map((span) => span.expression)
      : [];
  }
  if (
    isPropertyAccessExpression(at) ||
    isElementAccessExpression(at) ||
    isSpreadElement(at) ||
    isAwaitExpression(at)
  )
    return [at.expression];
  const parts: Node[] = [];
  if (isArrayLiteralExpression(at) || isConditionalExpression(at) || isBinaryExpression(at)) {
    at.forEachChild((child) => {
      if (holdsAsPart(at, child)) parts.push(child);
    });
  }
  return parts;
}

/** The names a value may be, or hold as a part (`partsOf`): each part of it, as it is written, once. */
function rootsOf(value: Node): readonly Identifier[] {
  const roots: Identifier[] = [];
  const pending: Node[] = [value];
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    const at = isExpression(each) ? unwrapped(each) : each;
    if (isIdentifier(at)) {
      if (readsBinding(at)) roots.push(at);
    } else {
      pending.push(...partsOf(at));
    }
  }
  return roots;
}

/** The names each file holds the application's database by, or a table of it, read once. */
const DATABASE_NAMES = new WeakMap<SourceFile, ReadonlySet<string>>();

/** The names `sourceFile` holds the application's database by (`databaseNames`), or a table of it (`tableNames`). */
function databaseNamesOf(sourceFile: SourceFile, reading: WriteReading): ReadonlySet<string> {
  const { database } = reading;
  if (database === undefined) return new Set();
  let names = DATABASE_NAMES.get(sourceFile);
  if (names === undefined) {
    const handlesOf = (each: SourceFile): ReadonlySet<string> =>
      databaseNames(each, database, (specifier) => reading.targetOf(specifier, each.fileName));
    const tables = tableNames(sourceFile, {
      handlesOf,
      moduleOf: (specifier, from) => {
        const file = reading.targetOf(specifier, from);
        return file === undefined || !isScript(file) ? undefined : reading.parse(file);
      },
    });
    names = new Set([...handlesOf(sourceFile), ...tables]);
    DATABASE_NAMES.set(sourceFile, names);
  }
  return names;
}

/**
 * The first name of `node`'s module the module holds once (`isKept`) that `node`, a call, hands to
 * code that may write it — none the database's, which the authority tracks — read only where what
 * the call is given or called on names one.
 */
export function handedKept(node: Node, callees: HandedCallees): Identifier | undefined {
  if (!isCallExpression(node) && !isNewExpression(node) && !isTaggedTemplateExpression(node))
    return undefined;
  const database = databaseNamesOf(node.getSourceFile(), callees.reading);
  // A global's — `process.env`, `globalThis` — is the native globals' own check (`native-global-writes.ts`).
  const kept = (root: Identifier): boolean => {
    return (
      !database.has(root.text) &&
      globalOf(root) === undefined &&
      isKept(root, writtenBy) &&
      !isPrimitiveConstant(root, callees.reading)
    );
  };
  if (rootsOf(node).every((root) => !kept(root))) return undefined;
  return handedValues(node, callees)
    .flatMap(({ value }) => rootsOf(value))
    .find((root) => kept(root));
}
