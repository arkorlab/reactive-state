import {
  type ClassLikeDeclaration,
  type Expression,
  type GetAccessorDeclaration,
  isArrowFunction,
  isBigIntLiteral,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isExpression,
  isFunctionDeclaration,
  isFunctionExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isNewExpression,
  isNoSubstitutionTemplateLiteral,
  isNumericLiteral,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isRegularExpressionLiteral,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isStringLiteral,
  isTemplateExpression,
  type Node,
  type ObjectLiteralExpression,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { functionSources } from './cross-functions.ts';
import { isPrototypeEntry, nullPrototype } from './exported-prototypes.ts';
import { initializerOf } from './framed.ts';
import { ARRAY_OWN, lentValues, withinLending } from './native-prototype-lending.ts';
import { receiverPath } from './this-aliases.ts';
import { knownKeys } from './write-binding-paths.ts';
import {
  callableAnswers,
  containedContext,
  returnedContext,
  shiftedContext,
} from './write-call-returns.ts';
import { declaringOf, memberName } from './write-declarations.ts';
import { getterReturnBranches } from './write-getter-return-branches.ts';
import { fromCreatedGetter, type HeldImport, rootedIn } from './write-import-origins.ts';
import { overwrittenLiteralSpread } from './write-literal-overwrites.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';
import { staticName } from './write-statics.ts';

/** Original literal fields and source getter answers retain possible imported holder origins. */
type Scene = Parameters<typeof containedContext>[0];
type Hold = (value: Expression, path: readonly string[], scene: Scene) => readonly HeldImport[];

const FOLLOWING_GETTERS = new WeakSet<GetAccessorDeclaration>();

/** The prototype every object inherits last. */
const OBJECT_PROTOTYPE = 'Object.prototype';

/** The prototypes an object or an array written there inherits, which a module may lend it from. */
const LENDERS = {
  array: ['Array.prototype', OBJECT_PROTOTYPE],
  object: [OBJECT_PROTOTYPE],
} as const;

/** The native error constructors whose prototype inherits `Error.prototype`. */
const ERROR_KINDS: ReadonlySet<string> = new Set([
  'AggregateError',
  'EvalError',
  'RangeError',
  'ReferenceError',
  'SyntaxError',
  'TypeError',
  'URIError',
]);

/** The mark of a lent value the walk follows, by the path it reads on it. */
const LENT_FOLLOWED = 'lent:';

/** What spells an index, which text holds of its own. */
const INDEX = /^(?:0|[1-9]\d*)$/u;
const RECEIVERS: { readonly value: Expression; consumed: boolean }[] = [];
const RESOLVES: ReadonlySet<string> = new Set(['Promise.resolve']);

/** An inherited getter is invoked with the original object as its receiver. */
export function heldWithReceiver(
  origin: { readonly value: Expression; readonly path: readonly string[]; readonly scene: Scene },
  held: Hold,
  receiver: Expression,
): readonly HeldImport[] {
  RECEIVERS.push({ value: receiver, consumed: false });
  try {
    return held(origin.value, origin.path, origin.scene);
  } finally {
    RECEIVERS.pop();
  }
}

/** Own or inherited literal members preserve the original selected path and container contexts. */
export function heldByLiteralMembers(
  object: ObjectLiteralExpression,
  path: readonly string[],
  seen: Scene,
  held: Hold,
): readonly HeldImport[] {
  const frame = RECEIVERS.at(-1);
  const receiving = frame !== undefined && !frame.consumed;
  const receiver = receiving ? frame.value : object;
  if (receiving) frame.consumed = true;
  try {
    const [key, ...rest] = path;
    const shadows =
      key !== undefined &&
      object.properties.some((property) => {
        return (
          !isSpreadAssignment(property) &&
          !isPrototypeEntry(property) &&
          memberName(property.name) === key
        );
      });
    // A literal of a prototype proven null inherits nothing a module lends.
    const lent =
      shadows || nullPrototype(object)
        ? []
        : heldByLent({ holder: object, prototypes: LENDERS.object, key, rest, scene: seen }, held);
    const own = object.properties.flatMap((property, index): readonly HeldImport[] => {
      if (isSpreadAssignment(property)) {
        if (overwrittenLiteralSpread(property, object.properties.slice(index + 1))) return [];
        return held(property.expression, path, containedContext(seen, key === undefined));
      }
      const prototype = isPrototypeEntry(property) ? property.initializer : undefined;
      if (prototype !== undefined) {
        if (shadows) return [];
        const origins = heldWithReceiver(
          { value: prototype, path, scene: containedContext(seen, key === undefined) },
          held,
          receiver,
        );
        return [
          ...origins,
          ...importedReceiverContents({ prototype, receiver, rest, scene: seen }, held),
        ];
      }
      // A member named by a key the code computes of something else may be any: it is followed.
      const named = memberName(property.name);
      if (key !== undefined && named !== undefined && named !== key) {
        return [];
      }
      if (isGetAccessorDeclaration(property)) {
        if (FOLLOWING_GETTERS.has(property)) return [];
        const context = returnedContext(
          shiftedContext(containedContext(seen, key === undefined), 1),
        );
        FOLLOWING_GETTERS.add(property);
        try {
          return callableAnswers(property).flatMap((answer) => {
            const branches = getterReturnBranches(answer);
            if (branches === undefined)
              return [...held(receiver, [], context), ...held(answer, rest, context)].map((each) =>
                fromCreatedGetter(each),
              );
            return branches.flatMap((branch) => {
              const selected = receiverPath(branch);
              const origins =
                selected === undefined
                  ? held(branch, rest, context)
                  : held(
                      receiver,
                      knownKeys([...selected, ...rest]),
                      shiftedContext(context, 0, selected.length),
                    );
              const promised =
                selected === undefined ? promisedReceiverPath(branch, context) : undefined;
              const fulfilled =
                promised === undefined
                  ? []
                  : held(
                      receiver,
                      knownKeys([...promised, ...rest]),
                      shiftedContext(context, 0, promised.length),
                    );
              return [...origins, ...fulfilled].map((each) => fromCreatedGetter(each));
            });
          });
        } finally {
          FOLLOWING_GETTERS.delete(property);
        }
      }
      if (isPropertyAssignment(property)) {
        return held(
          property.initializer,
          rest,
          shiftedContext(containedContext(seen, key === undefined), 1),
        );
      }
      return isShorthandPropertyAssignment(property) && isIdentifier(property.name)
        ? held(property.name, rest, shiftedContext(containedContext(seen, key === undefined), 1))
        : [];
    });
    return [...own, ...lent];
  } finally {
    if (receiving) frame.consumed = false;
  }
}

/** Whether an unread (`undefined`) key stands right at `scene`'s current member boundary. */
function unreadAtStart(scene: Scene): boolean {
  if (scene.elements !== true) return false;
  if (scene.unread === undefined) return true;
  return (
    scene.unread.offset === 0 && scene.unread.tail.length > 0 && scene.unread.tail[0] === undefined
  );
}

/**
 * What a module lends `holder` through its `prototypes` of the name `key` it holds no own member
 * of, read on by `rest` (`lentValues`) — resolved where the module writes it (`rootedIn`); of every
 * name, where a key the walk cannot read stood before it (`elements`), which may read any. A lent
 * value the walk follows by the same path already is not followed again beneath it: that walk,
 * which keeps its members whole, holds all this would add — a literal lent there, read at a key
 * the walk cannot read, reaches itself so (`LENT_FOLLOWED`). Past as many lent values one beneath
 * another as every walk may resolve (`withinLending`), it is the module that writes it, whole.
 */
function heldByLent(
  read: {
    readonly holder: Node;
    readonly prototypes: readonly string[] | undefined;
    readonly key: string | undefined;
    readonly rest: readonly string[];
    readonly scene: Scene;
  },
  held: Hold,
): readonly HeldImport[] {
  if (read.key === undefined && !unreadAtStart(read.scene)) return [];
  const mark = `${LENT_FOLLOWED}${JSON.stringify(read.rest)}`;
  return lentValues(read.holder, read.prototypes, read.key).flatMap((value) => {
    const followed = read.scene.get(value) ?? new Set<string>();
    if (!isExpression(value) || followed.has(mark)) return [];
    followed.add(mark);
    read.scene.set(value, followed);
    try {
      const context = returnedContext(shiftedContext(containedContext(read.scene), 1));
      return withinLending(
        value,
        () => rootedIn(value, held(value, read.rest, context)),
        () => [wholeModule(value)],
      );
    } finally {
      followed.delete(mark);
    }
  });
}

/** Whatever the module that writes `value` holds: what a lent value too deep to read may be. */
function wholeModule(value: Node): HeldImport {
  return {
    imported: { name: '*', specifier: value.getSourceFile().fileName },
    path: [],
    local: true,
  };
}

/**
 * What a module lends an array written there through `Array.prototype` or `Object.prototype` of
 * the name `path` reads first, which is no index nor its length (`heldByLent`).
 */
export function heldByLentToArray(
  array: Expression,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  const [key, ...rest] = path;
  return key === undefined || ARRAY_OWN.test(key)
    ? []
    : heldByLent({ holder: array, prototypes: LENDERS.array, key, rest, scene }, held);
}

/** An explicitly awaited native resolve retains its original receiver-selected input. */
function promisedReceiverPath(answer: Expression, scene: Scene): ReturnType<typeof receiverPath> {
  const value = unwrapped(answer);
  if (!isCallExpression(value) || scene.awaitedAt?.includes(0) !== true) return undefined;
  const input = nativePrefixArguments(value, RESOLVES, 1)?.[0];
  return input === undefined ? undefined : receiverPath(input);
}

/** An imported prototype's unresolved getter may select any original receiver own-data value. */
function importedReceiverContents(
  input: {
    readonly prototype: Expression;
    readonly receiver: Expression;
    readonly rest: readonly string[];
    readonly scene: Scene;
  },
  held: Hold,
): readonly HeldImport[] {
  const receiver = input.receiver;
  if (!importedPrototype(input.prototype) || !isObjectLiteralExpression(receiver)) return [];
  const context = returnedContext(shiftedContext(containedContext(input.scene), 1));
  return receiver.properties.flatMap((property, index) => {
    if (isSpreadAssignment(property)) {
      if (overwrittenLiteralSpread(property, receiver.properties.slice(index + 1))) return [];
      return held(property.expression, [], shiftedContext(context, 0, 1));
    }
    const prototype: boolean = isPrototypeEntry(property);
    if (prototype) return [];
    if (isPropertyAssignment(property)) return held(property.initializer, input.rest, context);
    if (isShorthandPropertyAssignment(property) && isIdentifier(property.name))
      return held(property.name, input.rest, context);
    return [];
  });
}

/** Whole lexical aliases retain possible imported prototype identity, with finite cycle checks. */
function importedPrototype(expression: Expression): boolean {
  let value = unwrapped(expression);
  const seen = new Set<Expression>();
  while (isIdentifier(value) && !seen.has(value)) {
    seen.add(value);
    if (declaringOf(value)?.imported !== undefined) return true;
    const initial = initializerOf(value);
    if (initial === undefined) return false;
    value = unwrapped(initial);
  }
  return false;
}

/**
 * What a module lends a value of a native kind of the name `path` reads first, which it holds no
 * own member of (`heldByLent`): an instance a native constructor makes, `new Map()` — keyed by the
 * constructor whose prototype it writes there, and by its parent's, `Error.prototype` of a
 * `TypeError` — a function or a class, of `Function.prototype`'s, and a primitive or a pattern
 * written there, of its wrapper's; each of `Object.prototype`'s besides.
 */
export function heldByLentToValue(
  value: Node,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  const [key, ...rest] = path;
  if (key === undefined || ownMember(value, key)) return [];
  if (opaqueCall(isExpression(value) ? unwrapped(value) : value))
    return heldByLentToUnknown(value, path, scene, held);
  const prototypes = valuePrototypes(value);
  return prototypes === undefined
    ? []
    : heldByLent({ holder: value, prototypes, key, rest, scene }, held);
}

/**
 * What a module lends a value the walk cannot tell the kind of — a formal, which a call may hand
 * anything, a call's answer of no callee it reads — of the name `path` reads first: through every
 * prototype, as no own member of the name is proven (`heldByLent`).
 */
export function heldByLentToUnknown(
  value: Node,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  const [key, ...rest] = path;
  return key === undefined
    ? []
    : heldByLent({ holder: value, prototypes: undefined, key, rest, scene }, held);
}

/** Whether `value` calls what the walk reads no function nor import of, whose answer may be any. */
function opaqueCall(value: Node): boolean {
  if (!isCallExpression(value)) return false;
  const sources = functionSources(value.expression);
  return sources.functions.length === 0 && sources.imports.length === 0;
}

/** The native prototypes `value` inherits, nearest first, where its kind tells them; none else. */
function valuePrototypes(value: Node): readonly string[] | undefined {
  const at = isExpression(value) ? unwrapped(value) : value;
  if (isNewExpression(at)) {
    const made = globalPathOf(unwrapped(at.expression))?.join('.');
    if (made === undefined) return undefined;
    const parent = ERROR_KINDS.has(made) ? ['Error.prototype'] : [];
    return [`${made}.prototype`, ...parent, OBJECT_PROTOTYPE];
  }
  const wrapper = isFunctionLike(at) ? 'Function' : primitiveWrapper(at);
  return wrapper === undefined ? undefined : [`${wrapper}.prototype`, OBJECT_PROTOTYPE];
}

/** Whether `value` is a function or a class, written there or declared. */
function isFunctionLike(value: Node): boolean {
  return (
    isArrowFunction(value) ||
    isFunctionExpression(value) ||
    isFunctionDeclaration(value) ||
    isClassExpression(value) ||
    isClassDeclaration(value)
  );
}

/** The wrapper whose prototype a primitive or a pattern written there inherits. */
function primitiveWrapper(value: Node): string | undefined {
  if (
    isStringLiteral(value) ||
    isNoSubstitutionTemplateLiteral(value) ||
    isTemplateExpression(value)
  )
    return 'String';
  if (isNumericLiteral(value)) return 'Number';
  if (isBigIntLiteral(value)) return 'BigInt';
  if (isRegularExpressionLiteral(value)) return 'RegExp';
  return value.kind === SyntaxKind.TrueKeyword || value.kind === SyntaxKind.FalseKeyword
    ? 'Boolean'
    : undefined;
}

/**
 * Whether a value of a native kind holds a member of the name `key` of its own, which shadows what
 * a prototype lends: a function's `length` and `name`, but an arrow's `prototype` too, a class's
 * static members; text's `length` and indices; a pattern's `lastIndex`.
 */
function ownMember(value: Node, key: string): boolean {
  const at = isExpression(value) ? unwrapped(value) : value;
  if (isFunctionLike(at)) {
    if (key === 'length' || key === 'name') return true;
    if (key === 'prototype') return !isArrowFunction(at);
    return (isClassExpression(at) || isClassDeclaration(at)) && staticMember(at, key);
  }
  if (primitiveWrapper(at) === 'String') return key === 'length' || INDEX.test(key);
  return primitiveWrapper(at) === 'RegExp' && key === 'lastIndex';
}

/** Whether a class declares a static member of the name `key`. */
function staticMember(value: ClassLikeDeclaration, key: string): boolean {
  return value.members.some((member) => {
    const { modifiers } = member as { readonly modifiers?: readonly Node[] };
    return (
      modifiers?.some((modifier) => modifier.kind === SyntaxKind.StaticKeyword) === true &&
      staticName(member) === key
    );
  });
}
