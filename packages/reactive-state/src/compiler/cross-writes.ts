import {
  type CallExpression,
  type Expression,
  isCallExpression,
  isArrowFunction,
  isElementAccessExpression,
  isPropertyAccessExpression,
  type Node,
} from 'typescript/ast';

import { bodyMakerReading } from './body-makers.ts';
import { handedBodyHolders } from './body-streams.ts';
import { unwrapped } from './bounded.ts';
import { browserOnlyIn } from './browser-only.ts';
import { prepareClonedBodies } from './clone-body-streams.ts';
import { importedCloneSources } from './clone-import-captures.ts';
import { boundCallsOf } from './cross-bound-calls.ts';
import { type BorrowedCall, borrowedCallsOf, ownCallerBefore } from './cross-calls.ts';
import { loadsComputedAt } from './cross-computed-loads.ts';
import { declaredName } from './cross-declarations.ts';
import { evaluatedImportsAt } from './cross-eval.ts';
import { exportedValue, exportsEquals } from './cross-exports.ts';
import { functionNodes, lentMethods } from './cross-functions.ts';
import { importedClasses } from './cross-imported-classes.ts';
import { importedRawBufferWrites } from './cross-imported-raw-buffer.ts';
import { type MethodReading, methodsAt } from './cross-methods.ts';
import * as native from './cross-native-callables.ts';
import { nativeChanges } from './cross-native-callables.ts';
import { hasSourceDispatch, prepareSourceDispatch } from './cross-native.ts';
import { changedReferences } from './cross-targets.ts';
import { followed, originsOf } from './cross-write-origins.ts';
import type { Held, Written, WriteReading } from './cross-write-types.ts';
import { decoderReadHolders, prepareDecoderStreams } from './decoder-streams.ts';
import { unresolvedFactoryIn } from './factory-answer-sources.ts';
import { runsPerCall } from './kept-code.ts';
import { calleeOf, type Invocation, isInvocation } from './method-invocations.ts';
import { type MethodWritePath, methodWritePaths } from './method-write-paths.ts';
import { nativeMethodSources } from './native-body-writes.ts';
import {
  objectInputWrittenKey,
  type ObjectInputWrite,
  prepareObjectInputWrites,
} from './native-object-input-writes.ts';
import { prepareRegExpIndices, withoutRegExpIndices } from './native-regexp-indices.ts';
import { importedRegExpChanges } from './native-regexp-writes.ts';
import { nativeTextPatternTargets } from './native-text-pattern-writes.ts';
import { requestInitializedFiles } from './request-load-initialization.ts';
import { isScript } from './typescript.ts';
import { membersOff } from './write-await-selections.ts';
import { knownKeys } from './write-binding-paths.ts';
import { awaitedContext } from './write-call-returns.ts';
import { copyOriginContext } from './write-copy-context.ts';
import { importsIn, type Keys } from './write-declarations.ts';
import { handedCallees } from './write-handed-callees.ts';
import { handedHeld } from './write-handed-values.ts';
import { heldFunctions } from './write-held-functions.ts';
import { followGivenUpIn, type HeldImport, heldByValue, loadsModules } from './write-origins.ts';
import { methodOf, writtenBy } from './written.ts';

export type { Held, Written, WriteReading } from './cross-write-types.ts';

/**
 * What a module of the application's writes, between calls, of what another module holds — through
 * its import of it: what one request's code leaves there for a request after it, of another route's
 * perhaps, to read. A route's own code writing what it reads is read where the route reaches it
 * (`Reach.keptIn`); a write made from a module the route never reaches is read here, of every module
 * the application runs — but in the code of the browser alone (`browserOnlyIn`), which writes each
 * browser's own copy of the module.
 *
 * A write is what the route's own check takes for one (`kept`): an assignment, `++`, `delete`, a
 * method or a global's function that changes what it is given, and a call of a method that writes
 * `this` — the declaring module's, where the method is another module's. It is the holder's however
 * the writer reaches what it writes: through any name that holds the import (`write-origins.ts`),
 * through a module that exports it again (`export { box } from`, `export * from`, an import exported
 * again, `export * as boxes from`, an object it is put in, a namespace it declares, `export namespace
 * holders { export const current = box }`), or as a member of a namespace (`state.box`) — the module
 * that declares it holds it, each key the write reads taken in turn where it names an object's
 * member, a declared namespace's or a module's namespace's export (`holders.state.box`). Where the
 * compile cannot tell which module a namespace's member is of, every module the namespace exports
 * anything of holds it.
 */

function methodWrites(node: Node, file: string, reading: WriteReading): readonly Held[] {
  if (!isInvocation(node)) {
    return [];
  }
  const textHeld = isCallExpression(node) ? textPatternWrites(node, file, reading) : [];
  const borrowedHeld = isCallExpression(node)
    ? [...borrowedCallsOf(node), ...boundCallsOf(node)].flatMap((borrowed) =>
        borrowedWrites(node, borrowed, file, reading),
      )
    : [];
  const method = methodOf(node);
  const callee = unwrapped(calleeOf(node));
  if (
    method === undefined ||
    !(isPropertyAccessExpression(callee) || isElementAccessExpression(callee))
  ) {
    return [...borrowedHeld, ...textHeld];
  }
  const imports = heldByValue(callee.expression, []);
  const local = methodsAt(callee.expression, [], {
    bases: (base) => importedClasses(base, reading),
    classes: (made) => importedClasses(made, reading),
  });
  const roots = imports.flatMap((each) => methodReceiver(each, file, reading));
  // A receiver of no own method of the name may run one a module lends it, as `this`.
  const lent = local.has(method) ? [] : lentMethods(callee.expression, method);
  const lentPaths =
    lent.length === 0 ? [] : methodWritePaths(new Map([[method, lent]]), method, node);
  return [
    ...borrowedHeld,
    ...textHeld,
    ...receiverWrites(methodWritePaths(local, method, node), [], callee.expression, { reading }),
    ...receiverWrites(lentPaths, roots, callee.expression, { reading }),
    ...roots.flatMap((held) =>
      writesByMethod(held, method, { call: node, receiver: callee.expression }, reading),
    ),
  ];
}

/** Native text calls add their imported pattern's existing symbol-method index writes. */
function textPatternWrites(
  call: CallExpression,
  file: string,
  reading: WriteReading,
): readonly Held[] {
  return nativeTextPatternTargets(call).flatMap(({ pattern, method }): readonly Held[] => {
    return heldByValue(pattern, [])
      .flatMap((each) => methodReceiver(each, file, reading))
      .filter((held) => importedRegExpChanges(held, method, reading));
  });
}

/** An imported method receiver: an exported value, including `export =`, never an ordinary namespace. */
function methodReceiver(each: HeldImport, file: string, reading: WriteReading): readonly Held[] {
  if (each.imported.name === '*') {
    const target = reading.targetOf(each.imported.specifier, file);
    if (target === undefined || !isScript(target) || !exportsEquals(reading.parse(target))) {
      return [];
    }
  }
  return followed(each, file, { reading, seen: new Set() });
}

/**
 * The methods `this` is what `held` names of its module (`methodsOf`): of the name the module
 * declares it by, or of what it exports as its default — `export default box`, `export default new
 * ViewerBox()` — and of an instance it makes of a class another module declares, of that module's
 * class (`madeOf`); `observed` hears of each selected receiver a construction or a call makes.
 */
function exportedMethods(
  held: Held,
  reading: WriteReading,
  observed: Pick<MethodReading, 'called' | 'constructed' | 'selected'> = {},
): ReadonlyMap<string, readonly Node[]> {
  if (!isScript(held.holder)) {
    return new Map();
  }
  const sourceFile = reading.parse(held.holder);
  const value = declaredName(sourceFile, held.name) ?? exportedValue(sourceFile, held.name);
  if (value === undefined) {
    return new Map();
  }
  return methodsAt(value, held.path, {
    bases: (base) => importedClasses(base, reading),
    classes: (made) => importedClasses(made, reading),
    ...observed,
  });
}

/**
 * Whether `method` of what `held` is, called at `call`, writes through `this`, or changes the
 * native object a construction or a factory made there (`nativeMethodSources`).
 */
function writesByMethod(
  held: Held,
  method: string,
  invocation: { readonly call: Invocation; readonly receiver: Expression },
  reading: WriteReading,
): readonly Held[] {
  const { methods, changes } = nativeMethodSources(method, invocation.call, reading, (observed) =>
    exportedMethods(held, reading, observed),
  );
  const paths = methodWritePaths(methods, method, invocation.call);
  return [
    ...(changes || importedRegExpChanges(held, method, reading) ? [held] : []),
    ...receiverWrites(paths, [held], invocation.receiver, { reading }),
  ];
}

/**
 * Every body a resolved imported callable may be, including methods on nested receivers and the
 * instance methods a class's `prototype` holds (`functionNodes`).
 */
function callableNodes(held: Held, reading: WriteReading, uncertain = false): readonly Node[] {
  const method = held.path.at(-1);
  if (method !== undefined) {
    const methods =
      exportedMethods({ ...held, path: held.path.slice(0, -1) }, reading).get(method) ?? [];
    return held.path.includes('prototype')
      ? [...methods, ...heldFunctions(held, reading, held.path)]
      : methods;
  }
  return [
    ...heldFunctions(held, reading, []),
    ...(uncertain ? heldFunctions(held, reading, [undefined]) : []),
  ];
}

/** The actual receiver of a source method borrowed through call or apply, if its body writes this. */
function borrowedWrites(
  call: CallExpression,
  borrowed: BorrowedCall,
  file: string,
  reading: WriteReading,
): readonly Held[] {
  const caller = borrowed.caller ?? call;
  const sources = heldOf(borrowed.source, file, reading, { keys: borrowed.sourceKeys });
  const receivers = heldOf(borrowed.receiver, file, reading, { keys: borrowed.receiverKeys });
  const cloned =
    borrowed.sourceKeys.length === 0 && native.nativeCloneCall(borrowed.source, reading)
      ? receivers.flatMap((held) =>
          writesByMethod(held, 'clone', { call, receiver: borrowed.receiver }, reading),
        )
      : [];
  const localWrites = functionNodes(borrowed.source, borrowed.sourceKeys).flatMap((local) => {
    return isArrowFunction(local) || ownCallerBefore(local, caller)
      ? []
      : receiversWrittenBy(
          local,
          receivers,
          { call, receiver: borrowed.receiver, keys: borrowed.receiverKeys },
          reading,
        );
  });
  return [
    ...borrowedRegExpWrites(borrowed, receivers, reading),
    ...cloned,
    ...localWrites,
    ...sources.flatMap((source) => {
      return callableNodes(source, reading, borrowed.sourceKeys.includes(undefined)).flatMap(
        (method) => {
          if (ownCallerBefore(method, caller)) {
            return [];
          }
          const targets = isArrowFunction(method)
            ? [{ ...source, path: source.path.slice(0, -1) }]
            : receivers;
          return receiversWrittenBy(
            method,
            targets,
            {
              call,
              receiver: isArrowFunction(method) ? undefined : borrowed.receiver,
              keys: borrowed.receiverKeys,
            },
            reading,
          );
        },
      );
    }),
  ];
}

/** A selected native exec or test retains the same imported receiver as its ordinary method form. */
function borrowedRegExpWrites(
  borrowed: BorrowedCall,
  receivers: readonly Held[],
  reading: WriteReading,
): readonly Held[] {
  if (borrowed.sourceKeys.length > 0) return [];
  const method = native.nativeRegExpMethod(borrowed.source, reading);
  return method === undefined
    ? []
    : receivers.filter((held) => importedRegExpChanges(held, method, reading));
}

/** Source method receivers whose retained values the invoked body changes. */
function receiversWrittenBy(
  method: Node,
  receivers: readonly Held[],
  invocation: {
    readonly receiver: Expression | undefined;
    readonly call: CallExpression;
    readonly keys?: Keys;
  },
  reading: WriteReading,
): readonly Held[] {
  return receivers.flatMap((target) => {
    const paths = methodWritePaths(exportedMethods(target, reading), method, invocation.call);
    return receiverWrites(paths, [target], invocation.receiver, {
      reading,
      keys: invocation.keys ?? [],
    });
  });
}

/** Concrete imports selected by source `this` writes; shell writes retain the original receiver. */
function receiverWrites(
  paths: readonly MethodWritePath[],
  roots: readonly Held[],
  receiver: Expression | undefined,
  context: { readonly reading: WriteReading; readonly keys?: Keys },
): readonly Held[] {
  const { reading } = context;
  return paths.flatMap(({ path, receiver: projected, awaitedAt = [] }) => {
    const actual = projected ?? receiver;
    const selected = projected === undefined ? (context.keys ?? []) : [];
    const held =
      projected === undefined
        ? roots
        : heldOf(projected, projected.getSourceFile().fileName, reading);
    if (path.length === 0) return held;
    const keys: string[] = [];
    for (const key of path) {
      if (key === undefined) break;
      keys.push(key);
    }
    if (actual !== undefined) {
      const file = actual.getSourceFile().fileName;
      const offsets = awaitedAt.map((offset) => offset + selected.length);
      const receiverSelection = membersOff(actual, offsets);
      const selectedOffsets = receiverSelection.awaitedAt;
      const selectedLength = receiverSelection.keys.length + selected.length + keys.length;
      return heldByValue(
        actual,
        knownKeys([...selected, ...keys]),
        awaitedContext(new Map(), offsets),
      ).flatMap((each) => {
        return followed(each, file, {
          reading,
          seen: new Set(),
          awaitedAt: selectedOffsets
            .map((offset) => offset + each.path.length - selectedLength)
            .filter((offset) => offset >= 0),
        });
      });
    }
    return held.flatMap((root) => {
      return (
        originsOf(root.holder, root.name, { reading, seen: new Set() }, [...root.path, ...keys]) ??
        []
      );
    });
  });
}

/** The modules that hold what `value`, of `file`, is or holds of another module's. */
function heldOf(
  value: Expression,
  file: string,
  reading: WriteReading,
  { keys = [], operation }: { readonly keys?: Keys; readonly operation?: Node } = {},
): readonly Held[] {
  return heldByValue(value, knownKeys(keys), copyOriginContext(operation, value)).flatMap((each) =>
    followed(each, file, { reading, seen: new Set() }),
  );
}

/** Source dispatch retains the existing receiver selection and native callable identity checks. */
function sourceDispatches(
  node: Node,
  callee: Expression | undefined,
  written: Node | undefined,
  reading: WriteReading,
): boolean {
  return (
    isInvocation(node) &&
    callee !== undefined &&
    (isPropertyAccessExpression(callee) || isElementAccessExpression(callee)) &&
    written === callee.expression &&
    hasSourceDispatch(callee.expression, methodOf(node) ?? '', reading)
  );
}

/** The modules that hold what a write at `node`, in `file`, changes of another module's. */
function heldWrittenAt(
  node: Node,
  file: string,
  reading: WriteReading,
  startup = false,
): readonly Held[] {
  if (!startup && !runsPerCall(node)) {
    return [];
  }
  const written = writtenBy(node);
  const callee = isInvocation(node) ? unwrapped(calleeOf(node)) : undefined;
  const sourced = sourceDispatches(node, callee, written, reading);
  const changed = [
    ...nativeChanges(node, sourced ? [] : changedReferences(node, written), reading),
    ...importedRawBufferWrites(node, written, reading),
  ];
  if (callee === undefined && changed.length === 0) {
    return [];
  }
  const held: Held[] = [];
  for (const target of changed) {
    const holders = heldOf(target, file, reading, { operation: node });
    held.push(...holders.filter((each) => !reading.commits(node, target, each)));
  }
  if (isCallExpression(node)) {
    for (const { value, keys } of native.nativeTransferSelections(node, reading)) {
      const holders = heldOf(value, file, reading, { keys });
      held.push(...holders.filter((each) => !reading.commits(node, value, each)));
    }
  }
  if (callee !== undefined && (written === undefined || sourced)) {
    const receiver =
      isPropertyAccessExpression(callee) || isElementAccessExpression(callee)
        ? callee.expression
        : callee;
    const methods = methodWrites(node, file, reading);
    held.push(...methods.filter((each) => !reading.commits(node, receiver, each)));
  }
  return held;
}

/** The same imported-write analysis includes startup effects before a primitive input can be boxed quietly. */
function collectObjectInputWrites(
  files: readonly string[],
  reading: WriteReading,
): readonly ObjectInputWrite[] {
  const writes: ObjectInputWrite[] = [];
  for (const file of files) {
    // A module that imports nothing may still replace its own primitive input through a local call.
    const source = reading.parse(file);
    const skips = browserOnlyIn(source);
    const visit = (node: Node): void => {
      if (skips(node)) return;
      const key = objectInputWrittenKey(node);
      for (const held of heldWrittenAt(node, file, reading, true))
        writes.push({ ...held, path: [...held.path, key] });
      node.forEachChild(visit);
    };
    source.forEachChild(visit);
  }
  return writes;
}

/**
 * The files of `files` a follow of a name was given up in (`followGivenUpIn`): each holds what the
 * walk does not know, and may write anything, as code the walk does not follow may.
 */
function givenUpIn(files: readonly string[], reading: WriteReading): readonly string[] {
  return files.filter((file) => followGivenUpIn(reading.parse(file)));
}

/**
 * Each name a module of `files` writes between calls of what it imports, by the module that holds
 * the name: the first such write found of each.
 */
export function writtenAcross(
  files: Iterable<string>,
  reading: WriteReading,
): ReadonlyMap<string, Written> {
  const written = new Map<string, Written>();
  const allFiles = [...files];
  withoutRegExpIndices(reading, () => {
    native.prepareImportedNativeCalls(reading);
    prepareSourceDispatch(allFiles, reading);
    prepareDecoderStreams(allFiles, reading);
    prepareClonedBodies(allFiles, reading, (owner) =>
      importedCloneSources(heldOf(owner, owner.getSourceFile().fileName, reading), reading),
    );
  });
  prepareRegExpIndices(allFiles, reading);
  prepareObjectInputWrites(reading, () =>
    withoutRegExpIndices(reading, () => collectObjectInputWrites(allFiles, reading)),
  );
  const nativePathOf = (source: Expression): string | undefined =>
    native.importedNativePath(source, reading);
  const makesBody = bodyMakerReading(nativePathOf);
  const unknownWriters = new Set<string>();
  const lateFiles = requestInitializedFiles(allFiles, reading);
  // What other modules do with what a module declares is in sight: they are all read.
  const callees = handedCallees(reading, allFiles);
  for (const file of allFiles) {
    const sourceFile = reading.parse(file);
    // A module that imports nothing, by a declaration or as it runs, writes nothing of another's.
    if (importsIn(sourceFile).size === 0 && !loadsModules(sourceFile)) {
      continue;
    }
    const skips = browserOnlyIn(sourceFile);
    const visit = (node: Node): void => {
      if (skips(node)) return;
      if (loadsComputedAt(node, lateFiles.has(file))) unknownWriters.add(file);
      const held = [
        ...heldWrittenAt(node, file, reading, lateFiles.has(file)),
        ...handedHeld(node, file, reading, callees),
        ...evaluatedImportsAt(node, lateFiles.has(file)).flatMap((each) =>
          followed(each, file, { reading, seen: new Set() }),
        ),
        ...decoderReadHolders(node, (value) => heldOf(value, file, reading), reading),
        ...handedBodyHolders(node, (value) => heldOf(value, file, reading), reading, {
          sourceOf: (owner) => {
            const source = reading.parse(owner.holder);
            return declaredName(source, owner.name) ?? exportedValue(source, owner.name);
          },
          nativePathOf,
          makesBody,
        }),
      ];
      for (const { holder, name } of held) {
        if (!written.has(holder)) {
          written.set(holder, { holder, name, writer: file });
        }
      }
      node.forEachChild(visit);
    };
    sourceFile.forEachChild(visit);
  }
  for (const file of givenUpIn(allFiles, reading)) unknownWriters.add(file);
  // A computed target may initialize a writer outside the visible import graph.
  // Reader roots remain possible targets without a static path to this loader.
  const [unknownWriter] = unknownWriters;
  const unknownFactoryWriter = allFiles.find((file) => unresolvedFactoryIn(reading.parse(file)));
  const writer = unknownWriter ?? unknownFactoryWriter;
  if (writer !== undefined) {
    for (const holder of allFiles) {
      if (!written.has(holder)) {
        written.set(holder, {
          holder,
          name: '*',
          writer,
          ...(unknownWriter === undefined && { possible: true as const }),
        });
      }
    }
  }
  return written;
}
