import {
  type CallExpression,
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isCallExpression,
  isElementAccessExpression,
  isIdentifier,
  isNewExpression,
  isOmittedExpression,
  isPropertyAccessExpression,
  isSpreadElement,
  isVariableDeclaration,
  type NewExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedAppliedArguments } from './framed-keys.ts';
import { closedName, nativeBinding } from './native-bindings.ts';
import { assignedTo, declaringOf } from './write-declarations.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';

/**
 * What a construction hands a constructor: a `new` of a value, or a native `Reflect.construct(target,
 * list, newTarget)` through the fixed wrappers the native readers take — whose arguments are the
 * elements of `list` where the code shows them, and otherwise `list`, whole. A target a `.bind`
 * makes, `F.bind(null, a)` — through bindings of bindings, and the names given one that the code
 * gives nothing else — constructs the function it binds, the arguments the bindings prepend first;
 * only where every `.bind` of the chain is the native one, read off what the module keeps to itself
 * (`native-bindings.ts`). Of another, the target is read as written, a call like any, and what it
 * constructs may keep every argument any `.bind` of it was handed (`rebound`).
 */
export interface Construction {
  readonly call: NewExpression | CallExpression;
  /** What is constructed. */
  readonly target: Expression;
  /** The arguments, past the spreads the readers resolve; none where the code does not show them. */
  readonly args: readonly Expression[] | undefined;
  /** The list of arguments a native construction is handed, which holds them where they are unread. */
  readonly list?: Expression;
  /** The `new.target` a native construction is handed: what the instance takes the prototype of. */
  readonly prototypeOwner?: Expression;
  /** The arguments a bound target prepends, where the target is one: `args` begins with them. */
  readonly bound?: readonly Expression[];
  /**
   * The arguments each `.bind` of a target the reader does not follow was handed (`unbound`): what
   * the target constructs may keep any of them, and any argument, whole.
   */
  readonly rebound?: readonly Expression[];
  /** What such a target may construct: the function its innermost `.bind` is read off. */
  readonly possible?: Expression;
}

/**
 * What a target a `.bind` makes constructs: the function the chain binds, where every `.bind` is
 * native, the arguments the bindings prepend first; otherwise every argument each `.bind` was
 * handed, which what it makes may keep.
 */
type Binding =
  | { readonly native: true; readonly target: Expression; readonly bound: readonly Expression[] }
  | {
      readonly native: false;
      readonly handed: readonly Expression[];
      /** What the chain may bind, where the reader reaches it: the receiver of its innermost. */
      readonly possible?: Expression;
    };

const CONSTRUCT: ReadonlySet<string> = new Set(['Reflect.construct']);
const SLOTS = { reflected: 3 } as const;

/** How many bindings, and names given one, the reader looks through to the function they bind. */
const BINDINGS = { depth: 8 } as const;

/** The value a name holds where the code gives it one alone: its declaration's initializer. */
function onlyValue(name: Identifier): Expression | undefined {
  const variable = declaringOf(name)?.variable;
  if (variable === undefined || !isVariableDeclaration(variable) || !isIdentifier(variable.name))
    return undefined;
  return assignedTo(variable, variable.name).length === 0 ? variable.initializer : undefined;
}

/** Whether `callee` is a native call of a `.bind` read off a function: `F.bind.call`, `.apply`. */
function bindCalled(callee: Expression): boolean {
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return false;
  const method = frameMemberName(callee);
  const bind = unwrapped(callee.expression);
  return (
    (method === 'call' || method === 'apply') &&
    (isPropertyAccessExpression(bind) || isElementAccessExpression(bind)) &&
    frameMemberName(bind) === 'bind'
  );
}

/**
 * The arguments `args` are by their places, up to the first spread that may hand any number of
 * anything (`leading`), past each spread before it of an array written there of no hole and no
 * spread of its own, `...[null, viewer]`; and whether none is such (`complete`), where the places
 * from that spread on are unknown.
 */
function shownArguments(args: readonly Expression[]): {
  readonly leading: readonly Expression[];
  readonly complete: boolean;
} {
  const leading: Expression[] = [];
  for (const each of args) {
    if (!isSpreadElement(each)) {
      leading.push(each);
      continue;
    }
    const array = unwrapped(each.expression);
    if (
      !isArrayLiteralExpression(array) ||
      array.elements.some((element) => isSpreadElement(element) || isOmittedExpression(element))
    )
      return { leading, complete: false };
    leading.push(...array.elements);
  }
  return { leading, complete: true };
}

/**
 * Of a call, the `.bind` it makes: what the `.bind` is read off, what it is handed as written, and
 * by their places where the code shows them (`shownArguments`); no receiver of a `.bind` called by
 * `.call` or `.apply`, which the reader does not follow, but the function it is called of where the
 * code shows the first argument. None of another.
 */
function bindOf(value: Expression):
  | {
      readonly receiver?: Expression;
      readonly args: readonly Expression[];
      /** The arguments by their places: the first `this`, the rest prepended; none where unknown. */
      readonly shown: readonly Expression[] | undefined;
      /** Of a `.bind` called by `.call` or `.apply`, the function it is called of. */
      readonly called?: Expression;
    }
  | undefined {
  if (!isCallExpression(value)) return undefined;
  const callee = unwrapped(value.expression);
  const { leading, complete } = shownArguments(value.arguments);
  const shown = complete ? leading : undefined;
  if (bindCalled(callee)) {
    // A spread past the function it is called of hides what it prepends, not that function.
    const [called] = leading;
    return { args: value.arguments, shown, ...(called !== undefined && { called }) };
  }
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return undefined;
  return frameMemberName(callee) === 'bind'
    ? { receiver: unwrapped(callee.expression), args: value.arguments, shown }
    : undefined;
}

/**
 * The function `target` binds, through native `.bind` calls and the `const`s given one, and the
 * arguments the bindings prepend, the outermost binding's last; none of a target no `.bind` makes.
 * Where any `.bind` of the chain may be another — the innermost read off no class or function the
 * module keeps to itself, an outer one off a name it does not keep so (`native-bindings.ts`), a
 * `.bind` called by `.call` or `.apply` — or where a spread hides the places of what one is handed
 * (`shownArguments`), `F.bind(...args)`, every argument each `.bind` was handed, the target read as
 * written.
 */
function unbound(target: Expression): Binding | undefined {
  let value = unwrapped(target);
  let bound: readonly Expression[] = [];
  let handed: readonly Expression[] = [];
  // Whether a spread hides which argument is `this` and which a binding prepends.
  let hidden = false;
  // The names read before each `.bind`, the outermost's first, and those of the innermost's
  // receiver.
  let layers: readonly (readonly Identifier[])[] = [];
  let names: readonly Identifier[] = [];
  for (let depth = 0; depth < BINDINGS.depth; depth += 1) {
    const given = isIdentifier(value) ? onlyValue(value) : undefined;
    if (isIdentifier(value)) names = [...names, value];
    if (given !== undefined) {
      value = unwrapped(given);
      continue;
    }
    const binding = bindOf(value);
    if (binding === undefined) break;
    handed = [...binding.args, ...handed];
    if (binding.receiver === undefined) {
      const { called } = binding;
      return { native: false, handed, ...(called !== undefined && { possible: called }) };
    }
    hidden ||= binding.shown === undefined;
    bound = [...(binding.shown ?? []).slice(1), ...bound];
    layers = [...layers, names];
    names = [];
    value = binding.receiver;
  }
  if (layers.length === 0) return undefined;
  // The names read before the outermost `.bind` name what it makes, of which no `.bind` is read.
  const outer = layers.slice(1).flat();
  const native = !hidden && nativeBinding(value, names) && outer.every((name) => closedName(name));
  return native ? { native, target: value, bound } : { native, handed, possible: value };
}

/** The construction `node` is, of the target as written: a `new`, or a native `Reflect.construct`. */
function writtenConstruction(node: NewExpression | CallExpression): Construction | undefined {
  if (isNewExpression(node))
    return { call: node, target: node.expression, args: node.arguments ?? [] };
  const [target, list, prototypeOwner] =
    nativePrefixArguments(node, CONSTRUCT, SLOTS.reflected) ?? [];
  if (target === undefined || list === undefined) return undefined;
  return {
    call: node,
    target,
    args: framedAppliedArguments(node, list),
    list,
    ...(prototypeOwner !== undefined && { prototypeOwner }),
  };
}

/**
 * The construction `node` is: a `new`, or a native `Reflect.construct`; of a bound target, of the
 * function it binds. None of another call.
 */
export function constructionOf(node: NewExpression | CallExpression): Construction | undefined {
  const written = writtenConstruction(node);
  const binding = written === undefined ? undefined : unbound(written.target);
  if (written === undefined || binding === undefined) return written;
  if (!binding.native)
    return {
      ...written,
      rebound: binding.handed,
      ...(binding.possible !== undefined && { possible: binding.possible }),
    };
  const { args } = written;
  return {
    ...written,
    target: binding.target,
    args: args === undefined ? undefined : [...binding.bound, ...args],
    bound: binding.bound,
  };
}

/**
 * Every argument `construction` hands, whole: its own, or the list it is handed where it does not
 * show them, those a bound target prepends, and those each `.bind` the reader does not follow was
 * handed (`rebound`).
 */
export function handedArguments(construction: Construction): readonly Expression[] {
  const { args, bound = [], list, rebound = [] } = construction;
  const own = args ?? [...bound, ...(list === undefined ? [] : [list])];
  return [...rebound, ...own].map((each) => (isSpreadElement(each) ? each.expression : each));
}

/**
 * `construction` of the function `value` binds, where a `.bind` makes it — `value` written in the
 * module that exports what the construction constructs — the arguments the bindings prepend first;
 * of a `.bind` the reader does not follow, no target, and every argument each `.bind` was handed.
 */
export function boundThrough(
  construction: Construction,
  value: Expression,
): { readonly target?: Expression; readonly construction: Construction } | undefined {
  const binding = unbound(value);
  if (binding === undefined) return undefined;
  if (!binding.native)
    return {
      construction: {
        ...construction,
        rebound: [...binding.handed, ...(construction.rebound ?? [])],
        ...(binding.possible !== undefined && { possible: binding.possible }),
      },
    };
  const { args, bound = [] } = construction;
  return {
    target: binding.target,
    construction: {
      ...construction,
      target: binding.target,
      args: args === undefined ? undefined : [...binding.bound, ...args],
      bound: [...binding.bound, ...bound],
    },
  };
}
