import {
  type ArrayLiteralExpression,
  type ArrowFunction,
  type BinaryExpression,
  type BindingElement,
  type CallExpression,
  type ElementAccessExpression,
  type Expression,
  type NewExpression,
  type FunctionExpression,
  type Identifier,
  isArrayLiteralExpression,
  isArrowFunction,
  isAwaitExpression,
  isBinaryExpression,
  isBindingElement,
  isCallExpression,
  isConditionalExpression,
  isElementAccessExpression,
  isExpression,
  isForInStatement,
  isForOfStatement,
  isFunctionExpression,
  isIdentifier,
  isNewExpression,
  isObjectBindingPattern,
  isObjectLiteralExpression,
  isParameterDeclaration,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isSpreadElement,
  isStringLiteral,
  isVariableDeclaration,
  isVariableDeclarationList,
  type Node,
  type ObjectLiteralElementLike,
  type ObjectLiteralExpression,
  type ParameterDeclaration,
  type PropertyAccessExpression,
  SyntaxKind,
} from 'typescript/ast';

import { globalOf, literalName } from './bounded.ts';
import {
  ANSWERING_OPERAND,
  ANSWERS,
  BATCHING,
  COLLECTING,
  COPYING_FUNCTIONS,
  flatLevels,
  ITERATING,
  RESOLVING,
  SETTLING,
  THIS_TAKING,
  TIMER_HANDS,
} from './closed-kept-lists.ts';
import { type HeldName, namedBy, topDeclarationOf } from './closed-kept-names.ts';
import { answersOf } from './kept-code.ts';
import { insideOf, useOf } from './uses.ts';

/**
 * What value a module holds once an expression of a function answers, or holds in what it answers
 * (`carriedBy`), as the closed rule of what a module keeps between calls reads it (`closed-kept.ts`):
 * a name the module holds (`closed-kept-names.ts`), a member of one, and a name a function declares
 * that stands for one — an alias — followed within the code alone, through no call: a local
 * initialized of it, `const cfg = CONFIG`, a pattern's names of it, `const { nested } = CONFIG`, a
 * loop's variable over it, the parameters a list's method hands a function written in place of its
 * elements, `ITEMS.map((item) => …)`, a default, what an assignment gives it, and what a list's
 * method answers of it — an element, `ITEMS.find(…)`, the list, or a list of its elements,
 * `[...ITEMS]`, `ITEMS.filter(…)`. A list or an object written of it holds it a level down, which a
 * write into the copy changes nothing of: `copy.push(…)` of `const copy = [...ITEMS]` writes the
 * copy alone, `copy[0].done = true` an element of `ITEMS`. Each value an expression may carry is
 * read — of each branch of a choice, each member of an object written, each source of an alias — and
 * a use takes the first that keeps by it (`carriedBy`'s `takes`): a write, one of no depth, though
 * one an earlier member holds deeper comes first. What a name of the module's top level is given is
 * followed for the rule of one module's writes of another's alone (`originsOf`).
 */

/** A value a module holds that an expression answers, or holds in what it answers. */
export interface Carried {
  /** The name the module holds it by, as the code reads it. */
  readonly name: Identifier;
  /** What its declaration shows of it. */
  readonly held: HeldName;
  /** How far down what the expression answers it is: 0 of it or a part of it, 1 of a list of such. */
  readonly depth: number;
  /** Whether the expression answers it itself, no part of it. */
  readonly whole: boolean;
  /**
   * Of a member read off it itself — `KEY` of `globalThis.KEY`, `box` of `ns.box.n` — its name, or
   * `null` of a key the code does not write; none where no member of it itself is read.
   */
  readonly key?: string | null | undefined;
  /**
   * Of a member read off that member in turn, its name, or `null` of a key the code does not write:
   * `env` of `globalThis.process.env`, where `key` is `process`.
   */
  readonly nextKey?: string | null | undefined;
  /**
   * Whether a write gives the name itself another value, `current = next`, `count++`, which writes
   * nothing into the value it held.
   */
  readonly given?: true;
}

/** A member read: by a name written, `items.sort`, or by a key, `items['sort']`. */
export type Member = ElementAccessExpression | PropertyAccessExpression;

/** The member a pattern takes of a value, by the key it writes: `null` of one it does not write. */
interface Taken {
  readonly taken: string | null;
}

/**
 * How what a value holds is reached from it: an element, a member (`element`), one a pattern takes
 * by its key (`Taken`); itself (`same`); a list or an object of its elements or members,
 * `[...value]` (`copy`); a list or an object it is written in, `[value]` (`into`).
 */
type Step = Taken | 'copy' | 'element' | 'into' | 'same';

/** An expression a name a function declares may stand for, with the steps from it to the name. */
interface Source {
  readonly value: Expression;
  readonly steps: readonly Step[];
}

/** A name an assignment gives a value, with what it may stand for of it. */
interface Assigned {
  readonly target: Identifier;
  readonly source: Source;
}

/**
 * What a reading of what an expression carries has read of each name a function declares: what the
 * name carries, none while its sources are being read.
 */
type Walk = Map<Identifier, readonly Carried[]>;

/** The operators of an assignment that gives a place what stands on their right. */
export const GIVING: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandEqualsToken,
  SyntaxKind.BarBarEqualsToken,
  SyntaxKind.EqualsToken,
  SyntaxKind.QuestionQuestionEqualsToken,
]);

/** The language's function that makes a list of one, and of what a function it is handed answers. */
export const LIST_FROM = 'Array.from';

/** What each name a function declares may stand for, read once. */
const SOURCES = new WeakMap<Identifier, readonly Source[]>();

/** What each name of a module's top level is given of what the module holds, read once. */
const GIVEN = new WeakMap<Identifier, readonly Carried[]>();

/** What each scope assigns of each name, by its text, read once. */
const ASSIGNED = new WeakMap<Node, ReadonlyMap<string, readonly Assigned[]>>();

/** `depth` past `step`. */
function stepped(depth: number, step: Exclude<Step, Taken>): number {
  if (step === 'element') {
    return Math.max(depth - 1, 0);
  }
  if (step === 'copy') {
    return Math.max(depth, 1);
  }
  return step === 'into' ? depth + 1 : depth;
}

/** `carried` past `step`: of a member a pattern takes, of its key (`readOff`). */
function pastOne(carried: Carried, step: Step): Carried {
  if (step === 'same') {
    return carried;
  }
  const from = typeof step === 'string' ? carried : readOff(carried, step.taken);
  const depth = stepped(from.depth, typeof step === 'string' ? step : 'element');
  return { ...from, depth, whole: false };
}

/** Each of `carried`, past `steps`, in their order. */
function past(carried: readonly Carried[], ...steps: readonly Step[]): readonly Carried[] {
  return carried.map((each) => {
    let at = each;
    for (const step of steps) {
      at = pastOne(at, step);
    }
    return at;
  });
}

/**
 * Each value `lists` carry, in their order, but one of the name, the depth, the wholeness and the
 * key of an earlier one: a value carried twice alike is read once, and each member of it read
 * (`ns.a` and `ns.b` of `flag ? ns.a : ns.b`) by itself.
 */
function joined(...lists: readonly (readonly Carried[])[]): readonly Carried[] {
  const found: Carried[] = [];
  const keys = new Set<string>();
  for (const list of lists) {
    for (const each of list) {
      const key = [each.name.text, each.depth, each.whole, each.key, each.nextKey]
        .map(String)
        .join(' ');
      if (!keys.has(key)) {
        keys.add(key);
        found.push(each);
      }
    }
  }
  return found;
}

/**
 * `carried`, of the member `name` read off it: of the value itself, its key (`Carried.key`); of a
 * member read off the value itself, the member read off that in turn (`Carried.nextKey`).
 */
export function readOff(carried: Carried, name: string | null): Carried {
  if (carried.whole) {
    return { ...carried, key: name };
  }
  return carried.key !== undefined && carried.nextKey === undefined
    ? { ...carried, nextKey: name }
    : carried;
}

/** Each of `carried`, the values `member` is read off, of the member read (`readOff`), a level down. */
function keyed(carried: readonly Carried[], member: Member): readonly Carried[] {
  const name = memberName(member) ?? null;
  return past(
    carried.map((each) => readOff(each, name)),
    'element',
  );
}

/** Whether `node` reads a member: `items.sort`, `items['sort']`. */
export function isMember(node: Node): node is Member {
  return isPropertyAccessExpression(node) || isElementAccessExpression(node);
}

/** The name of the member `node` reads, where the code writes it: `sort` of `items['sort']`. */
export function memberName(node: Node): string | undefined {
  if (isPropertyAccessExpression(node)) {
    return node.name.text;
  }
  return isElementAccessExpression(node) ? literalName(node) : undefined;
}

/**
 * The language's or the platform's function `callee` names, by a global's name — `String` — or a
 * member of one, `JSON.stringify`; none of a name the file declares.
 */
export function globalCallee(callee: Expression): string | undefined {
  const value = insideOf(callee);
  if (isIdentifier(value)) {
    return globalOf(value);
  }
  const name = memberName(value);
  if (name === undefined || !isMember(value)) {
    return undefined;
  }
  const space = globalOf(insideOf(value.expression));
  return space === undefined ? undefined : `${space}.${name}`;
}

/**
 * What a call of `callee` hands the function it is handed first beside what it is called of: what a
 * timer is handed after its delay (`TIMER_HANDS`), `setTimeout(fn, 0, viewerName)`, and the `this` a
 * list's method is handed after it (`THIS_TAKING`), `[1].forEach(reset, viewerName)`.
 */
export function handedBeside(
  callee: Expression,
  handed: readonly Expression[],
): readonly Expression[] {
  const from = TIMER_HANDS.get(globalCallee(callee) ?? '');
  if (from !== undefined) {
    return handed.slice(from);
  }
  const takesThis = isMember(callee) && THIS_TAKING.has(memberName(callee) ?? '');
  return takesThis ? handed.slice(1) : [];
}

/** What the function `handed` written in place answers, where it is one: its arrow's body, its `return`s. */
function inPlaceAnswers(handed: Expression | undefined): readonly Expression[] {
  const fn = handed === undefined ? undefined : insideOf(handed);
  return fn !== undefined && isWrittenFunction(fn) ? answersOf(fn) : [];
}

/** The values a module holds that each of `values` answers or holds, past `step`. */
function eachOf(values: readonly Expression[], step: Step, walk: Walk): readonly Carried[] {
  return joined(...values.map((value) => past(carriedIn(value, walk), step)));
}

/** What a list written holds a level down: its elements', its spreads' elements. */
function elementsCarried(list: ArrayLiteralExpression, walk: Walk): readonly Carried[] {
  return joined(
    ...list.elements.map((element) => {
      return isSpreadElement(element)
        ? past(carriedIn(element.expression, walk), 'copy')
        : past(carriedIn(element, walk), 'into');
    }),
  );
}

/** What a member of an object written holds a level down: its value's, a spread's members. */
function memberCarried(member: ObjectLiteralElementLike, walk: Walk): readonly Carried[] {
  if (isPropertyAssignment(member)) {
    return past(carriedIn(member.initializer, walk), 'into');
  }
  if (isShorthandPropertyAssignment(member) && isIdentifier(member.name)) {
    return past(carriedIn(member.name, walk), 'into');
  }
  return isSpreadAssignment(member) ? past(carriedIn(member.expression, walk), 'copy') : [];
}

/** What an object written holds a level down: each member's. */
function membersCarried(object: ObjectLiteralExpression, walk: Walk): readonly Carried[] {
  return joined(...object.properties.map((member) => memberCarried(member, walk)));
}

/**
 * What `receiver.flat(…)` answers of what `receiver` holds: a list of its elements, a level up for
 * each level it takes them of (`flatLevels`) — `box` a level down of `[[box]].flat()`.
 */
function unnestedCarried(
  call: CallExpression,
  receiver: Expression,
  walk: Walk,
): readonly Carried[] {
  const levels = flatLevels(call);
  return carriedIn(receiver, walk).map((each) => {
    const depth = Math.max(each.depth - levels, 1);
    return { ...each, depth, whole: false };
  });
}

/**
 * What a call of a list's method answers of what it is called on, or of the function it is handed;
 * of a promise's `then`, `catch` and `finally`, what it is called of and what a function written in
 * place it is handed answers (`SETTLING`).
 */
function methodAnswer(call: CallExpression, method: Member, walk: Walk): readonly Carried[] {
  const name = memberName(method) ?? '';
  if (SETTLING.has(name)) {
    const answers = call.arguments.flatMap((each) => inPlaceAnswers(each));
    return joined(carriedIn(method.expression, walk), eachOf(answers, 'same', walk));
  }
  const answer = ANSWERS.get(name);
  const receiver = method.expression;
  const [first, second] = call.arguments;
  if (answer === 'mapped' || answer === 'flattened') {
    return eachOf(inPlaceAnswers(first), answer === 'mapped' ? 'into' : 'copy', walk);
  }
  if (answer === 'reduced') {
    return joined(
      eachOf(second === undefined ? [] : [second], 'same', walk),
      eachOf(inPlaceAnswers(first), 'same', walk),
      past(carriedIn(receiver, walk), 'element'),
    );
  }
  if (answer === 'unnested') {
    return unnestedCarried(call, receiver, walk);
  }
  if (answer === 'copy' && name === 'concat') {
    return joined(past(carriedIn(receiver, walk), 'copy'), eachOf(call.arguments, 'into', walk));
  }
  return answer === undefined || answer === 'none' ? [] : past(carriedIn(receiver, walk), answer);
}

/**
 * What a call answers of a value a module holds: of a list's method, of the language's copies, of
 * `Array.from(list, fn)` what the function answers, of `Promise.resolve` what it is handed, and of
 * `Promise.all`, `allSettled`, `race` and `any` what the list they are handed holds, the list and
 * each of it, which `await` answers (`RESOLVING`, `BATCHING`); of a promise's `then`, `catch` and
 * `finally`, what it is called of and what a function written in place it is handed answers
 * (`methodAnswer`), `await Promise.resolve().then(() => viewerName)`.
 */
function callCarried(call: CallExpression, walk: Walk): readonly Carried[] {
  const callee = insideOf(call.expression);
  const global = globalCallee(callee);
  if (global !== undefined) {
    const [first, second] = call.arguments;
    if (first !== undefined && RESOLVING.has(global)) {
      // Of a list handed, what it holds: the list, and each of it, fail closed (`BATCHING`).
      const carried = carriedIn(first, walk);
      return BATCHING.has(global) ? joined(carried, past(carried, 'element')) : carried;
    }
    if (global === LIST_FROM && second !== undefined) {
      return eachOf(inPlaceAnswers(second), 'into', walk);
    }
    return first !== undefined && COPYING_FUNCTIONS.has(global)
      ? past(carriedIn(first, walk), 'copy')
      : [];
  }
  return isMember(callee) ? methodAnswer(call, callee, walk) : [];
}

/** What an operator answers of a value a module holds: either operand of `||`, the right of `,`. */
function operandCarried(node: BinaryExpression, walk: Walk): readonly Carried[] {
  const operator = node.operatorToken.kind;
  if (!ANSWERING_OPERAND.has(operator)) {
    return [];
  }
  const either = operator !== SyntaxKind.CommaToken && operator !== SyntaxKind.EqualsToken;
  return joined(either ? carriedIn(node.left, walk) : [], carriedIn(node.right, walk));
}

/**
 * The member `element`, of a pattern of an object, takes, by its key: none of the rest the pattern
 * takes, nor of a pattern of a list.
 */
function takenBy(element: BindingElement): Taken | undefined {
  if (element.dotDotDotToken !== undefined || !isObjectBindingPattern(element.parent)) {
    return undefined;
  }
  const key = element.propertyName ?? element.name;
  const written = key !== undefined && (isIdentifier(key) || isStringLiteral(key));
  return { taken: written ? key.text : null };
}

/**
 * The steps from a declaration's whole value to `name`, a name its pattern takes, outermost first,
 * with the declaration — a variable's or a parameter's — and the default the name is given, if any.
 */
function patternOf(name: Identifier): {
  readonly root: Node;
  readonly steps: readonly Step[];
  readonly given: Expression | undefined;
} {
  const steps: Step[] = [];
  let at: Node = name.parent;
  const given = isBindingElement(at) ? at.initializer : undefined;
  while (isBindingElement(at)) {
    steps.unshift(takenBy(at) ?? (at.dotDotDotToken === undefined ? 'element' : 'copy'));
    at = at.parent.parent;
  }
  return { given, root: at, steps };
}

/** Whether `node` is a function written in place. */
export function isWrittenFunction(node: Node): node is ArrowFunction | FunctionExpression {
  return isArrowFunction(node) || isFunctionExpression(node);
}

/**
 * What `parameter`, of a function written in place that a list's method is handed first, may stand
 * for (`ITERATING`): an element of the list, the list, or what the reduction answers so far; and of
 * one `Array.from` is handed second, an element.
 */
function handedSources(parameter: ParameterDeclaration, steps: readonly Step[]): readonly Source[] {
  const fn = parameter.parent;
  const { at, parent: call } = useOf(fn);
  if (!isWrittenFunction(fn) || !isCallExpression(call) || !isExpression(at)) {
    return [];
  }
  const method = insideOf(call.expression);
  const place = fn.parameters.indexOf(parameter);
  const handed = call.arguments.indexOf(at);
  const [first, second] = call.arguments;
  if (first !== undefined && handed === 1 && globalCallee(method) === LIST_FROM) {
    return place === 0 ? [{ steps: ['element', ...steps], value: first }] : [];
  }
  const handing = ITERATING.get(memberName(method) ?? '');
  if (handed !== 0 || handing === undefined || !isMember(method)) {
    return [];
  }
  const receiver = method.expression;
  const sources: Source[] = [];
  if (handing.elements.includes(place)) {
    sources.push({ steps: ['element', ...steps], value: receiver });
  }
  if (handing.list === place) {
    sources.push({ steps, value: receiver });
  }
  if (place === 0 && handing.accumulates === true) {
    sources.push(
      second === undefined
        ? { steps: ['element', ...steps], value: receiver }
        : { steps, value: second },
    );
  }
  return sources;
}

/** What `name`, as its declaration — a variable's, a loop's, a parameter's — gives it, may stand for. */
function declaredSources(name: Identifier): readonly Source[] {
  const { given, root, steps } = patternOf(name);
  const sources: Source[] = given === undefined ? [] : [{ steps: [], value: given }];
  if (isVariableDeclaration(root)) {
    const list = root.parent;
    const loop = isVariableDeclarationList(list) ? list.parent : undefined;
    if (loop !== undefined && isForOfStatement(loop)) {
      sources.push({ steps: ['element', ...steps], value: loop.expression });
    } else if (root.initializer !== undefined && (loop === undefined || !isForInStatement(loop))) {
      sources.push({ steps, value: root.initializer });
    }
  } else if (isParameterDeclaration(root)) {
    if (root.initializer !== undefined) {
      sources.push({ steps, value: root.initializer });
    }
    sources.push(...handedSources(root, steps));
  }
  return sources;
}

/** What `scope` gives each name in it, by its text: `name = value`, `for (name of values)`. */
function assignedIn(scope: Node): ReadonlyMap<string, readonly Assigned[]> {
  let found = ASSIGNED.get(scope);
  if (found !== undefined) {
    return found;
  }
  const assigned = new Map<string, Assigned[]>();
  const add = (target: Expression, source: Source): void => {
    const name = insideOf(target);
    if (isIdentifier(name)) {
      assigned.set(name.text, [...(assigned.get(name.text) ?? []), { source, target: name }]);
    }
  };
  const visit = (node: Node): void => {
    if (isBinaryExpression(node) && GIVING.has(node.operatorToken.kind)) {
      add(node.left, { steps: [], value: node.right });
    } else if (isForOfStatement(node) && !isVariableDeclarationList(node.initializer)) {
      add(node.initializer, { steps: ['element'], value: node.expression });
    }
    node.forEachChild(visit);
  };
  scope.forEachChild(visit);
  found = assigned;
  ASSIGNED.set(scope, found);
  return found;
}

/** What `name`, which `scope` declares, may stand for: its declaration's, and what is assigned it. */
export function sourcesOf(name: Identifier, scope: Node): readonly Source[] {
  let sources = SOURCES.get(name);
  if (sources === undefined) {
    const assigned = (assignedIn(scope).get(name.text) ?? []).filter(({ target }) => {
      const named = namedBy(target);
      return named !== undefined && ('local' in named ? named.local : named.given?.local) === name;
    });
    sources = [...declaredSources(name), ...assigned.map((each) => each.source)];
    SOURCES.set(name, sources);
  }
  return sources;
}

/**
 * What a name read answers of a value a module holds: the value, or what the name stands for, each
 * of its sources' — read once a walk, and none of the name while they are read.
 */
function nameCarried(read: Identifier, walk: Walk): readonly Carried[] {
  const named = namedBy(read);
  // A name a block of the top level declares is held, and stands for what it is given beside.
  const local = named === undefined || 'local' in named ? named : named.given;
  const own: readonly Carried[] =
    named === undefined || 'local' in named || named.held.settled
      ? []
      : [{ depth: 0, held: named.held, name: read, whole: true }];
  if (local === undefined) {
    return own;
  }
  let found = walk.get(local.local);
  if (found === undefined) {
    walk.set(local.local, []);
    found = joined(
      ...sourcesOf(local.local, local.scope).map((source) =>
        past(carriedIn(source.value, walk), ...source.steps),
      ),
    );
    walk.set(local.local, found);
  }
  return own.length === 0 ? found : joined(found, own);
}

/**
 * What `node` answers, or holds in what it answers, of the values a module holds, the aliases
 * followed: each a choice or an alias may stand for, in the order the code reads them.
 */
function carriedIn(node: Expression, walk: Walk): readonly Carried[] {
  let value = insideOf(node);
  while (isAwaitExpression(value)) {
    value = insideOf(value.expression);
  }
  if (isIdentifier(value)) {
    return nameCarried(value, walk);
  }
  if (isMember(value)) {
    return keyed(carriedIn(value.expression, walk), value);
  }
  if (isSpreadElement(value)) {
    return past(carriedIn(value.expression, walk), 'element');
  }
  if (isConditionalExpression(value)) {
    return joined(carriedIn(value.whenTrue, walk), carriedIn(value.whenFalse, walk));
  }
  if (isBinaryExpression(value)) {
    return operandCarried(value, walk);
  }
  if (isArrayLiteralExpression(value)) {
    return elementsCarried(value, walk);
  }
  if (isObjectLiteralExpression(value)) {
    return membersCarried(value, walk);
  }
  if (isNewExpression(value)) {
    return madeCarried(value, walk);
  }
  return isCallExpression(value) ? callCarried(value, walk) : [];
}

/**
 * What a construction of the language's collections answers of what a module holds (`COLLECTING`):
 * of a `Set`, a copy of the list it is handed, as `Array.from` answers; of a `Map`, a copy that holds
 * each entry's key and value — fail closed, as a member of it — so that a loop over one is read as over
 * the list, `fn` of `for (const fn of new Set([viewerName]))`, and so what `get` answers,
 * `new Map([['a', viewerName]]).get('a')`, while a write into the collection writes nothing a module
 * holds, `new Set(LABELS).add(label)`.
 */
function madeCarried(made: NewExpression, walk: Walk): readonly Carried[] {
  const [first] = made.arguments ?? [];
  const collection = globalCallee(made.expression) ?? '';
  if (first === undefined || !COLLECTING.has(collection)) {
    return [];
  }
  const carried = carriedIn(first, walk);
  return collection === 'Map' ? past(carried, 'element', 'copy') : past(carried, 'copy');
}

/**
 * Of the values a module holds that `node` answers, or holds in what it answers (`Carried`) — each
 * a choice or an alias may stand for — the first `takes` takes: a write's, one of no depth, `cache`
 * of `ctx.cache` of `const ctx = { options: { config }, cache }`.
 */
export function carriedBy(
  node: Expression,
  takes: (carried: Carried) => boolean = () => true,
): Carried | undefined {
  return carriedIn(node, new Map()).find((each) => takes(each));
}

/**
 * What `declared`, a name of the module's top level, is given of what the module holds, itself or a
 * part of it: `data` of `const items = data.items` and of `const { items } = data`; none of a copy.
 */
function givenTo(declared: Identifier): readonly Carried[] {
  let given = GIVEN.get(declared);
  if (given === undefined) {
    const sources = declaredSources(declared).map(({ steps, value }) =>
      past(carriedIn(value, new Map()), ...steps),
    );
    given = joined(...sources).filter((each) => each.depth === 0);
    GIVEN.set(declared, given);
  }
  return given;
}

/** `given`, what a name is given, as `carried`, the name's value or a part of it, is of it. */
function carriedOf(given: Carried, carried: Carried): Carried {
  let each = given;
  for (const key of [carried.key, carried.nextKey]) {
    if (key !== undefined) {
      each = { ...readOff(each, key), whole: false };
    }
  }
  return { ...each, depth: carried.depth, whole: each.whole && carried.whole };
}

/**
 * The imports' and the globals' values that `carried` is of: its own, where it is one; and of a name
 * the module's own top level is given one by, or a part of one — `data` of `const items =
 * data.items` — that, through each such name in turn. None of any other value of the module's, nor
 * of a name given another value itself (`Carried.given`).
 */
export function originsOf(
  carried: Carried,
  seen: ReadonlySet<Identifier> = new Set(),
): readonly Carried[] {
  if (carried.held.kind !== 'value') {
    return [carried];
  }
  const declared = carried.given === true ? undefined : topDeclarationOf(carried.name);
  if (declared === undefined || seen.has(declared)) {
    return [];
  }
  const through = new Set([...seen, declared]);
  return givenTo(declared).flatMap((each) => originsOf(carriedOf(each, carried), through));
}
