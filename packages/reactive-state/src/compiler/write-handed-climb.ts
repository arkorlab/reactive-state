import {
  type BindingElement,
  type CallExpression,
  type ElementAccessExpression,
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isArrowFunction,
  isAwaitExpression,
  isBindingElement,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isElementAccessExpression,
  isExpression,
  isForOfStatement,
  isIdentifier,
  isJsxAttributes,
  isJsxElement,
  isJsxExpression,
  isJsxFragment,
  isJsxOpeningElement,
  isJsxSelfClosingElement,
  isJsxSpreadAttribute,
  isNewExpression,
  isObjectLiteralExpression,
  isParameterDeclaration,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isSpreadElement,
  isTaggedTemplateExpression,
  isTemplateSpan,
  isVariableDeclaration,
  isVariableDeclarationList,
  type NewExpression,
  type Node,
  type ParameterDeclaration,
  type PropertyAccessExpression,
  type TaggedTemplateExpression,
  SyntaxKind,
  type VariableDeclaration,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { type FrameBinding, frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { selected, selectedPropertyKey } from './input-selections.ts';
import { bindingIdentifiers } from './scope.ts';
import type { Keys } from './write-declarations.ts';
import { borrowedCallbackWrites } from './write-handed-borrowed.ts';
import { declaredMethod } from './write-handed-classes.ts';
import { answeredPath, copiedInto, fromEntriesKey, setsMembers } from './write-handed-copies.ts';
import {
  type Callable,
  type Callees,
  type Written,
  answersAt,
  holdsAsPart,
  type Invocation,
  invocationsOf,
  isArgumentOf,
  isCallable,
  patternOwner,
  sameNode,
  writesAt,
} from './write-handed-formals.ts';
import { getterPath, ownSelves } from './write-handed-getters.ts';
import { isWild, SPREAD_KEY, spreadPath } from './write-handed-keys.ts';
import {
  boundMethodUse,
  callbackWrites,
  containerUse,
  type MethodUse,
  methodUse,
} from './write-handed-methods.ts';
import {
  answersReceiver,
  changesReceiver,
  nativeUse,
  writtenContainer,
} from './write-handed-natives.ts';
import { formalBehind } from './write-handed-origins.ts';
import { patternTarget } from './write-handed-patterns.ts';
import {
  answers,
  assigns,
  disposes,
  isExported,
  isUsing,
  isWrapping,
  outerOf,
  ownedBy,
  reads,
  rootAndKeys,
  scopeOf,
  writtenAt,
} from './write-handed-syntax.ts';
import { diverges, overwrittenObjectEntry, storageUse } from './write-handed-wildcards.ts';

/**
 * Whether a use of what a formal holds may write it (`writtenThrough`), read along the path at
 * which it lies within what each expression is: `[]` where the expression is it, or a part of it,
 * whose member slots an assignment writes into; a longer path where an array, an object or a name
 * holds it at that member, whose own slots and other members are no part of it — but a method
 * called on it runs with it (`holderCall`). A use reads past a wrapper, `await`, a condition's
 * branch, a logical operand, what holds it as a part, a member taken off it or off what holds it,
 * and the answer of a call that may hold it — one whose function answers it as it is too
 * (`handedStep`) — to where it is used; a name it is put into — a variable, a member of an object of
 * the module's own that it does not export, an element a native array, `Map` or `Set` of its own
 * stores — holds it too, at its path, and is read the same way (`held`), and so does what a `for …
 * of` binds of it.
 */

/**
 * How a function uses what a formal is handed: writes it; only answers it through a call's answer;
 * answers it as it is, by a `return` or a `yield` of its own; or reads it.
 */
export type HandedUse = 'writes' | 'returns' | 'answers' | 'reads';

/** A name that holds what a formal is handed — at `path` within what it holds — read in `scope`. */
export interface Bound {
  readonly name: Identifier;
  readonly declaration: FrameBinding;
  readonly path: Keys;
  readonly scope: Node;
}

/** A read of one formal's uses: the function's, how calls resolve, what functions write, the names to read. */
export interface Walk {
  readonly fn: Callable;
  readonly callees: Callees;
  readonly written: (fn: Node) => Written;
  readonly pending: Bound[];
}

/** How the walk through a use stands, and, once it knows, whether the use writes what the formal holds. */
interface Climb {
  at: Node;
  /** Where what the formal holds lies within what `at` is: `[]` where `at` is it, or a part of it. */
  path: Keys;
  /** Whether `at` is a member slot of what the formal holds, which an assignment of `at` writes into. */
  slot: boolean;
  /** Whether a call's answer or an `await` stands between `at` and what the formal holds. */
  through: boolean;
  /** Whether the use answers it to the caller through a call's answer, rather than writing it. */
  returned?: boolean;
  /** Whether the use answers it to the caller as it is, by a `return` of the function's own. */
  answered?: boolean;
  written?: boolean;
}

/** Whether what `reference`, a read of `bound`, holds may be written where `walk`'s function uses it. */
export function writtenThrough(reference: Identifier, bound: Bound, walk: Walk): HandedUse {
  return writtenAlong(reference, bound.path, walk);
}

/**
 * How what `reference` reads is used where `walk`'s function uses it, the formal's value lying at
 * `path` of it: written, only answered to the caller through a call's answer, answered as it is, or
 * read.
 */
export function writtenAlong(reference: Node, path: Keys, walk: Walk): HandedUse {
  const climb: Climb = { at: reference, path, slot: false, through: false };
  for (let next = step(climb, walk); next !== undefined; next = step(climb, walk)) climb.at = next;
  if (!(climb.written ?? true)) return climb.answered === true ? 'answers' : 'reads';
  return climb.returned === true ? 'returns' : 'writes';
}

/** What the walk reads next, or `undefined` once it knows whether the use writes what the formal holds. */
function step(climb: Climb, walk: Walk): Node | undefined {
  const { at } = climb;
  const { parent } = at;
  const answered = callStep(climb, walk);
  if (answered !== undefined || climb.written !== undefined) return answered;
  if (isWrapping(parent)) return parent;
  if (isAwaitExpression(parent) || (holdsAsPart(parent, at) && !isArrayLiteralExpression(parent))) {
    climb.through ||= isAwaitExpression(parent);
    climb.slot = false;
    return parent;
  }
  if (
    (isPropertyAccessExpression(parent) || isElementAccessExpression(parent)) &&
    parent.expression === at
  )
    return memberStep(climb, parent, walk);
  // A slot of it a pattern an assignment or a loop assigns into is written there.
  if (climb.slot && patternTarget(parent, at)) {
    climb.written = true;
    return undefined;
  }
  const holder = containerStep(climb, parent, walk.callees);
  if (holder === null) {
    climb.written = false;
    return undefined;
  }
  if (holder === undefined) return heldStep(climb, walk);
  // An object's own methods and accessors may write what it holds through `this`, however they run.
  if (isObjectLiteralExpression(holder) && thisWrites(ownSelves(holder), climb.path, walk)) {
    climb.written = true;
    return undefined;
  }
  return holder;
}

/**
 * A member read: of what the formal holds, a slot of it; of what holds it, closer to it, or none of
 * it — but a method called on what holds it, at a key that is none of it or one it cannot name,
 * which runs with it (`holderCall`).
 */
function memberStep(
  climb: Climb,
  member: PropertyAccessExpression | ElementAccessExpression,
  walk: Walk,
): Node | undefined {
  if (climb.path.length === 0) {
    climb.slot = true;
    return member;
  }
  const [head, ...rest] = climb.path;
  const key = frameMemberName(member);
  const call = calledWith(member);
  const apart = diverges(climb.path, key) || overwrittenObjectEntry(head, member.expression, key);
  if (call !== undefined && (apart || isWild(head))) return holderCall(climb, call, member, walk);
  // Another member, but a getter of the object it lies in, which may answer it (`getterPath`).
  const read = apart ? getterPath(member, climb.path) : rest;
  if (read === undefined) {
    climb.written = false;
    return undefined;
  }
  climb.path = read;
  climb.slot = false;
  return member;
}

/** The call that runs `member` as a method, with what it is read off as `this`: a call of it, or a template it tags. */
function calledWith(member: Node): CallExpression | TaggedTemplateExpression | undefined {
  const outer = outerOf(member);
  const { parent } = outer;
  if (isCallExpression(parent)) return parent.expression === outer ? parent : undefined;
  return isTaggedTemplateExpression(parent) && parent.tag === outer ? parent : undefined;
}

/**
 * Where a call of a method of what holds the formal's value runs with it — `box.keep()` — whether
 * it may write it: a method of the application's whose own `this` may (`thisWrites`), one the
 * compile does not read, one of the language's arrays, `Map`s and `Set`s that calls a function it
 * is given that may write what it is handed with what the container holds (`callbackWrites`), one
 * by no name of theirs, which may be a library's. Otherwise what it answers may hold it, read on
 * from the call — but where it answers what is new (`containerUse`).
 */
function holderCall(
  climb: Climb,
  call: CallExpression | TaggedTemplateExpression,
  member: PropertyAccessExpression | ElementAccessExpression,
  walk: Walk,
): Node | undefined {
  const name = frameMemberName(member);
  const { functions, unread } = walk.callees.functionsOf(member, []);
  let use: MethodUse;
  if (unread) use = 'writes';
  else if (functions.length > 0)
    use = thisWrites(functions, climb.path, walk) ? 'writes' : 'answers';
  else if (isCallExpression(call) && callbackWrites(call, name, walk.callees, walk.written))
    use = 'writes';
  else use = containerUse(name, member.expression, walk.callees);
  if (use !== 'answers') {
    climb.written = use === 'writes';
    return undefined;
  }
  climb.path = [];
  climb.slot = false;
  climb.through = true;
  return call;
}

/** The functions whose own `this` is being read, by the path the formal's value lies at: met again, they add nothing. */
const SELVES = new Map<Node, Set<string>>();

/**
 * Whether one of `functions`, run with what holds the formal's value as `this` — at `path` of it —
 * may write it there: `this.item.current = value` of `{ item: target, keep() { … } }`, read as a use
 * of the function's own. An arrow has no `this` of its own; the walk reads it where it reads names.
 */
function thisWrites(functions: readonly Node[], path: Keys, walk: Walk): boolean {
  const asked = JSON.stringify(path);
  return functions.some((fn) => {
    if (!isCallable(fn) || isArrowFunction(fn)) return false;
    const paths = SELVES.get(fn) ?? new Set<string>();
    if (paths.has(asked)) return false;
    paths.add(asked);
    SELVES.set(fn, paths);
    try {
      const own: Walk = { ...walk, fn };
      return selvesOf(fn).some((self) => writtenAlong(self, path, own) === 'writes');
    } finally {
      paths.delete(asked);
    }
  });
}

/** The reads of `this` in a function's own code: none within a function of its own, but an arrow, or a class. */
function selvesOf(fn: Callable): readonly Node[] {
  const found: Node[] = [];
  const visit = (node: Node): void => {
    if (node.kind === SyntaxKind.ThisKeyword) {
      found.push(node);
      return;
    }
    const own = (isCallable(node) && !isArrowFunction(node)) || isClassLike(node);
    if (!own) node.forEachChild(visit);
  };
  fn.forEachChild(visit);
  return found;
}

/** Whether `node` is a class, which has a `this` of its own. */
function isClassLike(node: Node): boolean {
  return isClassDeclaration(node) || isClassExpression(node);
}

/** What holds what the walk reads as a part — an array, an object — at the path it is put at. */
function containerStep(climb: Climb, parent: Node, callees: Callees): Node | null | undefined {
  const { at, path } = climb;
  let holder: Node | undefined;
  if (isArrayLiteralExpression(parent)) {
    holder = parent;
    climb.path = [fromEntriesKey(parent, at, callees), ...path];
  } else if (isSpreadElement(parent) && isArrayLiteralExpression(parent.parent)) {
    holder = parent.parent;
    climb.path = [undefined, ...path.slice(1)];
  } else if (
    (isPropertyAssignment(parent) && parent.initializer === at) ||
    (isShorthandPropertyAssignment(parent) && sameNode(parent.name, at))
  ) {
    holder = parent.parent;
    const key = selectedPropertyKey(parent.name);
    const last =
      key !== undefined && isObjectLiteralExpression(holder)
        ? selected(holder, key).value
        : undefined;
    if (last !== undefined && !sameNode(last, at)) return null;
    climb.path = [key ?? SPREAD_KEY, ...path];
  } else if (isSpreadAssignment(parent)) {
    holder = parent.parent;
    climb.path = spreadPath(path);
  }
  if (
    holder === undefined ||
    (!isObjectLiteralExpression(holder) && !isArrayLiteralExpression(holder))
  )
    return undefined;
  climb.slot = false;
  return holder;
}

/** What the walk reads next where a name, a default, an assignment or a loop takes what it holds. */
function heldStep(climb: Climb, walk: Walk): Node | undefined {
  const { at } = climb;
  const { parent } = at;
  // A default a pattern assigns its name, `({ kept = target } = given)`, holds it as that name.
  if (isShorthandPropertyAssignment(parent) && sameNode(parent.objectAssignmentInitializer, at)) {
    climb.written = !held(parent.name, climb.path, walk);
    return undefined;
  }
  if (assigns(parent, at)) {
    if (!heldBy(parent.left, climb.path, walk)) {
      climb.written = true;
      return undefined;
    }
    climb.slot = false;
    return parent;
  }
  if (isForOfStatement(parent) && parent.expression === at) {
    climb.written = !iterated(parent.initializer, climb.path, walk);
    return undefined;
  }
  if ((isCallExpression(parent) || isNewExpression(parent)) && isArgumentOf(parent, at))
    return handedStep(climb, parent, walk);
  climb.written = usedAt(parent, climb, walk);
  return undefined;
}

/**
 * Where a call is handed what the walk reads: held where it stores it in a container of the file's
 * own (`stored`); written where what it runs may write it (`handedUse`); read on from the call where
 * what it runs answers it as it is, which the call's answer then holds — as `identity(target)` of
 * `function identity(item) { return item; }` does; read otherwise.
 */
function handedStep(
  climb: Climb,
  call: CallExpression | NewExpression,
  walk: Walk,
): Node | undefined {
  const use =
    isCallExpression(call) && stored(call, climb.at, climb, walk)
      ? 'reads'
      : handedUse(call, climb.at, walk);
  if (use !== 'answers') {
    climb.written = use === 'writes';
    return undefined;
  }
  climb.path = [];
  climb.slot = false;
  climb.through = true;
  return call;
}

/**
 * Whether `name`, a binding of the file's own that no other module may reach — a variable of
 * `walk`'s function, of a function around it, of the module that it does not export — holds what
 * the walk reads at `path`, to be read the same way; none of a formal of another function.
 */
function held(name: Node, path: Keys, walk: Walk): boolean {
  if (!isIdentifier(name)) return false;
  const declaration = frameDeclarationOf(name);
  if (declaration?.getSourceFile() !== walk.fn.getSourceFile()) return false;
  const own = isParameterDeclaration(declaration) && declaration.parent === walk.fn;
  const local = isVariableDeclaration(declaration) && !isExported(declaration, name);
  if (!own && !local) return false;
  const scope = scopeOf(declaration);
  const bound = bindingIdentifiers(declaration.name).filter((each) => each.text === name.text);
  walk.pending.push(...bound.map((each) => ({ name: each, declaration, path, scope })));
  return true;
}

/** Whether what an assignment writes into, a name or a member of one of the file's own, holds what the walk reads. */
function heldBy(target: Expression, path: Keys, walk: Walk): boolean {
  const { root, keys } = rootAndKeys(target);
  // A member of what a formal holds is the caller's: what is put there outlives the call.
  if (keys.length > 0 && formalBehind(root, keys.length > 1, walk.callees)) return false;
  return held(root, [...keys, ...path], walk);
}

/** Whether what a `for … of` binds of what the walk reads — an element of it — is held as a name the walk reads, not disposed (`using`). */
function iterated(initializer: Node, path: Keys, walk: Walk): boolean {
  const element = path.slice(1);
  if (!isVariableDeclarationList(initializer))
    return isExpression(initializer) && heldBy(initializer, element, walk);
  if (isUsing(initializer)) return false;
  for (const declaration of initializer.declarations) {
    const scope = scopeOf(declaration);
    // A pattern's names are read as what the formal holds, or a part of it, whatever key they take.
    const at = isIdentifier(declaration.name) ? element : [];
    const bound = bindingIdentifiers(declaration.name);
    walk.pending.push(...bound.map((name) => ({ name, declaration, path: at, scope })));
  }
  return true;
}

/**
 * Where a call of one of the language's globals given what the walk reads (`nativeUse`), or of a
 * method of what the formal holds (`methodOn`), takes the walk: past it where what it answers may
 * hold it — the formal's value, or a part of it — at the keys it answers it at (`answeredPath`), or
 * to its verdict. What the language copies into another argument, that argument holds there
 * (`copiedInto`), whatever is done with what the call answers.
 */
function callStep(climb: Climb, walk: Walk): Node | undefined {
  const { at } = climb;
  const { parent } = at;
  const changes =
    boundMethodUse(parent, at, walk.callees, walk.written) ??
    nativeUse(parent, at, walk.callees, walk.written);
  // What the language sets members of, holding what the walk reads at one, changes none it held.
  const holds = climb.path.length > 0 && setsMembers(parent, at, walk.callees);
  const native = changes === 'writes' && holds ? 'answers' : changes;
  const copied =
    native === undefined ? undefined : copiedInto(parent, at, climb.path, walk.callees);
  if (
    copied !== undefined &&
    (copied.target === undefined || !heldBy(copied.target, copied.path, walk))
  ) {
    climb.written = true;
    return undefined;
  }
  const calls = climb.slot ? calledWith(at) : undefined;
  const use = native ?? (calls === undefined ? undefined : methodOn(calls, at, walk));
  if (use === 'reads' || use === 'writes') climb.written = use === 'writes';
  if (use !== 'answers') return undefined;
  const path = calls === undefined ? answeredPath(parent, at, climb.path, walk.callees) : [];
  if (path === undefined) {
    climb.written = false;
    return undefined;
  }
  climb.through = true;
  climb.slot = false;
  climb.path = path;
  // A method's call, past the wrappers around the member it runs, answers on from the call itself.
  return calls ?? parent;
}

/**
 * How a call of a method of what the formal holds uses it (`methodUse`): of the language's reading
 * methods, one given a function that may write what it is handed — or one the compile does not
 * read — which it may call with an element, writes it.
 */
function methodOn(
  call: CallExpression | TaggedTemplateExpression,
  at: Node,
  walk: Walk,
): MethodUse {
  const name = frameMemberName(unwrapped(at as Expression));
  // A method a class the value is declared as declares runs its code, which may write it.
  if (name !== undefined && declaredMethod(at, name, walk.callees)) return 'writes';
  // A tag is handed the template's text first, which no callback is.
  return methodUse(
    name,
    () => isCallExpression(call) && callbackWrites(call, name, walk.callees, walk.written),
    at,
    walk.callees,
  );
}

/**
 * Whether a call that is handed what the walk reads stores it in an array, a `Map` or a `Set` of
 * the file's own, which then holds it at an element (`held`): `parts.push(item)` — by the
 * language's own method alone (`writtenContainer`), not by one of the application's of that name,
 * which `handedOn` reads.
 */
function stored(call: CallExpression, argument: Node, climb: Climb, walk: Walk): boolean {
  const callee = unwrapped(call.expression);
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return false;
  const name = frameMemberName(callee) ?? '';
  const use = storageUse(call, name, argument as Expression);
  if (use === undefined || !writtenContainer(callee.expression, name, walk.callees)) return false;
  if (use === 'ignored') return true;
  const { root, keys } = rootAndKeys(callee.expression);
  return held(root, [...keys, undefined, ...climb.path], walk);
}

/**
 * Whether `parent`, which uses what the walk reads, may write it (`writtenAt`); a call it is
 * handed to, read the same way (`handedOn`), but one that stores it in a container of the file's
 * own (`stored`); a name it initializes, or is a default of, which holds it too and is read as the
 * formal is; JSX of a component that may write its props; and any use but a read (`reads`).
 */
function usedAt(parent: Node, climb: Climb, walk: Walk): boolean {
  const { at } = climb;
  const written = writtenAt(parent, at, climb.slot);
  if (written !== undefined) return written;
  // Running what it holds writes nothing of it here; a method of it is read as `callStep` reads it.
  if (isCallExpression(parent) || isNewExpression(parent))
    return parent.expression === at ? climb.slot : handedOn(parent, at, walk);
  if (isTemplateSpan(parent)) {
    const tagged = parent.parent.parent;
    return isTaggedTemplateExpression(tagged) && handedOn(tagged, at, walk);
  }
  if (isVariableDeclaration(parent) || isParameterDeclaration(parent) || isBindingElement(parent))
    return !initialized(parent, climb, walk);
  if (isJsxExpression(parent) || isJsxSpreadAttribute(parent)) return jsxWrites(parent, walk);
  if (answers(parent, at)) {
    if (!ownedBy(parent, walk.fn)) return true;
    // Answered through a call's answer, it is the caller's to write where it uses the answer.
    climb.returned = climb.through;
    climb.answered = !climb.through;
    return climb.through;
  }
  return !reads(parent, at);
}

/** Whether a name a declaration initializes with what the walk reads, or gives it as a default, is read as it holds it, not disposed (`using`). */
function initialized(
  parent: VariableDeclaration | ParameterDeclaration | BindingElement,
  climb: Climb,
  walk: Walk,
): boolean {
  const declaration = isBindingElement(parent) ? patternOwner(parent) : parent;
  if (declaration === undefined || parent.name === undefined || disposes(declaration)) return false;
  const scope = scopeOf(declaration);
  // A pattern's names are read as what the formal holds, or a part of it, whatever key they take.
  const path = isIdentifier(parent.name) ? climb.path : [];
  const bound = bindingIdentifiers(parent.name);
  // A name another module may reach — exported, or listed in an export — lets what it holds out.
  const exported =
    isVariableDeclaration(declaration) && bound.some((name) => isExported(declaration, name));
  if (exported) return false;
  walk.pending.push(...bound.map((name) => ({ name, declaration, path, scope })));
  return true;
}

/**
 * Whether `call`, handed `argument`, may write it: what it runs is read the same way, and writes
 * the formal it lands at; or it runs what the compile does not read, or none of the application's
 * functions — the language's, a library's; or it takes it at no formal — a receiver `call` is
 * given, the function `Reflect.apply` is.
 */
function handedOn(call: Node, argument: Node, walk: Walk): boolean {
  return handedUse(call, argument, walk) !== 'reads';
}

/**
 * How `call`, handed `argument`, uses it: written as `handedOn` reads it; answered where a function
 * it runs, which writes none of it, answers the formal it lands at as it is (`answersAt`); read.
 */
function handedUse(call: Node, argument: Node, walk: Walk): 'writes' | 'answers' | 'reads' {
  let landed = false;
  let answered = false;
  for (const invocation of invocationsOf(call, walk.callees)) {
    const use = invocationUse(invocation, argument, walk);
    if (use === 'writes') return use;
    landed ||= use !== undefined;
    answered ||= use === 'answers';
  }
  if (!landed) return 'writes';
  return answered ? 'answers' : 'reads';
}

/**
 * How one way a call runs a function uses `argument`, as `handedUse` reads it; as what a borrowed
 * call hands it as `this`, written where it may change that (`changesReceiver`), answered where it
 * may answer it or a part of it (`answersReceiver`). `undefined` where it lands at none of its
 * formals, nor as `this`.
 */
function invocationUse(
  invocation: Invocation,
  argument: Node,
  walk: Walk,
): 'writes' | 'answers' | 'reads' | undefined {
  const { resolved, actuals, receiver } = invocation;
  const actual = actuals.find((each) => each.node === argument);
  // What a `bind` no code may run is handed lands at a call that never comes.
  if (invocation.idle === true)
    return actual !== undefined || sameNode(receiver, argument) ? 'reads' : undefined;
  if (actual === undefined && sameNode(receiver, argument)) {
    if (changesReceiver(resolved) || borrowedCallbackWrites(invocation, walk.callees, walk.written))
      return 'writes';
    return answersReceiver(resolved) ? 'answers' : 'reads';
  }
  if (actual === undefined) return undefined;
  if (resolved.unread || resolved.functions.length === 0) return 'writes';
  let answered = false;
  for (const fn of resolved.functions) {
    const written = walk.written(fn);
    if (writesAt(written, actual)) return 'writes';
    answered ||= answersAt(written, actual);
  }
  return answered ? 'answers' : 'reads';
}

/** The props a component takes: its first formal, whole. */
const PROPS = { index: 0, spread: false } as const;

/**
 * Whether JSX hands what it holds to a component that may write its props: one the compile reads
 * that writes its first formal, or one it cannot tell — not an element of the browser's own, nor
 * a library's component or the language's, which read what they are handed.
 */
function jsxWrites(node: Node, walk: Walk): boolean {
  let at = node.parent;
  // A fragment renders its children as they are.
  if (isJsxFragment(at)) return false;
  if (isJsxAttributes(at.parent)) at = at.parent.parent;
  else if (isJsxAttributes(at)) at = at.parent;
  else if (isJsxElement(at)) at = at.openingElement;
  if (!isJsxOpeningElement(at) && !isJsxSelfClosingElement(at)) return true;
  const tag = at.tagName;
  if (isIdentifier(tag) && /^[a-z]/u.test(tag.text)) return false;
  if (!isExpression(tag)) return true;
  const { functions, unread } = walk.callees.functionsOf(tag, []);
  const props = { ...PROPS, node, value: tag };
  return unread || functions.some((fn) => writesAt(walk.written(fn), props));
}
