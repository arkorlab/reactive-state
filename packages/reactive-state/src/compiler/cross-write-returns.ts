import type { Expression, Node, SourceFile } from 'typescript/ast';

import { ownCallerBefore } from './cross-calls.ts';
import { declaredName } from './cross-declarations.ts';
import {
  type Exported,
  exportedValue,
  exportsEquals,
  exportsOf,
  selectedExportPath,
  starredOf,
} from './cross-exports.ts';
import { functionSources } from './cross-functions.ts';
import type { Held, WriteReading } from './cross-writes.ts';
import { handedValues, yieldedAnswers, yieldsUnmapped } from './generator-yields.ts';
import { importsOf, requiredOf } from './imported-modules.ts';
import { isScript } from './typescript.ts';
import { type CallFrame, framesKey } from './write-call-frames.ts';
import {
  callableAnswers,
  containedContext,
  elementContext,
  framedActuals,
  framedContext,
  returnedContext,
  shiftedContext,
} from './write-call-returns.ts';
import { importsIn } from './write-declarations.ts';
import { elementArguments } from './write-element-arguments.ts';
import { type HeldImport, heldByValue } from './write-origins.ts';
import { returnedArguments } from './write-return-arguments.ts';
import { untracedAnswer } from './write-untraced-answers.ts';
import { untracedArguments } from './write-untraced-arguments.ts';

interface Selection {
  readonly file: string;
  readonly name: string;
  readonly path: readonly string[];
}

interface Resolving {
  readonly reading: WriteReading;
  readonly seen: Set<string>;
  readonly returns?: Set<string>;
}

const LIMIT = { follows: 32 } as const;

/** The source functions and direct callable import edges of one selected export. */
function exportedCallables(
  exported: Exported,
  source: SourceFile,
  path: readonly string[],
): ReturnType<typeof functionSources> {
  const prefix = exported.path ?? [];
  if (prefix.some((key, at) => key !== undefined && path[at] !== undefined && key !== path[at]))
    return { functions: [], imports: [], opaque: false };
  const selected = path.slice(prefix.length);
  if (exported.imported !== undefined)
    return {
      functions: [],
      imports: [{ imported: exported.imported, path: selected }],
      opaque: false,
    };
  const value =
    exported.local === undefined
      ? (exported.value ?? exportedValue(source, exported.name))
      : declaredName(source, exported.local);
  const imported = exported.local === undefined ? undefined : importsIn(source).get(exported.local);
  if (value === undefined && imported !== undefined)
    return { functions: [], imports: [{ imported, path: selected }], opaque: false };
  return value === undefined
    ? { functions: [], imports: [], opaque: false }
    : functionSources(value, selectedExportPath(exported, selected));
}

/** The selected export name and keys, including CommonJS whole exports. */
function selectedModule(each: Selection, source: SourceFile): Selection {
  if (!exportsEquals(source)) return each;
  const path = ['*', 'default', 'export='].includes(each.name)
    ? each.path
    : [each.name, ...each.path];
  return { ...each, name: 'export=', path };
}

/** The source edge one callable import selects, in the module that supplied that import. */
function importedSelection(
  edge: { readonly imported: HeldImport['imported']; readonly path: readonly string[] },
  from: string,
  reading: WriteReading,
): readonly Selection[] {
  const file = reading.targetOf(edge.imported.specifier, from);
  return file === undefined ? [] : [{ file, name: edge.imported.name, path: edge.path }];
}

/** One module step follows only selected callable values, beside direct star re-exports. */
function selectedCallables(
  each: Selection,
  reading: WriteReading,
): {
  readonly functions: readonly Node[];
  readonly next: readonly Selection[];
  readonly opaque: boolean;
} {
  if (!isScript(each.file)) return { functions: [], next: [], opaque: false };
  const source = reading.parse(each.file);
  const { name, path } = selectedModule(each, source);
  if (name === '*') {
    const [selected, ...rest] = path;
    const next = selected === undefined ? [] : [{ ...each, name: selected, path: rest }];
    return { functions: [], next, opaque: false };
  }
  const candidates = source.statements
    .flatMap((statement) => exportsOf(statement))
    .filter((exported) => exported.name === name);
  const matching = exportsEquals(source) ? candidates : candidates.slice(0, 1);
  const found = matching.map((candidate) => exportedCallables(candidate, source, path));
  const stars = name !== 'default' && candidates.length === 0 ? starredOf(source) : [];
  return {
    functions: found.flatMap((part) => part.functions),
    opaque: found.some((part) => part.opaque),
    next: [
      ...found.flatMap((part) =>
        part.imports.flatMap((edge) => importedSelection(edge, each.file, reading)),
      ),
      ...stars.flatMap((specifier) =>
        importedSelection({ imported: { specifier, name }, path }, each.file, reading),
      ),
    ],
  };
}

/** A finite export and callable-alias worklist, retaining every function's original source scope. */
function importedFunctions(
  held: HeldImport,
  from: string,
  reading: WriteReading,
): {
  readonly functions: readonly Node[];
  readonly unresolved: readonly string[];
  readonly opaque: readonly string[];
} {
  const pending = [...importedSelection(held, from, reading)];
  const seen = new Set<string>();
  const functions = new Set<Node>();
  // A module whose callable may be what a call answers keeps every holder it may reach.
  const opaque: string[] = [];
  while (pending.length > 0 && seen.size < LIMIT.follows) {
    const each = pending.pop();
    if (each === undefined) break;
    const asked = JSON.stringify(each);
    if (seen.has(asked)) continue;
    seen.add(asked);
    const found = selectedCallables(each, reading);
    if (found.opaque) opaque.push(each.file);
    for (const fn of found.functions)
      if (held.caller === undefined || !ownCallerBefore(fn, held.caller)) functions.add(fn);
    pending.push(...found.next);
  }
  return {
    functions: [...functions],
    unresolved: pending.filter((each) => !seen.has(JSON.stringify(each))).map((each) => each.file),
    opaque,
  };
}

/** Original locally implemented callables selected through a bounded import path. */
export function importedCallableSources(
  held: HeldImport,
  from: string,
  reading: WriteReading,
): readonly Node[] {
  return importedFunctions(held, from, reading).functions;
}

/** Imported native-origin queries retain whether the bounded callable walk left unresolved edges. */
export function importedCallableSourcesBounded(
  held: HeldImport,
  from: string,
  reading: WriteReading,
): { readonly functions: readonly Node[]; readonly overflow: boolean } {
  const found = importedFunctions(held, from, reading);
  return { functions: found.functions, overflow: found.unresolved.length > 0 };
}

/** Every runtime source dependency remains a possible holder when the finite return walk exhausts. */
export function dependencyOrigins(
  roots: readonly string[],
  reading: WriteReading,
): readonly Held[] {
  const pending = [...roots];
  const seen = new Set<string>();
  const held: Held[] = [];
  while (pending.length > 0) {
    const file = pending.pop();
    if (file === undefined || seen.has(file)) continue;
    seen.add(file);
    held.push({ holder: file, name: '*', path: [] });
    if (!isScript(file)) continue;
    const source = reading.parse(file);
    const specifiers = [...importsOf(source).map((each) => each.specifier), ...requiredOf(source)];
    for (const specifier of specifiers) {
      const target = reading.targetOf(specifier, file);
      if (target !== undefined) pending.push(target);
    }
  }
  return held;
}

/** Called helper result paths are distinct from properties selected on the imported callable. */
export function returnedOrigins(
  held: HeldImport,
  from: string,
  resolving: Resolving,
  follow: (held: HeldImport, from: string, resolving: Resolving) => readonly Held[],
): readonly Held[] {
  const returns = resolving.returns ?? new Set<string>();
  const caller = held.caller;
  const returnCall = held.returnCall;
  const asked = JSON.stringify([
    from,
    held.imported,
    held.path,
    held.returned,
    held.returnedElements,
    held.awaitedAt,
    held.memberCall === true,
    returnCall === undefined
      ? undefined
      : [
          returnCall.call.getSourceFile().fileName,
          returnCall.call.pos,
          returnCall.call.end,
          returnCall.borrowed,
        ],
    caller === undefined ? undefined : [caller.getSourceFile().fileName, caller.pos, caller.end],
    framesKey(held.frames),
  ]);
  if (returns.has(asked)) return [];
  if (returns.size >= LIMIT.follows) {
    const target = resolving.reading.targetOf(held.imported.specifier, from);
    return target === undefined ? [] : dependencyOrigins([target], resolving.reading);
  }
  returns.add(asked);
  const context = { ...resolving, returns };
  const { functions, unresolved, opaque } = importedFunctions(held, from, resolving.reading);
  return [
    ...dependencyOrigins([...unresolved, ...opaque], resolving.reading),
    ...callableReturnOrigins(functions, held, context, follow),
  ];
}

/**
 * What calling any of `functions` answers for `held`, in each function's own module: its returned
 * or yielded values, the arguments it forwards, and the elements an unread key selects.
 */
export function callableReturnOrigins(
  functions: readonly Node[],
  held: HeldImport,
  resolving: Resolving,
  follow: (held: HeldImport, from: string, resolving: Resolving) => readonly Held[],
): readonly Held[] {
  const returnCall = held.returnCall;
  const selection = {
    path: held.returned ?? [],
    awaitedAt: held.awaitedAt ?? [],
    elements: held.returnedElements === true,
  };
  const outer = held.frames;
  return functions.flatMap((fn) => {
    const awaited = held.awaitedAt?.includes(0) === true;
    const answers = selection.elements
      ? [...callableAnswers(fn, awaited), ...yieldedAnswers(fn, awaited)]
      : callableAnswers(fn, awaited);
    // Its formals stand for what the call hands them, read in the caller's module.
    const frame: CallFrame | undefined =
      returnCall === undefined
        ? undefined
        : { fn, call: returnCall, held: heldByValue, ...(outer !== undefined && { outer }) };
    // What a call the reader follows nothing of answers may be any argument, whole.
    const untraced =
      returnCall !== undefined && untracedInFrame(fn, answers, frame)
        ? untracedReturnedOrigins({ returnCall, awaited, outer }, resolving, follow)
        : [];
    // What a `yield` the reader maps to no formal yields may be any argument, whole.
    const unmapped =
      returnCall !== undefined && selection.elements && yieldsUnmapped(fn, awaited)
        ? handedValues(returnCall.call).flatMap((value) => {
            const whole = {
              path: [],
              awaitedAt: [],
              elements: true,
              kept: true as const,
              frames: outer,
            };
            return returnedAnswer(value, whole, resolving, follow);
          })
        : [];
    return [
      ...untraced,
      ...unmapped,
      ...answers.flatMap((answer) => {
        return [
          ...returnedAnswer(answer, { ...selection, frames: frame }, resolving, follow),
          ...returnedArguments(fn, answer, returnCall, {
            path: selection.path,
            elements: selection.elements,
            kept: true,
          }).flatMap(({ value, path: prefix, consumed = 0, contained, kept }) => {
            const projected = { ...selection, prefix, consumed, contained, kept, frames: outer };
            return returnedAnswer(value, projected, resolving, follow);
          }),
          // What a member a key the compile cannot read selects holds of what the call hands.
          ...(selection.elements
            ? elementArguments(fn, answer, returnCall, selection.path).flatMap((each) => {
                const consumed = selection.path.length;
                const projected = {
                  ...selection,
                  prefix: each.path,
                  consumed,
                  contained: true as const,
                  frames: outer,
                };
                return returnedAnswer(each.value, projected, resolving, follow);
              })
            : []),
        ];
      }),
    ];
  });
}

/** Whether `fn` has an untraced answer when read under `frame`. */
function untracedInFrame(
  fn: Node,
  answers: readonly Expression[],
  frame: CallFrame | undefined,
): boolean {
  if (frame === undefined) return false;
  const answering = framedContext(returnedContext(), frame);
  return untracedAnswer(fn, answers, (name) => framedActuals(name, answering));
}

/** Every value and callable answer `call.returnCall` hands, followed whole, for an untraced answer. */
function untracedReturnedOrigins(
  call: {
    readonly returnCall: NonNullable<HeldImport['returnCall']>;
    readonly awaited: boolean;
    readonly outer: CallFrame | undefined;
  },
  resolving: Resolving,
  follow: (held: HeldImport, from: string, resolving: Resolving) => readonly Held[],
): readonly Held[] {
  const given = untracedArguments(call.returnCall.call, call.awaited, call.outer);
  return [
    ...given.values.flatMap(({ value, frames }) => {
      const whole = { path: [], awaitedAt: [], kept: true as const, frames };
      return returnedAnswer(value, whole, resolving, follow);
    }),
    ...given.imports.flatMap((each) => {
      return follow(
        {
          imported: each.imported,
          path: each.path,
          returned: [],
          ...(call.awaited && { awaitedAt: [0] }),
          kept: true,
          fromCall: true,
        },
        each.from,
        resolving,
      );
    }),
  ];
}

/**
 * One original return expression retains its producer's kept value and selected import origins:
 * read by the calls `frames` followed into, each origin of the module that names it (`from`).
 */
function returnedAnswer(
  answer: Expression,
  selection: {
    readonly path: readonly string[];
    readonly awaitedAt: readonly number[];
    readonly prefix?: readonly string[];
    readonly consumed?: number;
    readonly elements?: boolean;
    readonly contained?: true | undefined;
    /** What a returned construction is handed, which its instance may keep. */
    readonly kept?: true | undefined;
    /** The calls followed into where `answer` is read, whose formals stand for what they hand. */
    readonly frames?: CallFrame | undefined;
  },
  resolving: Resolving,
  follow: (held: HeldImport, from: string, resolving: Resolving) => readonly Held[],
): readonly Held[] {
  const file = answer.getSourceFile().fileName;
  const { path, awaitedAt, prefix = [], consumed = 0, elements = false, contained } = selection;
  const { frames } = selection;
  const scene = elementContext(returnedContext(new Map(), awaitedAt), elements);
  const selected = shiftedContext(framedContext(scene, frames), consumed, prefix.length);
  const context = contained === true ? containedContext(selected) : selected;
  return heldByValue(answer, [...prefix, ...path.slice(consumed)], context).flatMap((each) =>
    follow(selection.kept === true ? { ...each, kept: true } : each, each.from ?? file, resolving),
  );
}
