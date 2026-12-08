import {
  type ArrayLiteralExpression,
  type CallExpression,
  type Expression,
  type GetAccessorDeclaration,
  type Identifier,
  isArrayLiteralExpression,
  isArrowFunction,
  isBinaryExpression,
  isClassDeclaration,
  isClassExpression,
  isConditionalExpression,
  isElementAccessExpression,
  isFunctionDeclaration,
  isFunctionExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isLiteralExpression,
  isMethodDeclaration,
  isObjectLiteralExpression,
  isOmittedExpression,
  isParameterDeclaration,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isSpreadElement,
  isTypeAssertion,
  type MethodDeclaration,
  type Node,
  type ObjectLiteralElementLike,
  type ObjectLiteralExpression,
  type ParameterDeclaration,
  SyntaxKind,
  type VariableDeclaration,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { type Construction, handedArguments } from './constructions.ts';
import { formalRead, unfollowedReads } from './constructor-formal-reads.ts';
import {
  type At,
  nextKey,
  pastKey,
  patternSteps,
  placeOf,
  throughPattern,
} from './constructor-selections.ts';
import { functionSources } from './cross-functions.ts';
import { isPrototypeEntry } from './exported-prototypes.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import {
  basesOf,
  type Constructible,
  type ConstructorLike,
  constructorOf,
  type InstanceField,
  instanceFields,
  superCalls,
} from './instance-fields.ts';
import { looseThis } from './instance-this-reads.ts';
import { answersOf } from './kept-code.ts';
import {
  alternatePrototypeOwners,
  type PrototypePatch,
  prototypePatches,
} from './prototype-patches.ts';
import { bindingIdentifiers } from './scope.ts';
import { knownKeys } from './write-binding-paths.ts';
import { assignedTo, type Keys, memberName } from './write-declarations.ts';

/**
 * What an instance's fields keep of what its construction hands its constructor: the arguments of
 * the `new`, or of a native `Reflect.construct` (`constructions.ts`) — and, of a base class, what
 * the subclass's `super(…)` hands it, of the subclass's own arguments in turn — that a field's value
 * is, or holds, of the keys a query reads off the instance; a function's `new` alike.
 * A field is followed as `constructor-formal-reads.ts` reads a constructor: through what its value
 * is written as (a formal, whole or taken apart — the rest of an array from its place on — its
 * default, a local name given it, a member of it, either branch, a member or an element of an
 * object or an array written there) to the formal, and from the formal to the argument at its
 * place, past a spread the code shows. Of an object or an array written there, a query that reads
 * no key further is of that fresh object itself, which holds no argument — but where the query
 * reads its elements or awaits it. A function the instance keeps — a closure a field holds, a
 * method or a getter of its class, or of the `new.target` it is given — answers what its answer
 * holds, read past itself as a call's is; what it answers of `this` is what the instance keeps at
 * the keys read off it, a query of its own. Where the arguments cannot be read, where a base is no
 * class the code shows, where the constructor may keep what it is handed by a form the reader does
 * not follow — a closure among them — or where a function the instance keeps reads `this` by a
 * form not followed (`instance-this-reads.ts`), or one whose `this` may be another object's, every
 * argument is kept, whole.
 */

/** An argument a field keeps, at the keys read off it before the query's own past `consumed`. */
export interface KeptActual {
  readonly value: Expression;
  /** The keys read off the argument before the query's rest: none past one the code computes. */
  readonly keys: Keys;
  /** How many of the query's keys the field and the selection consumed. */
  readonly consumed: number;
  /** Whether the argument is kept whole, as the reader could not follow it: any member of it. */
  readonly whole?: true;
}

/** The arguments a call hands a constructor, and the frame of the code they are written in. */
interface Frame {
  readonly ctor: ConstructorLike | undefined;
  readonly call: Construction['call'] | CallExpression;
  readonly args: readonly Expression[];
  /** The list a native construction is handed, where the code does not show its elements. */
  readonly unread?: Expression;
  readonly outer: Frame | undefined;
  /** The local names and formals followed in this frame, by the place and the keys read off them. */
  readonly seen: Set<string>;
  /** The local names and formals the reader is within, whose values it follows now. */
  readonly within: Set<Node>;
}

/** The instance a walk reads, as a `this` read in a function it keeps is: queried by a walk of its own. */
interface Self {
  readonly declared: Constructible;
  readonly construction: Construction;
  /** The queries of the instance being walked now, one within another: `[path, deep]`. */
  readonly asking: Set<string>;
  /** What each query walked found: a cycle or a bound cut short takes every argument instead. */
  readonly answers: Map<string, readonly KeptActual[]>;
}

/**
 * What `this` is in the code a walk reads: in a field's own code, any field (`field`); in a function
 * the instance keeps, the instance (`instance`); in one whose `this` may be another object's, an
 * object the reader does not follow (`unknown`).
 */
type Receiver = 'field' | 'instance' | 'unknown';

/** A query of an instance, and what it found. */
interface Walk {
  readonly query: readonly string[];
  /** Whether what the query ends at is read past itself: its elements, or its fulfillment. */
  readonly deep: boolean;
  readonly found: KeptActual[];
  /** The classes the walk is within, base by base. */
  readonly entered: Set<Constructible>;
  readonly whole: Set<Frame['call']>;
  readonly self: Self;
  readonly receiver: Receiver;
}

/** How a function's answer is read: of a query of its own, its keys consumed after `offset` of the walk's. */
interface Answering {
  readonly query: readonly string[];
  readonly deep: boolean;
  readonly offset: number;
  readonly receiver: Receiver;
}

/** A function an instance keeps of its class, or of an object a field holds: a method, a getter. */
type Member = MethodDeclaration | GetAccessorDeclaration;

/**
 * How many keys a selection reads off a name, and how many queries of the instance stand one within
 * another, before every argument is taken for kept instead.
 */
const BOUND = { keys: 16, depth: 8 } as const;

/** The operators whose value is either operand: `&&`, `||`, `??`, and their assignments. */
const EITHER: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandEqualsToken,
  SyntaxKind.AmpersandAmpersandToken,
  SyntaxKind.BarBarEqualsToken,
  SyntaxKind.BarBarToken,
  SyntaxKind.QuestionQuestionEqualsToken,
  SyntaxKind.QuestionQuestionToken,
]);

/**
 * A frame of the arguments `call` hands, written in the code of `outer`'s constructor; its own
 * constructor is the one a class it constructs runs (`instanceArguments`).
 */
function frameOf(
  call: Frame['call'],
  args: readonly Expression[],
  outer: Frame | undefined,
): Frame {
  return { ctor: undefined, call, args, outer, seen: new Set(), within: new Set() };
}

/** `value` past its parentheses, casts and `!`. */
function stripped(value: Expression): Expression {
  let node = unwrapped(value);
  while (isTypeAssertion(node)) node = unwrapped(node.expression);
  return node;
}

/** An argument whose selected member is unread. */
function wholeActual(actual: Expression, consumed: number): KeptActual {
  const value = isSpreadElement(actual) ? actual.expression : actual;
  return { value, keys: [], consumed, whole: true };
}

/** Every argument of `frame` kept whole, and of each frame its arguments are written in. */
function handedWhole(frame: Frame, walk: Walk): void {
  if (walk.whole.has(frame.call)) return;
  walk.whole.add(frame.call);
  const given = frame.unread === undefined ? frame.args : [...frame.args, frame.unread];
  for (const each of given) walk.found.push(wholeActual(each, walk.query.length));
  if (frame.outer !== undefined) handedWhole(frame.outer, walk);
}

/** The argument at `at` of what it is: kept, and, written in a constructor's code, followed there. */
function handOn(actual: Expression, at: At, frame: Frame, walk: Walk): void {
  walk.found.push({ value: actual, keys: at.keys, consumed: at.consumed });
  if (frame.outer !== undefined) project(actual, at, frame.outer, walk);
}

/** The argument at `place`, past the spreads the code shows; every one where it cannot tell. */
function argumentAt(place: number, at: At, frame: Frame, walk: Walk): void {
  const prefix = framedArgumentPrefix(frame.call, frame.args, place + 1);
  if (frame.unread !== undefined || prefix.unknown || (prefix.alternatives?.length ?? 0) > 0) {
    handedWhole(frame, walk);
    return;
  }
  const actual = prefix.values[place];
  if (actual !== undefined) handOn(actual, at, frame, walk);
}

/** Every argument from `place` on, past the spreads the code shows; every one where it cannot tell. */
function argumentsAfter(place: number, at: At, frame: Frame, walk: Walk): void {
  const prefix = framedArgumentPrefix(frame.call, frame.args, Infinity);
  if (frame.unread !== undefined || prefix.unknown || (prefix.alternatives?.length ?? 0) > 0) {
    handedWhole(frame, walk);
    return;
  }
  for (const actual of prefix.values.slice(place)) handOn(actual, at, frame, walk);
}

/**
 * The arguments from `place` on, as a rest formal or `arguments` holds them: the one at the index
 * read, or any at a key the code computes. The array the call makes is fresh, and a named member of
 * it — its length, a method — holds no argument.
 */
function argumentsFrom(place: number, at: At, frame: Frame, walk: Walk): void {
  const next = nextKey(at, walk.query);
  if (next === undefined) {
    if (walk.deep) argumentsAfter(place, at, frame, walk);
    return;
  }
  if (next.key === undefined) {
    argumentsAfter(place, pastKey(at), frame, walk);
    return;
  }
  const offset = placeOf(next.key);
  if (offset !== undefined) argumentAt(place + offset, pastKey(at), frame, walk);
}

/** The argument a call hands the formal `declaration`, at the selection of it. */
function formalArgument(
  declaration: ParameterDeclaration,
  selected: At,
  frame: Frame,
  walk: Walk,
): void {
  const formals = (frame.ctor?.parameters ?? []).filter(
    (each) => !isIdentifier(each.name) || each.name.text !== 'this',
  );
  const place = formals.indexOf(declaration);
  if (place === -1) return;
  if (declaration.dotDotDotToken === undefined) argumentAt(place, selected, frame, walk);
  else argumentsFrom(place, selected, frame, walk);
}

/**
 * What the formal or the local name `declaration` binds `read.name` of is given, at the selection:
 * the argument at the formal's place, its default, a local name's initializer — past the pattern —
 * each default along the pattern, and what the code gives the name after.
 */
function givenArguments(
  declaration: ParameterDeclaration | VariableDeclaration,
  read: { readonly name: Identifier; readonly at: At },
  frame: Frame,
  walk: Walk,
): void {
  const { name, at } = read;
  const { steps, defaults } = patternSteps(declaration.name, name.text);
  const selected = throughPattern(steps, at, walk);
  if (selected !== undefined && isParameterDeclaration(declaration))
    formalArgument(declaration, selected, frame, walk);
  if (selected !== undefined && declaration.initializer !== undefined)
    project(declaration.initializer, selected, frame, walk);
  for (const { value, below } of defaults) {
    const given = throughPattern(steps.slice(0, below), at, walk);
    if (given !== undefined) project(value, given, frame, walk);
  }
  const bound = bindingIdentifiers(declaration.name).find((each) => each.text === name.text);
  for (const given of assignedTo(declaration, bound))
    project(given.value, { keys: [...given.keys, ...at.keys], consumed: at.consumed }, frame, walk);
}

/** What the read `name` is of what the frame's call hands its constructor. */
function readArguments(name: Identifier, at: At, frame: Frame, walk: Walk): void {
  if (frame.ctor === undefined) return;
  const read = formalRead(name, frame.ctor);
  if (read === undefined) return;
  if (read.kind === 'arguments') {
    argumentsFrom(0, at, frame, walk);
    return;
  }
  const { declaration } = read;
  // A name a value of it is given again, `cur = cur.next`, would select one key more each lap:
  // what it holds may be any argument, as may what a selection past the bound reads.
  if (frame.within.has(declaration) || at.keys.length > BOUND.keys) {
    handedWhole(frame, walk);
    return;
  }
  const { query, deep, receiver } = walk;
  const asked = `${String(declaration.pos)}:${name.text}:${JSON.stringify([at, query, deep, receiver])}`;
  if (frame.seen.has(asked)) return;
  frame.seen.add(asked);
  frame.within.add(declaration);
  try {
    givenArguments(declaration, { name, at }, frame, walk);
  } finally {
    frame.within.delete(declaration);
  }
}

/**
 * What a member of an object written in the code holds at `key`: a spread's or a prototype's value
 * holds the key itself (`copied`), any it does not shadow; a member of the key's name, or of one the
 * code computes, is the key. None of a method or an accessor, or of another name.
 */
function memberValue(
  member: ObjectLiteralElementLike,
  key: string | undefined,
): { readonly value: Expression; readonly copied: boolean } | undefined {
  if (isSpreadAssignment(member)) return { value: member.expression, copied: true };
  const prototype: boolean = isPrototypeEntry(member);
  if (prototype && isPropertyAssignment(member)) return { value: member.initializer, copied: true };
  if (!isPropertyAssignment(member) && !isShorthandPropertyAssignment(member)) return undefined;
  const named = memberName(member.name);
  if (named !== undefined && key !== undefined && named !== key) return undefined;
  if (isPropertyAssignment(member)) return { value: member.initializer, copied: false };
  return isIdentifier(member.name) ? { value: member.name, copied: false } : undefined;
}

/** The members of an object written in the code that the selection may read. */
function literalArguments(
  literal: ObjectLiteralExpression,
  at: At,
  frame: Frame,
  walk: Walk,
): void {
  const next = nextKey(at, walk.query);
  if (next === undefined && !walk.deep) return;
  const past = next === undefined ? at : pastKey(at);
  for (const member of literal.properties) {
    // A method or a getter of the object reads the object as its `this`, not the instance.
    if (isMember(member)) {
      if (mayName(member, next?.key)) answered(member, deepAnswer(walk, 'unknown'), frame, walk);
      continue;
    }
    const held = memberValue(member, next?.key);
    if (held !== undefined) project(held.value, held.copied ? at : past, frame, walk);
  }
}

/** Whether `node` is a method or a getter with a body: a function an object keeps. */
function isMember(node: Node): node is Member {
  return (isMethodDeclaration(node) || isGetAccessorDeclaration(node)) && node.body !== undefined;
}

/** Whether a member may be the one `key` names: of its name, or of one the code computes. */
function mayName(member: Member, key: string | undefined): boolean {
  const name = memberName(member.name);
  return name === undefined || key === undefined || name === key;
}

/** A function's answer, read past itself, as a call's is: any member of it. */
function deepAnswer(walk: Walk, receiver: Receiver): Answering {
  return { query: [], deep: true, offset: walk.query.length, receiver };
}

/**
 * What `fn`, a function the instance keeps, answers of the arguments, read as `answering` reads it:
 * every argument where it reads `this` by a form not followed (`looseThis`).
 */
function answered(fn: Node, answering: Answering, frame: Frame, walk: Walk): void {
  if (looseThis(fn)) {
    handedWhole(frame, walk);
    return;
  }
  const { query, deep, offset, receiver } = answering;
  const inner: Walk = { ...walk, query, deep, receiver, found: [], whole: new Set() };
  for (const answer of answersOf(fn)) project(answer, { keys: [], consumed: 0 }, frame, inner);
  for (const each of inner.found) walk.found.push({ ...each, consumed: offset + each.consumed });
}

/**
 * What `this`, read at the selection in a function the instance keeps, holds of the arguments: what
 * the instance keeps at the keys read off it, a query of its own — of the keys before one the code
 * computes, read past itself. Every argument where `this` may be another object, past the bounds,
 * or where the query is asked again within itself.
 */
function thisArguments(at: At, frame: Frame, walk: Walk): void {
  const keys: Keys = [...at.keys, ...walk.query.slice(at.consumed)];
  const path = knownKeys(keys);
  const deep = walk.deep || path.length < keys.length;
  const found =
    walk.receiver === 'instance' && path.length <= BOUND.keys
      ? instanceQuery(walk.self, path, deep)
      : undefined;
  if (found === undefined) {
    handedWhole(frame, walk);
    return;
  }
  const read = at.keys;
  for (const each of found) {
    if (each.whole === true) walk.found.push({ ...each, consumed: walk.query.length });
    else if (each.consumed <= read.length)
      walk.found.push({
        value: each.value,
        keys: [...each.keys, ...read.slice(each.consumed)],
        consumed: at.consumed,
      });
    else walk.found.push({ ...each, consumed: at.consumed + each.consumed - read.length });
  }
}

/** The elements of an array written in the code that the selection may read. */
function arrayArguments(array: ArrayLiteralExpression, at: At, frame: Frame, walk: Walk): void {
  const next = nextKey(at, walk.query);
  if (next === undefined && !walk.deep) return;
  const key = next?.key;
  const place = key === undefined ? undefined : placeOf(key);
  // A named member of an array — its length, a method — holds none of its elements.
  if (place === undefined && key !== undefined) return;
  const past = next === undefined ? at : pastKey(at);
  let spread = false;
  for (const [index, element] of array.elements.entries()) {
    if (isSpreadElement(element)) {
      spread = true;
      project(
        element.expression,
        { keys: [undefined, ...past.keys], consumed: past.consumed },
        frame,
        walk,
      );
    } else if (
      !isOmittedExpression(element) &&
      (place === undefined || spread || place === index)
    ) {
      project(element, past, frame, walk);
    }
  }
}

/** The values `node` may be as it stands: either branch, either operand, an assignment's value. */
function branchesOf(node: Expression): readonly Expression[] {
  if (isConditionalExpression(node)) return [node.whenTrue, node.whenFalse];
  if (!isBinaryExpression(node)) return [];
  const kind = node.operatorToken.kind;
  if (kind === SyntaxKind.CommaToken || kind === SyntaxKind.EqualsToken) return [node.right];
  return EITHER.has(kind) ? [node.left, node.right] : [];
}

/** What `value`, written in the frame's constructor, keeps of its arguments at the selection. */
function project(value: Expression, at: At, frame: Frame, walk: Walk): void {
  const node = stripped(value);
  if (isIdentifier(node)) {
    readArguments(node, at, frame, walk);
  } else if (isPropertyAccessExpression(node) || isElementAccessExpression(node)) {
    const keys = [frameMemberName(node), ...at.keys];
    project(node.expression, { keys, consumed: at.consumed }, frame, walk);
  } else if (node.kind === SyntaxKind.ThisKeyword || node.kind === SyntaxKind.SuperKeyword) {
    // Of a field's own code, what another field holds: any argument, as the reader does not follow
    // one field into another; of a function the instance keeps, what the instance keeps there.
    if (walk.receiver === 'field') handedWhole(frame, walk);
    else thisArguments(at, frame, walk);
  } else if (isArrowFunction(node) || isFunctionExpression(node)) {
    // An arrow reads the `this` of the code around it; a function, its caller's.
    const instance = isArrowFunction(node) && walk.receiver !== 'unknown';
    answered(node, deepAnswer(walk, instance ? 'instance' : 'unknown'), frame, walk);
  } else if (isObjectLiteralExpression(node)) {
    literalArguments(node, at, frame, walk);
  } else if (isArrayLiteralExpression(node)) {
    arrayArguments(node, at, frame, walk);
  } else {
    for (const each of branchesOf(node)) project(each, at, frame, walk);
  }
}

/** How a method or a getter the instance inherits is read: a getter's answer at the query's rest. */
function memberAnswering(member: Member, walk: Walk): Answering {
  return walk.query.length > 0 && isGetAccessorDeclaration(member)
    ? { query: walk.query.slice(1), deep: walk.deep, offset: 1, receiver: 'instance' }
    : deepAnswer(walk, 'instance');
}

/**
 * What a member the module gives the prototype answers, called on the instance: a function's —
 * an arrow's of a `this` not the instance's — and every argument where what it is given may be a
 * function the code does not show.
 */
function patchArguments(patch: PrototypePatch, frame: Frame, walk: Walk): void {
  const { value } = patch;
  if (isMember(value)) {
    answered(value, memberAnswering(value, walk), frame, walk);
    return;
  }
  const node = stripped(value);
  const { functions, opaque } = functionSources(node);
  for (const fn of functions) {
    if (isArrowFunction(fn)) answered(fn, deepAnswer(walk, 'unknown'), frame, walk);
    else if (isFunctionDeclaration(fn) || isFunctionExpression(fn) || isMember(fn))
      answered(fn, deepAnswer(walk, 'instance'), frame, walk);
    else handedWhole(frame, walk);
  }
  if (opaque || (functions.length === 0 && !inert(node))) handedWhole(frame, walk);
}

/** Whether `node` is a value that holds no function: a literal, an object or an array of data. */
function inert(node: Expression): boolean {
  return (
    isLiteralExpression(node) ||
    isObjectLiteralExpression(node) ||
    isArrayLiteralExpression(node) ||
    node.kind === SyntaxKind.NullKeyword ||
    node.kind === SyntaxKind.TrueKeyword ||
    node.kind === SyntaxKind.FalseKeyword
  );
}

/**
 * What the methods and getters of `declared` answer that the query may call or read: those its
 * first key may name — read past themselves, but a getter's answer at the query's rest — and of a
 * query of the instance whole, every one; and those its module gives its prototype
 * (`prototype-patches.ts`), where it may give it anything, every argument. None of a static member,
 * nor of a setter.
 */
function memberArguments(declared: Constructible, frame: Frame, walk: Walk): void {
  const [key] = walk.query;
  const { patches, opaque } = prototypePatches(declared);
  if (opaque) handedWhole(frame, walk);
  for (const patch of patches)
    if (key === undefined || patch.key === undefined || patch.key === key)
      patchArguments(patch, frame, walk);
  if (!isClassDeclaration(declared) && !isClassExpression(declared)) return;
  for (const member of declared.members) {
    if (
      !isMember(member) ||
      member.modifiers?.some((modifier) => modifier.kind === SyntaxKind.StaticKeyword) === true ||
      !mayName(member, key)
    )
      continue;
    answered(member, memberAnswering(member, walk), frame, walk);
  }
}

/** What a field the query selects keeps of the arguments of the frame. */
function fieldArguments(field: InstanceField, frame: Frame, walk: Walk): void {
  const { query } = walk;
  const count = Math.min(query.length, field.keys.length);
  if (field.keys.slice(0, count).some((key, index) => key !== undefined && key !== query[index]))
    return;
  project(field.value, { keys: [], consumed: count }, frame, walk);
}

/** What the bases of `declared` keep of what its constructor hands them, or the frame's, implicitly. */
function baseArguments(declared: Constructible, own: Frame, walk: Walk): void {
  const bases = basesOf(declared);
  if (bases === undefined) return;
  const frames =
    own.ctor === undefined
      ? [own]
      : superCalls(own.ctor).map((call) => frameOf(call, call.arguments, own));
  for (const frame of frames) {
    for (const base of bases.classes) instanceArguments(base, frame, walk);
    if (bases.other) handedWhole(frame, walk);
  }
}

/** What an instance of `declared` keeps of what `frame`'s call hands its constructor. */
function instanceArguments(declared: Constructible, frame: Frame, walk: Walk): void {
  const fields = instanceFields(declared);
  if (fields === undefined || walk.entered.has(declared)) return;
  walk.entered.add(declared);
  try {
    const ctor = constructorOf(declared);
    const own: Frame = { ...frame, ctor, seen: new Set(), within: new Set() };
    if (ctor !== undefined && unfollowedReads(ctor)) handedWhole(own, walk);
    // An initializer reads no formal, but may read `this`: another field.
    for (const field of fields) fieldArguments(field, own, walk);
    memberArguments(declared, own, walk);
    baseArguments(declared, own, walk);
  } finally {
    walk.entered.delete(declared);
  }
}

/**
 * What the instance keeps of its arguments at `path` — `deep` where what the path ends at is read
 * past itself — a walk of its own from its construction: its fields, its classes' methods and
 * getters, and those of the `new.target` a native construction is handed, whose prototype it takes.
 * None where the query is asked again within itself, or past the bound of queries within queries.
 */
function instanceQuery(
  self: Self,
  path: readonly string[],
  deep: boolean,
): readonly KeptActual[] | undefined {
  const asked = JSON.stringify([path, deep]);
  const known = self.answers.get(asked);
  if (known !== undefined) return known;
  if (self.asking.has(asked) || self.asking.size >= BOUND.depth) return undefined;
  self.asking.add(asked);
  try {
    const walk: Walk = {
      query: path,
      deep,
      found: [],
      entered: new Set(),
      whole: new Set(),
      self,
      receiver: 'field',
    };
    const { call, args, list, prototypeOwner, bound } = self.construction;
    const root: Frame = {
      ...frameOf(call, args ?? bound ?? [], undefined),
      ...(args === undefined && list !== undefined && { unread: list }),
    };
    instanceArguments(self.declared, root, walk);
    const { owners, opaque } = alternatePrototypeOwners(prototypeOwner);
    if (opaque) handedWhole(root, walk);
    for (const owner of owners) memberArguments(owner, root, walk);
    self.answers.set(asked, walk.found);
    return walk.found;
  } finally {
    self.asking.delete(asked);
  }
}

/**
 * The arguments `construction` hands a constructor of `declared` that the instance keeps, of the
 * keys `query.path` reads off the instance; `query.deep` where what the path ends at is read past
 * itself.
 */
export function keptActuals(
  declared: Constructible,
  construction: Construction,
  query: { readonly path: readonly string[]; readonly deep: boolean },
): readonly KeptActual[] {
  if (construction.rebound !== undefined)
    return handedArguments(construction).map((value) => wholeActual(value, query.path.length));
  const self: Self = { declared, construction, asking: new Set(), answers: new Map() };
  return instanceQuery(self, query.path, query.deep) ?? [];
}
