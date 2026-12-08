import {
  type CallExpression,
  type Expression,
  type Identifier,
  isCallExpression,
  isIdentifier,
  isParameterDeclaration,
  type Node,
  SyntaxKind,
  type TaggedTemplateExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { borrowedCallsOf, ownCallerBefore } from './cross-calls.ts';
import { functionSources } from './cross-functions.ts';
import { handedValues, yieldedAnswers, yieldsUnmapped } from './generator-yields.ts';
import { answersOf } from './kept-code.ts';
import { isKept } from './kept.ts';
import { type CallFrame, frameInto } from './write-call-frames.ts';
import { declaringOf } from './write-declarations.ts';
import { elementArguments } from './write-element-arguments.ts';
import { rootedIn } from './write-import-origins.ts';
import type { HeldImport } from './write-origins.ts';
import { formalArguments, type ReturnCall, returnedArguments } from './write-return-arguments.ts';
import { untracedAnswer } from './write-untraced-answers.ts';
import { untracedArguments } from './write-untraced-arguments.ts';
import { writtenBy } from './written.ts';

/** Selectors remaining at and after the first unread (`undefined`) key of a member read. */
export interface UnreadKeys {
  readonly offset: number;
  readonly tail: readonly (string | undefined)[];
}

/** The finite lexical origin scene, including a copy's uncached receiver view. */
type Scene = Map<Node, Set<string>> & {
  readonly copying?: Node;
  readonly returning?: true;
  readonly awaitedAt?: readonly number[];
  readonly elements?: true;
  readonly unread?: UnreadKeys;
  /** The calls the reader followed into functions, whose formals stand for what they hand. */
  readonly frames?: CallFrame;
};

type Hold = (value: Expression, keys: readonly string[], seen: Scene) => readonly HeldImport[];

const LIMIT = { paths: 8, slack: 256, perCall: 16 } as const;

/**
 * How many calls and constructions have been followed while the outermost one being read is, which
 * they were, and how deep the ones being followed stand. A scene is copied for each function a call
 * is followed into, and a copy keeps none of the calls it follows past its return, so a helper two
 * branches both call is followed again for each: with each of a chain of helpers calling the next
 * from both arms of a conditional, the reads double at every level, as they do for a chain of
 * classes each constructing the next from both arms of a constructor's return. A read follows at
 * most `LIMIT.perCall` of them for each one the code has that it follows, and `LIMIT.slack` more,
 * so a helper many callers share is read for each of them (the callers are calls of their own), and
 * the work stays in proportion to the code however its calls reach each other. Past that, a call is
 * taken to answer what the code does not show (`unresolvedOrigin`) rather than read again, and the
 * origin it answers refuses a write through the result, as one unresolved call already does.
 */
const FOLLOWING = { depth: 0, followed: 0, calls: new Set<Node>() };

/** Async returns supply a holder only after await; generator calls retain their wrapper. */
export function callableAnswers(fn: Node, awaited = false): readonly Expression[] {
  const callable = fn as Node & {
    readonly asteriskToken?: Node;
    readonly modifiers?: readonly Node[];
  };
  return callable.asteriskToken !== undefined ||
    (!awaited &&
      callable.modifiers?.some((modifier) => modifier.kind === SyntaxKind.AsyncKeyword) === true)
    ? []
    : answersOf(fn);
}

/** A return-only origin view retains the copy operation while isolating its uncached own-holder query. */
export function returnedContext(
  scene: Scene = new Map(),
  awaitedAt: readonly number[] = scene.awaitedAt ?? [],
): Scene {
  return Object.assign(new Map(scene), {
    ...(scene.copying !== undefined && { copying: scene.copying }),
    returning: true as const,
    ...(scene.elements === true && { elements: true as const }),
    ...(scene.elements === true && scene.unread !== undefined && { unread: scene.unread }),
    ...(awaitedAt.length > 0 && { awaitedAt }),
    ...(scene.frames !== undefined && { frames: scene.frames }),
  });
}

/** `scene`, read by the calls `frames` followed into in place of its own. */
export function framedContext(scene: Scene, frames: CallFrame | undefined): Scene {
  const metadata = {
    ...(scene.copying !== undefined && { copying: scene.copying }),
    ...(scene.returning === true && { returning: true as const }),
    ...(scene.elements === true && { elements: true as const }),
    ...(scene.elements === true && scene.unread !== undefined && { unread: scene.unread }),
    ...(scene.awaitedAt !== undefined && { awaitedAt: scene.awaitedAt }),
    ...(frames !== undefined && { frames }),
  };
  return Object.assign(new Map(scene), metadata);
}

/** Await applies to this selected value, never implicitly to a member it merely contains. */
export function awaitedContext(scene: Scene, awaitedAt: readonly number[]): Scene {
  const offsets = [...new Set(awaitedAt)].toSorted((left, right) => left - right);
  if (JSON.stringify(scene.awaitedAt ?? []) === JSON.stringify(offsets)) return scene;
  const next = new Map(scene);
  const metadata = {
    ...(scene.copying !== undefined && { copying: scene.copying }),
    ...(scene.returning === true && { returning: true as const }),
    ...(scene.elements === true && { elements: true as const }),
    ...(scene.elements === true && scene.unread !== undefined && { unread: scene.unread }),
    ...(offsets.length > 0 && { awaitedAt: offsets }),
    ...(scene.frames !== undefined && { frames: scene.frames }),
  };
  return Object.assign(next, metadata);
}

/** An array spread consumes contents once, independently of a copy's receiver-record exclusion. */
export function elementContext(scene: Scene, elements: boolean): Scene {
  if ((scene.elements === true) === elements && (elements || scene.unread === undefined)) {
    return scene;
  }
  const next = new Map(scene);
  const metadata = {
    ...(scene.copying !== undefined && { copying: scene.copying }),
    ...(scene.returning === true && { returning: true as const }),
    ...(scene.awaitedAt !== undefined && { awaitedAt: scene.awaitedAt }),
    ...(elements && { elements: true as const }),
    ...(elements && scene.unread !== undefined && { unread: scene.unread }),
    ...(scene.frames !== undefined && { frames: scene.frames }),
  };
  return Object.assign(next, metadata);
}

/** Retains the selectors after an unread (`undefined`) key as known prefixes are consumed. */
export function unreadContext(scene: Scene, unread: UnreadKeys): Scene {
  const next = new Map(scene);
  const metadata = {
    ...(scene.copying !== undefined && { copying: scene.copying }),
    ...(scene.returning === true && { returning: true as const }),
    ...(scene.awaitedAt !== undefined && { awaitedAt: scene.awaitedAt }),
    elements: true as const,
    unread,
    ...(scene.frames !== undefined && { frames: scene.frames }),
  };
  return Object.assign(next, metadata);
}

/**
 * A concrete container does not await itself again while its contained members are selected; and
 * where no key selects a member of it, `exhausted` — the container itself what a write reaches —
 * its members are read by no call's frame: a formal it merely holds is not what the write reaches.
 */
export function containedContext(scene: Scene, exhausted = false): Scene {
  const contained = awaitedContext(
    scene,
    (scene.awaitedAt ?? []).filter((offset) => offset > 0),
  );
  return exhausted && contained.frames !== undefined
    ? framedContext(contained, undefined)
    : contained;
}

/** Shifts `unread` as `consumed` leading selectors are read and `prefix` known keys prepended. */
function shiftedUnread(
  unread: UnreadKeys | undefined,
  consumed: number,
  prefix: number,
): UnreadKeys | undefined {
  if (unread === undefined || !Number.isFinite(consumed)) return undefined;
  if (consumed <= unread.offset) {
    return { offset: unread.offset - consumed + prefix, tail: unread.tail };
  }
  return { offset: prefix, tail: unread.tail.slice(consumed - unread.offset) };
}

/** Preserve fulfillment at each selected path boundary across a prefix or consumed member. */
export function shiftedContext(scene: Scene, consumed: number, prefix = 0): Scene {
  const awaited = awaitedContext(
    scene,
    (scene.awaitedAt ?? [])
      .filter((offset) => offset >= consumed)
      .map((offset) => offset - consumed + prefix),
  );
  const unread = shiftedUnread(awaited.unread, consumed, prefix);
  if (unread === awaited.unread) return awaited;
  const next = new Map(awaited);
  const metadata = {
    ...(awaited.copying !== undefined && { copying: awaited.copying }),
    ...(awaited.returning === true && { returning: true as const }),
    ...(awaited.awaitedAt !== undefined && { awaitedAt: awaited.awaitedAt }),
    ...(awaited.elements === true && { elements: true as const }),
    ...(unread !== undefined && { unread }),
    ...(awaited.frames !== undefined && { frames: awaited.frames }),
  };
  return Object.assign(next, metadata);
}

/** Fulfilled and unfulfilled queries share cycle bounds but never one cached answer. */
export function originQuery(path: readonly string[], scene: Scene): string {
  return JSON.stringify(
    (scene.awaitedAt?.length ?? 0) > 0 || scene.elements === true || scene.unread !== undefined
      ? {
          awaitedAt: scene.awaitedAt,
          path,
          ...(scene.elements === true && { elements: true }),
          ...(scene.unread !== undefined && {
            unread: [scene.unread.offset, scene.unread.tail.map((key) => key ?? null)],
          }),
        }
      : path,
  );
}

/**
 * What a formal of a function the reader followed a call into holds (`CallFrame`): what that call
 * hands it, read where the call is written by the calls followed into before it — of the caller's
 * module, where that is another, as its imports name it (`from`).
 */
function heldByFormal(
  name: Identifier,
  path: readonly string[],
  scene: Scene,
): readonly HeldImport[] {
  const variable = scene.frames === undefined ? undefined : declaringOf(name)?.variable;
  if (variable === undefined || !isParameterDeclaration(variable)) return [];
  const frame = frameInto(scene.frames, variable.parent);
  if (frame === undefined) return [];
  const caller = frame.call.call.getSourceFile().fileName;
  const foreign = caller !== variable.getSourceFile().fileName;
  const selection = { name, path, elements: scene.elements === true };
  const actuals = formalArguments(variable.parent, selection, frame.call);
  return actuals.flatMap(({ value, path: prefix, consumed = 0, contained }) => {
    const selected = shiftedContext(framedContext(scene, frame.outer), consumed, prefix.length);
    const context = contained === true ? containedContext(selected) : selected;
    const found = frame.held(value, [...prefix, ...path.slice(consumed)], returnedContext(context));
    return foreign ? found.map((each) => ({ ...each, from: each.from ?? caller })) : found;
  });
}

/**
 * What the call a frame stands for hands the formal `value` names, whole (`CallFrame`): what a
 * native's own walk of a receiver — `list.at(0)`, `map.get(key)` — reads on from, as the rest of
 * the walk reads a formal (`heldByFormal`). None of another name, or of a formal no frame is for.
 */
export function framedActuals(value: Expression, scene: Scene): readonly Expression[] {
  const name = unwrapped(value);
  if (!isIdentifier(name) || scene.frames === undefined) return [];
  const variable = declaringOf(name)?.variable;
  if (variable === undefined || !isParameterDeclaration(variable)) return [];
  const frame = frameInto(scene.frames, variable.parent);
  if (frame === undefined) return [];
  const selection = { name, path: [], elements: false };
  return formalArguments(variable.parent, selection, frame.call)
    .filter((each) => each.path.length === 0 && (each.consumed ?? 0) === 0)
    .map((each) => each.value);
}

/**
 * `origins` of what `value` holds, read where `at` stands: of the module `value` is written in,
 * where that is another (`from`) — an element a native read off a formal's actual, in its caller.
 */
export function ofModule(
  origins: readonly HeldImport[],
  value: Node,
  at: Node,
): readonly HeldImport[] {
  const file = value.getSourceFile().fileName;
  if (file === at.getSourceFile().fileName) return origins;
  return origins.map((each) => ({ ...each, from: each.from ?? file }));
}

/**
 * A source-local kept binding selected by a return, never an imported or per-call fresh binding;
 * and of a formal of a function a call was followed into, what that call hands it (`heldByFormal`).
 */
export function ownReturnImports(
  name: Identifier,
  path: readonly string[],
  scene: Scene,
): readonly HeldImport[] {
  const formal = heldByFormal(name, path, scene);
  if (scene.returning !== true) return formal;
  const declared = declaringOf(name);
  if (declared === undefined || declared.imported !== undefined || !isKept(name, writtenBy))
    return formal;
  return [
    ...formal,
    {
      imported: { name: name.text, specifier: name.getSourceFile().fileName },
      path,
      local: true,
    },
  ];
}

/** `origins`, marked where they are of what a returned construction is handed: its instance may keep them. */
function markedKept(origins: readonly HeldImport[], kept: true | undefined): readonly HeldImport[] {
  return kept === true ? origins.map((each) => ({ ...each, kept })) : origins;
}

/** How a call is followed into a source function it may call: its frame, keys and scene. */
interface FunctionRead {
  readonly returnCall: ReturnCall;
  /** The keys the reader asked for, and those it follows by: all of them, or none past a bound. */
  readonly path: readonly string[];
  readonly by: readonly string[];
  readonly scene: Scene;
  readonly held: Hold;
}

/**
 * What `fn`, a source function a call is followed into, answers of the keys `read.by` reads off
 * it: its answers, read with its formals standing for what the call hands them where the call is
 * written in `fn`'s module (`CallFrame`), and the actuals its answers select; and every argument
 * the call hands, whole, where an answer may be what a call the reader follows nothing of computes
 * of `fn`'s own bindings (`untracedAnswer`).
 */
function heldByFunction(fn: Node, read: FunctionRead): readonly HeldImport[] {
  const { returnCall, path, by, scene, held } = read;
  const awaited = scene.awaitedAt?.includes(0) === true;
  const answers =
    scene.elements === true
      ? [...callableAnswers(fn, awaited), ...yieldedAnswers(fn, awaited)]
      : callableAnswers(fn, awaited);
  const frame: CallFrame = {
    fn,
    call: returnCall,
    held,
    ...(scene.frames !== undefined && { outer: scene.frames }),
  };
  const local = fn.getSourceFile() === returnCall.call.getSourceFile();
  const answering = local ? framedContext(returnedContext(scene), frame) : returnedContext(scene);
  const untraced = untracedAnswer(fn, answers, (name) => framedActuals(name, answering))
    ? untracedCallOrigins(returnCall, awaited, scene, held)
    : [];
  // What a `yield` the reader maps to no formal yields may be any argument, whole.
  const unmapped =
    scene.elements === true && yieldsUnmapped(fn, awaited)
      ? handedWhole(returnCall.call, scene, held)
      : [];
  return [
    ...markedKept(untraced, true),
    ...unmapped,
    ...answers.flatMap((answer) => {
      return [
        // An answer of another module's function, one it lends among them, resolves there.
        ...rootedIn(answer, held(answer, by, answering)),
        ...returnedArguments(fn, answer, returnCall, {
          path,
          elements: scene.elements === true,
          kept: true,
        }).flatMap(({ value, path: prefix, consumed = 0, contained, kept }) => {
          const selected = shiftedContext(scene, consumed, prefix.length);
          const context = contained === true ? containedContext(selected) : selected;
          const found = held(value, [...prefix, ...by.slice(consumed)], returnedContext(context));
          return markedKept(found, kept);
        }),
        ...elementOrigins({ fn, answer, frame: returnCall, path: by }, scene, held),
      ];
    }),
  ];
}

/**
 * What an answer holds of what its call hands at a member a key the compile cannot read selects
 * (`elementArguments`), where the scene reads one: contained in what the selection reads.
 */
function elementOrigins(
  at: {
    readonly fn: Node;
    readonly answer: Expression;
    readonly frame: ReturnCall;
    readonly path: readonly string[];
  },
  scene: Scene,
  held: (value: Expression, keys: readonly string[], seen: Scene) => readonly HeldImport[],
): readonly HeldImport[] {
  if (scene.elements !== true) return [];
  return elementArguments(at.fn, at.answer, at.frame, at.path).flatMap(({ value, path }) => {
    const context = containedContext(shiftedContext(scene, at.path.length, path.length));
    return held(value, path, returnedContext(context));
  });
}

/** Every value and callable answer `returnCall` hands, whole, for an untraced answer. */
function untracedCallOrigins(
  returnCall: ReturnCall,
  awaited: boolean,
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  const whole = elementContext(returnedContext(scene, []), false);
  const caller = returnCall.call.getSourceFile().fileName;
  const given = untracedArguments(returnCall.call, awaited, scene.frames);
  return [
    ...given.values.flatMap(({ value, frames }) => {
      const from = value.getSourceFile().fileName;
      const found = held(value, [], framedContext(whole, frames));
      return from === caller ? found : found.map((each) => ({ ...each, from: each.from ?? from }));
    }),
    ...given.imports.map((each): HeldImport => {
      return {
        imported: each.imported,
        path: each.path,
        returned: [],
        ...(awaited && { awaitedAt: [0] }),
        ...(each.from !== caller && { from: each.from }),
        fromCall: true,
      };
    }),
  ];
}

/**
 * Every value `call` hands, whole and kept: what a generator's `yield` the reader maps to no formal
 * (`yieldsUnmapped`) may yield of any of them.
 */
function handedWhole(
  call: CallExpression | TaggedTemplateExpression,
  scene: Scene,
  held: (value: Expression, keys: readonly string[], seen: Scene) => readonly HeldImport[],
): readonly HeldImport[] {
  const context = returnedContext(elementContext(shiftedContext(scene, Infinity), true), []);
  return markedKept(
    handedValues(call).flatMap((value) => held(value, [], context)),
    true,
  );
}

/** A called source helper's returned holder, separate from the callable's own data properties. */
export function heldByCall(
  call: CallExpression | TaggedTemplateExpression,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  const asked = originQuery(path, scene);
  const followed = scene.get(call) ?? new Set<string>();
  if (followed.has(asked) || followed.has(originQuery([], scene))) return [];
  const by = followed.size < LIMIT.paths ? path : [];
  followed.add(originQuery(by, scene));
  scene.set(call, followed);
  return followedWithin(call, () => followedCall(call, { path, by }, scene, held));
}

/**
 * What `follow` answers of `node`, a call or a construction the read follows, counted in the
 * follows of the outermost one being read (`FOLLOWING`); past the bound, what the code does not
 * show (`unresolvedOrigin`) and `follow` is not run.
 */
export function followedWithin(
  node: Node,
  follow: () => readonly HeldImport[],
): readonly HeldImport[] {
  FOLLOWING.calls.add(node);
  if (FOLLOWING.followed >= LIMIT.slack + LIMIT.perCall * FOLLOWING.calls.size)
    return [unresolvedOrigin(node)];
  FOLLOWING.followed += 1;
  FOLLOWING.depth += 1;
  try {
    return follow();
  } finally {
    FOLLOWING.depth -= 1;
    if (FOLLOWING.depth === 0) {
      FOLLOWING.followed = 0;
      FOLLOWING.calls.clear();
    }
  }
}

/** What a call or construction answers whose callee, or whose many follows, the reader does not follow whole. */
function unresolvedOrigin(node: Node): HeldImport {
  return {
    imported: { name: '*', specifier: node.getSourceFile().fileName },
    path: [],
    unresolved: true,
  };
}

/** What `call` answers of the keys `by` reads off it (`heldByCall`), of each function it may run. */
function followedCall(
  call: CallExpression | TaggedTemplateExpression,
  { path, by }: { readonly path: readonly string[]; readonly by: readonly string[] },
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  const sources = [
    {
      ...functionSources(isCallExpression(call) ? call.expression : call.tag),
      caller: undefined,
      returnCall: { call, borrowed: false },
    },
    ...(isCallExpression(call) ? borrowedCallsOf(call) : []).map(({ source, sourceKeys }) => {
      return {
        ...functionSources(source, sourceKeys),
        caller: isCallExpression(call) ? call : undefined,
        returnCall: { call, borrowed: true },
      };
    }),
  ];
  // What a call answers whose callee the code does not follow whole may be any holder in reach.
  const unresolved: readonly HeldImport[] = sources.some((source) => source.opaque)
    ? [unresolvedOrigin(call)]
    : [];
  const answered = sources
    .flatMap(({ functions, imports, caller, returnCall }) => {
      return [
        ...functions
          .filter((fn) => caller === undefined || !ownCallerBefore(fn, caller))
          .flatMap((fn) => heldByFunction(fn, { returnCall, path, by, scene, held })),
        ...imports.map((each) => {
          return {
            ...each,
            returned: by,
            returnCall,
            ...(scene.elements === true && { returnedElements: true as const }),
            ...((scene.awaitedAt?.length ?? 0) > 0 && { awaitedAt: scene.awaitedAt }),
            ...(caller !== undefined && { caller }),
            ...(scene.frames !== undefined && { frames: scene.frames }),
          };
        }),
      ];
    })
    .map((each): HeldImport => ({ ...each, fromCall: true }));
  return [...answered, ...unresolved];
}
