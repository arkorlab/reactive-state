import {
  type ArrayLiteralExpression,
  type BinaryExpression,
  type ClassLikeDeclaration,
  type GetAccessorDeclaration,
  type Identifier,
  type MethodDeclaration,
  type PropertyDeclaration,
  type SetAccessorDeclaration,
  type Node,
  type ObjectLiteralExpression,
  isArrayLiteralExpression,
  isArrowFunction,
  isAwaitExpression,
  isBinaryExpression,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isConditionalExpression,
  isElementAccessExpression,
  isExpression,
  isExpressionWithTypeArguments,
  isFunctionDeclaration,
  isFunctionExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isMethodDeclaration,
  isNewExpression,
  isObjectLiteralExpression,
  isPrivateIdentifier,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isPropertyDeclaration,
  isShorthandPropertyAssignment,
  isSetAccessorDeclaration,
  isSpreadAssignment,
  isSpreadElement,
  isTaggedTemplateExpression,
  isTypeAssertion,
  SyntaxKind,
} from 'typescript/ast';

import { literalName, unwrapped } from './bounded.ts';
import { BUILT_INS, PLATFORM_ALIKE } from './built-ins.ts';
import { isPrototypeEntry, nullPrototype, prototypeInitializer } from './exported-prototypes.ts';
import { answersOf } from './kept-code.ts';
import { ARRAY_OWN, lentValues } from './native-prototype-lending.ts';
import { knownKeys, takenApart } from './write-binding-paths.ts';
import {
  assignedTo,
  declaredAt,
  declaringOf,
  type Imported,
  type Keys,
  memberName,
} from './write-declarations.ts';
import { membersGiven } from './write-members.ts';

/** Operators whose source value may be either operand. */
const EITHER: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandToken,
  SyntaxKind.BarBarToken,
  SyntaxKind.QuestionQuestionToken,
]);

interface Selection {
  readonly keys: Keys;
  readonly allMembers: boolean;
  /** Key depths selected through an own-property copy, whose source prototype is not copied. */
  readonly copied?: readonly number[] | undefined;
}

interface Selected extends Selection {
  readonly value: Node;
}

/** Copy boundaries after a lexical prefix is added or selected members are consumed. */
function selected(value: Node, selection: Selection, prefix: Keys = [], consumed = 0): Selected {
  return {
    value,
    keys: [...prefix, ...selection.keys.slice(consumed)],
    allMembers: selection.allMembers,
    copied: selection.copied
      ?.filter((depth) => depth >= consumed)
      .map((depth) => depth - consumed + prefix.length),
  };
}

/** Possible lexical source values of a function alias; ordinary call results remain opaque. */
function valuesOf(value: Node, selection: Selection): readonly Selected[] {
  if (isIdentifier(value)) {
    const declared = declaringOf(value);
    if (declared?.own !== undefined) {
      return [selected(declared.own, selection)];
    }
    const variable = declared?.variable;
    if (variable === undefined) return [];
    const taken = takenApart(variable.name, value.text);
    const given = [
      ...(variable.initializer === undefined
        ? []
        : [{ value: variable.initializer, keys: taken.keys }]),
      ...taken.defaults,
      ...assignedTo(variable, value),
    ];
    return given.map((each) => selected(each.value, selection, each.keys));
  }
  if (isConditionalExpression(value)) {
    return [value.whenTrue, value.whenFalse].map((each) => selected(each, selection));
  }
  if (isBinaryExpression(value)) return binaryValues(value, selection);
  if (isPropertyAccessExpression(value) || isElementAccessExpression(value)) {
    const key = isPropertyAccessExpression(value) ? value.name.text : literalName(value);
    return [selected(value.expression, selection, [key])];
  }
  if (isClassDeclaration(value) || isClassExpression(value))
    return selectedClassMembers(value, selection);
  return isTypeAssertion(value)
    ? [selected(value.expression, selection)]
    : selectedMembers(value, selection);
}

/** A comma selects only its right value; logical operators retain either possible source value. */
function binaryValues(value: BinaryExpression, selection: Selection): readonly Selected[] {
  if (value.operatorToken.kind === SyntaxKind.CommaToken) {
    return [selected(value.right, selection)];
  }
  return EITHER.has(value.operatorToken.kind)
    ? [value.left, value.right].map((each) => selected(each, selection))
    : [];
}

type ClassSourceMember =
  | MethodDeclaration
  | PropertyDeclaration
  | GetAccessorDeclaration
  | SetAccessorDeclaration;

/**
 * Own runtime entries of a class (`statics`) or of its prototype, which shadow a base's even when an
 * accessor supplies no callable body; an instance field lives on each instance, not the prototype.
 */
function ownClassMembers(
  value: ClassLikeDeclaration,
  statics: boolean,
): readonly ClassSourceMember[] {
  return value.members.filter((member): member is ClassSourceMember => {
    if (
      !isMethodDeclaration(member) &&
      !isPropertyDeclaration(member) &&
      !isGetAccessorDeclaration(member) &&
      !isSetAccessorDeclaration(member)
    )
      return false;
    const kinds = new Set(member.modifiers?.map((modifier) => modifier.kind));
    return (
      !isPrivateIdentifier(member.name) &&
      kinds.has(SyntaxKind.StaticKeyword) === statics &&
      (statics || !isPropertyDeclaration(member) || kinds.has(SyntaxKind.AccessorKeyword)) &&
      !kinds.has(SyntaxKind.DeclareKeyword) &&
      !kinds.has(SyntaxKind.AbstractKeyword)
    );
  });
}

/** A selected data entry or method of a class or its prototype; accessor results remain opaque. */
function memberValues(member: ClassSourceMember, selection: Selection): readonly Selected[] {
  if (isMethodDeclaration(member)) return [selected(member, selection)];
  return isPropertyDeclaration(member) &&
    member.initializer !== undefined &&
    member.modifiers?.some((modifier) => modifier.kind === SyntaxKind.AccessorKeyword) !== true
    ? [selected(member.initializer, selection)]
    : [];
}

/** Explicit source bases re-enter the same bounded lexical value worklist. */
function inheritedClassMembers(
  value: ClassLikeDeclaration,
  selection: Selection,
): readonly Selected[] {
  return (value.heritageClauses ?? []).flatMap((clause): readonly Selected[] => {
    return clause.token === SyntaxKind.ExtendsKeyword
      ? clause.types.flatMap((type): readonly Selected[] =>
          isExpressionWithTypeArguments(type) ? [selected(type.expression, selection)] : [],
        )
      : [];
  });
}

/**
 * The own entries `selection` names before a base's, which a definite own entry shadows; a base is
 * asked `based.keys` instead.
 */
function ownBeforeBases(
  value: ClassLikeDeclaration,
  own: readonly ClassSourceMember[],
  selection: Selection,
  based: Selection,
): readonly Selected[] {
  const [key] = selection.keys;
  const named = own.filter((member) => {
    const name = memberName(member.name);
    return key === undefined || name === undefined || name === key;
  });
  const choices = named.flatMap((member) =>
    memberValues(member, selected(member, selection, [], 1)),
  );
  return key !== undefined && named.some((member) => memberName(member.name) === key)
    ? choices
    : [...choices, ...inheritedClassMembers(value, based)];
}

/** What `selection` names below a class's prototype: its own instance methods, before a base's. */
function prototypeMembers(value: ClassLikeDeclaration, selection: Selection): readonly Selected[] {
  if (!selection.allMembers && selection.keys.length === 0) return [];
  return ownBeforeBases(
    value,
    ownClassMembers(value, false),
    selection,
    selected(value, selection, ['prototype']),
  );
}

/**
 * Static callable selection keeps definite own entries before inherited source values; `prototype`
 * selects the instance methods alike, and a key the code computes may be either.
 */
function selectedClassMembers(
  value: ClassLikeDeclaration,
  selection: Selection,
): readonly Selected[] {
  if (!selection.allMembers && selection.keys.length === 0) return [];
  const [key] = selection.keys;
  const prototype =
    key === undefined || key === 'prototype'
      ? prototypeMembers(value, selected(value, selection, [], 1))
      : [];
  if (key === 'prototype') return prototype;
  const statics = ownBeforeBases(value, ownClassMembers(value, true), selection, selection);
  return [...statics, ...prototype];
}

/** Literal own entries keep copied sources' prototypes outside that one member selection. */
function ownObjectMembers(
  value: ObjectLiteralExpression,
  selection: Selection,
): readonly Selected[] {
  const [key] = selection.keys;
  return value.properties.flatMap((member): readonly Selected[] => {
    if (isSpreadAssignment(member)) {
      const copied = [...new Set([...(selection.copied ?? []), 0])].toSorted(
        (left, right) => left - right,
      );
      return [selected(member.expression, { ...selection, copied })];
    }
    if (isPrototypeEntry(member) && selection.copied?.includes(0) === true) return [];
    const named = memberName(member.name);
    if (key !== undefined && named !== undefined && named !== key) return [];
    if (isPropertyAssignment(member)) return [selected(member.initializer, selection, [], 1)];
    if (isShorthandPropertyAssignment(member)) return [selected(member.name, selection, [], 1)];
    return isMethodDeclaration(member) ? [selected(member, selection, [], 1)] : [];
  });
}

/** A written own key, including literal spreads, which cannot come from a prototype or call. */
function ownsObjectKey(value: ObjectLiteralExpression, key: string | undefined): boolean {
  if (key === undefined) return false;
  const pending = [value];
  for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
    for (const member of at.properties) {
      if (isSpreadAssignment(member)) {
        const spread = unwrapped(member.expression);
        if (isObjectLiteralExpression(spread)) pending.push(spread);
      } else if (!isPrototypeEntry(member) && memberName(member.name) === key) {
        return true;
      }
    }
  }
  return false;
}

/** The prototypes an object or an array written there inherits, which a module may lend it. */
const LENDERS = {
  array: ['Array.prototype', 'Object.prototype'],
  object: ['Object.prototype'],
} as const;

/** Literal members selected by a destructuring pattern or a source method alias. */
function selectedMembers(value: Node, selection: Selection): readonly Selected[] {
  if (!selection.allMembers && selection.keys.length === 0) return [];
  const [key] = selection.keys;
  if (isObjectLiteralExpression(value)) {
    const own = ownObjectMembers(value, selection);
    const shadowed = ownsObjectKey(value, key);
    const prototype = prototypeInitializer(value);
    const lent =
      shadowed || nullPrototype(value) ? [] : lentMembers(value, LENDERS.object, selection);
    return shadowed || prototype === undefined || selection.copied?.includes(0) === true
      ? [...own, ...lent]
      : [...own, selected(prototype, selection), ...lent];
  }
  if (isArrayLiteralExpression(value)) {
    return [...lentMembers(value, LENDERS.array, selection), ...arrayMembers(value, selection)];
  }
  return [];
}

/**
 * What a module lends `value` through `prototypes` of the name a selection reads first, which it
 * holds no own member of (`lentValues`): a function lent there is called as a known callee is. None
 * of a key the selection cannot read, nor of a source an own-property copy reads, whose prototype
 * it does not copy.
 */
function lentMembers(
  value: Node,
  prototypes: readonly string[],
  selection: Selection,
): readonly Selected[] {
  const [key] = selection.keys;
  if (key === undefined || ARRAY_OWN.test(key) || selection.copied?.includes(0) === true) return [];
  return lentValues(value, prototypes, key).map((lent) => selected(lent, selection, [], 1));
}

/** Each element of an array written there that a selection may read. */
function arrayMembers(value: ArrayLiteralExpression, selection: Selection): readonly Selected[] {
  const [key] = selection.keys;
  let unknown = key === undefined;
  return value.elements.flatMap((member, index): readonly Selected[] => {
    if (isSpreadElement(member)) {
      unknown = true;
      return [selected(member.expression, selection, [undefined], 1)];
    }
    return unknown || key === String(index) ? [selected(member, selection, [], 1)] : [];
  });
}

/** Paths beyond the bound inspect all nested members once, without making ordinary objects callable. */
const FOLLOWED = { paths: 8 } as const;
const ALL_MEMBERS = JSON.stringify([[], true]);

/** The body-bearing declaration of the same lexical overload set, where its source supplies one. */
function implementedFunction(value: Node): Node {
  if (!isFunctionDeclaration(value) || value.body !== undefined || value.name === undefined)
    return value;
  const own = declaredAt(value.parent, value.name.text)?.own;
  return own !== undefined && isFunctionDeclaration(own) && own.body !== undefined ? own : value;
}

/** Named function and class binding replacements retain their original selected value paths. */
function reassignedValues(value: Node, selection: Selection): readonly Selected[] {
  const declaration = implementedFunction(value);
  if (!isFunctionDeclaration(declaration) && !isClassDeclaration(declaration)) return [];
  return assignedTo(declaration).map((each) => selected(each.value, selection, each.keys));
}

/** Matching member replacements retain their source selections without replacing parent callables. */
function assignedMembers(value: Node, selection: Selection): readonly Selected[] {
  const { keys, allMembers } = selection;
  if (!isIdentifier(value) || (!allMembers && keys.length === 0)) return [];
  return membersGiven(value).flatMap((given): readonly Selected[] => {
    const matches =
      allMembers ||
      (given.path.length <= keys.length &&
        given.path.every(
          (key, index) => key === undefined || keys[index] === undefined || key === keys[index],
        ));
    if (!matches) return [];
    return [
      selected(given.value, selection, given.keys, allMembers ? keys.length : given.path.length),
    ];
  });
}

/** The selected member path and own-copy boundaries used by the same finite visit bound. */
function selectionKey(selection: Selection): string {
  const { keys, allMembers, copied } = selection;
  return JSON.stringify(
    copied === undefined || copied.length === 0 ? [keys, allMembers] : [keys, allMembers, copied],
  );
}

/** The imported callable selected in this lexical scope, beside source function bodies. */
function callableImports(
  value: Node,
  keys: Keys,
): readonly { readonly imported: Imported; readonly path: readonly string[] }[] {
  const imported = isIdentifier(value) ? declaringOf(value)?.imported : undefined;
  return imported === undefined ? [] : [{ imported, path: knownKeys(keys) }];
}

/** What a call answers, through an await of it. */
function answerOf(node: Node): Node {
  return isAwaitExpression(node) ? unwrapped(node.expression) : node;
}

/** The callee of what a call answers: a call's, a construction's or a tag's. */
function calleeOf(node: Node): Node | undefined {
  const answer = answerOf(node);
  if (isCallExpression(answer) || isNewExpression(answer)) return answer.expression;
  return isTaggedTemplateExpression(answer) ? answer.tag : undefined;
}

/**
 * Whether a name is the platform's: one of its globals that the code declares nowhere, or declares as
 * a stand-in of its own (`const Promise = { … }`, a class), which the readers follow by its source.
 * A parameter, or a variable that holds what a call answers, is the application's.
 */
function platformName(name: Identifier): boolean {
  if (!BUILT_INS.has(name.text) && !PLATFORM_ALIKE.has(name.text)) return false;
  const variable = declaringOf(name)?.variable;
  return (
    variable === undefined ||
    (variable.initializer !== undefined && calleeOf(unwrapped(variable.initializer)) === undefined)
  );
}

/** What a callee is read off or called of next, from the end of its chain toward where it starts. */
function startStep(at: Node): Node | undefined {
  if (isPropertyAccessExpression(at) || isElementAccessExpression(at)) return at.expression;
  if (!isIdentifier(at)) return calleeOf(at);
  const variable = declaringOf(at)?.variable;
  return variable !== undefined && isIdentifier(variable.name) ? variable.initializer : undefined;
}

/**
 * Whether a callee starts at a name the platform holds, through its member reads, its calls and the
 * variables it is read off: `Promise` of `Promise.resolve(x).then`, `ReadableStream` of a `stream`
 * constructed by it.
 */
function startsAtPlatform(callee: Node): boolean {
  const seen = new Set<Node>();
  let at: Node | undefined = callee;
  while (at !== undefined && !seen.has(at)) {
    seen.add(at);
    const here = isExpression(at) ? unwrapped(at) : at;
    if (isIdentifier(here) && platformName(here)) return true;
    at = startStep(here);
  }
  return false;
}

/**
 * Whether `node` is what a call of a function the code writes answers: the only answer left
 * unfollowed. A native call's (`Promise.resolve(x).then`, `new FormData().get`, `[x].map(f).at`) is
 * read by the readers of the native method it is read off, the callee of an import or of a
 * parameter names no function written here, a construction's, or a function's that answers only
 * constructions (`make(state).get()`, `new Made(state).read()`), is read by the construction readers,
 * and a name the platform holds is taken for its own where the code gives what it constructs a
 * method of its own (`stream.getReader = …`, a known limit).
 */
function unfollowedAnswer(node: Node): boolean {
  const callee = calleeOf(node);
  if (callee === undefined || isNewExpression(answerOf(node)) || startsAtPlatform(callee))
    return false;
  const { functions } = collectedSources({ value: callee, keys: [], allMembers: false }, false);
  return functions.some((fn) => answersOf(fn).some((each) => !isNewExpression(unwrapped(each))));
}

interface FunctionSources {
  readonly functions: readonly Node[];
  readonly imports: readonly { readonly imported: Imported; readonly path: readonly string[] }[];
  readonly opaque: boolean;
}

/** What `each` selects: past the bound on the paths one value is visited by, every member of it. */
function boundedSelection(each: Selected, visited: number): Selection {
  const bounded = visited >= FOLLOWED.paths;
  return {
    keys: bounded ? [] : each.keys,
    allMembers: bounded || each.allMembers,
    copied: bounded ? [] : each.copied,
  };
}

/**
 * Source callables and imported callable identities selected from `initial`, and, where `probing`,
 * whether a value the callee may be, or one it is read off, is what a call of a function written
 * here answers, which this does not follow (`opaque`): what a call of it runs is then not all among
 * them. A callee's own search (`probing` false) does not look for an unfollowed answer.
 */
function collectedSources(initial: Selected, probing: boolean): FunctionSources {
  const pending: Selected[] = [initial];
  const seen = new Map<Node, Set<string>>();
  const functions = new Set<Node>();
  const imports: { readonly imported: Imported; readonly path: readonly string[] }[] = [];
  let opaque = false;
  while (pending.length > 0) {
    const each = pending.pop();
    if (each === undefined) break;
    const at = isExpression(each.value) ? unwrapped(each.value) : each.value;
    const paths = seen.get(at) ?? new Set<string>();
    const selection = boundedSelection(each, paths.size);
    const { keys } = selection;
    const asked = selectionKey(selection);
    if (paths.has(asked) || paths.has(ALL_MEMBERS)) continue;
    paths.add(asked);
    seen.set(at, paths);
    imports.push(...callableImports(at, keys));
    pending.push(...reassignedValues(at, selection), ...assignedMembers(at, selection));
    if (
      keys.length === 0 &&
      (isFunctionDeclaration(at) ||
        isFunctionExpression(at) ||
        isArrowFunction(at) ||
        isMethodDeclaration(at))
    ) {
      functions.add(implementedFunction(at));
    } else {
      opaque ||= probing && unfollowedAnswer(at);
      pending.push(...valuesOf(at, selection));
    }
  }
  return { functions: [...functions], imports, opaque };
}

/**
 * Source callables and imported callable identities, without reading a function's own data fields,
 * and whether the callee is `opaque` (`collectedSources`).
 */
export function functionSources(value: Node, selectionKeys: Keys = []): FunctionSources {
  return collectedSources({ value, keys: selectionKeys, allMembers: false }, true);
}

/**
 * Source callables and imported callable identities in `value` or any member it holds; an
 * unfollowed answer is not looked for here.
 */
export function containedFunctionSources(value: Node): Omit<FunctionSources, 'opaque'> {
  return collectedSources({ value, keys: [], allMembers: true }, false);
}

/**
 * The functions a module lends any value through a native prototype as `method` (`lentValues`),
 * which a receiver of no own method of the name runs with itself as `this`: of every prototype,
 * for the receiver may be of any kind.
 */
export function lentMethods(receiver: Node, method: string): readonly Node[] {
  return lentValues(receiver, undefined, method).flatMap(
    (value) => functionSources(value).functions,
  );
}

/** Every source-written function a lexical value may name, with cycles and calls left opaque. */
export function functionNodes(value: Node, selectionKeys: Keys = []): readonly Node[] {
  return functionSources(value, selectionKeys).functions;
}
