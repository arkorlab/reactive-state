import {
  type BindingName,
  type CallExpression,
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isArrowFunction,
  isBinaryExpression,
  isBindingElement,
  isBlock,
  isCallExpression,
  isCatchClause,
  isClassDeclaration,
  isClassExpression,
  isConditionalExpression,
  isElementAccessExpression,
  isForInStatement,
  isForOfStatement,
  isFunctionDeclaration,
  isFunctionExpression,
  isIdentifier,
  isNewExpression,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isSpreadElement,
  isTaggedTemplateExpression,
  isVariableDeclaration,
  isVariableDeclarationList,
  type Node,
  type ObjectLiteralElementLike,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import {
  argumentsOf,
  type Called,
  isWalked,
  type Locals,
  localsOf,
  returnsOf,
  type Walked,
} from './load-time-writes.ts';
import { bindingIdentifiers, isBlockScoped } from './scope.ts';

/**
 * What the values a module's code reads as it loads are, as what it runs then is judged
 * (`load-time-calls.ts`): harmless — the language's, or an apart module's, which reaches neither
 * the database nor a builder, and whose methods and calls run nothing that can read the one or make
 * the other — a builder's, whose calls run Drizzle's code alone, a builder's binding itself
 * ("maker"), the language's that may hold one ("holder"), the framework's or another package's, by
 * their imports, or the application's, in doubt. A value is harmless where the code shows it: text, a number, a pattern,
 * a flag; an array or an object of such values, of no method or accessor; a member of one; an
 * `enum` of literals; a constant that holds one and that nothing writes anything else into; a
 * global; what a harmless call answers, handed harmless values and functions that answer them
 * alone; what a function of the module's own answers, read of its `return`s as the call hands it
 * values; a parameter such a call gives a function it runs, and what that function declares of one.
 * A builder's value is one its import's calls answer: `pgEnum(…)`, `text('title')`,
 * `sqliteTableCreator(…)` — none a builder's class makes anew, and harmless to hold and to hand
 * on. A binding of a builder's module itself, a class or a function, is a maker, and whatever
 * holds one among inert values — an array, an object, what a harmless call answers of one, a
 * constant one is written into — a holder: a `new` of either is a builder's class made anew.
 */

export { isWalked, type Walked } from './load-time-writes.ts';

/** What the module a file imports a name of is, as what the file runs as it loads is read. */
export type ImportOrigin = 'application' | 'apart' | 'builder' | 'framework' | 'other';

/**
 * What a value is (above): `maker`, a binding a builder's module exports — a class, a function —
 * whose calls make a builder's value; `builder`, what they make; `holder`, the language's that may
 * hold a maker, whose calls are the language's and a `new` of which is a builder's class made anew;
 * `other`, another package's, whose calls a library's fact answers.
 */
export type Kind =
  | 'application'
  | 'builder'
  | 'framework'
  | 'harmless'
  | 'holder'
  | 'maker'
  | 'other';

/** The names a walked function declares, each with what it holds, as its body is read. */
export interface Frame extends Omit<Locals, 'taken' | 'writes'> {
  readonly kinds: Map<string, Kind>;
}

/** How the names a file reads are known, as what it runs as it loads is walked. */
export interface Reading {
  /** What the module of each name the file imports a value by is, by the name. */
  readonly imports: ReadonlyMap<string, ImportOrigin>;
  /** The names the file declares at its top level, the `var`s of its blocks there among them. */
  readonly declared: ReadonlySet<string>;
  /** The reads of a name no scope around them declares again (`freeReads`). */
  readonly free: ReadonlySet<Identifier>;
  /** What each constant and `enum` of the top level holds, as judged in their order (`judge`). */
  readonly judged: Map<string, Kind>;
  /** The walked functions' frames, innermost last (`frameOf`). */
  readonly frames: Frame[];
  /**
   * What each call read so far answers (`valueKind`), with the frame it was read in: a chain of
   * calls is read once, not again at each of its calls.
   */
  readonly answers: Map<Node, { readonly kind: Kind; readonly frame: Frame | undefined }>;
  /** The module's own functions a call of is followed into, by name (`functionsOf`). */
  readonly functions: ReadonlyMap<string, Walked>;
  /** What each of them answers, by what it is given, read so far (`ownAnswer`). */
  readonly owned: Map<Walked, Map<Kind, Kind>>;
  /** The functions of its own whose answer is being read, the call's innermost last. */
  readonly following: Set<Walked>;
  /**
   * The frames made so far (`frameOf`), by function, by what it is given and by the frame around it:
   * a function handed on within another is read once in each, not again down every frame around.
   */
  readonly made: Map<Walked, Map<Kind, Map<Frame | undefined, Frame>>>;
  /** What each walked function declares and writes into (`localsOf`), read once. */
  readonly locals: Map<Walked, Locals>;
}

/** Forgets what was read of `reading`'s values, as what a constant holds changes (`judge`). */
export function forgotten(reading: Reading): void {
  reading.answers.clear();
  reading.owned.clear();
  reading.made.clear();
}

/** The kinds of what is a value of the language's whatever it is made of: text, numbers, flags. */
const PRIMITIVE_KINDS: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.BigIntLiteral,
  SyntaxKind.FalseKeyword,
  SyntaxKind.NoSubstitutionTemplateLiteral,
  SyntaxKind.NullKeyword,
  SyntaxKind.NumericLiteral,
  SyntaxKind.OmittedExpression,
  SyntaxKind.PostfixUnaryExpression,
  SyntaxKind.PrefixUnaryExpression,
  SyntaxKind.RegularExpressionLiteral,
  SyntaxKind.StringLiteral,
  SyntaxKind.TemplateExpression,
  SyntaxKind.TrueKeyword,
  SyntaxKind.TypeOfExpression,
  SyntaxKind.VoidExpression,
]);

/** The operators that answer one of what stands on either side: `&&`, `||`, `??`, `,`. */
const EITHER: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandToken,
  SyntaxKind.BarBarToken,
  SyntaxKind.CommaToken,
  SyntaxKind.QuestionQuestionToken,
]);

/** The global that loads a module by its specifier, as CommonJS does, `require('@/db')`. */
const REQUIRE = 'require';

/** How many functions of its own deep an answer is read for its value, at most (`ownAnswer`). */
const OWN = { deepest: 32 } as const;

/** What a name an import binds is, by its module. */
const IMPORTED: Readonly<Record<ImportOrigin, Kind>> = {
  application: 'application',
  apart: 'harmless',
  builder: 'maker',
  framework: 'framework',
  other: 'other',
};

/** Whether `node` is a value of the language's whatever it is made of: text, a number, a flag. */
export function isPrimitive(node: Expression): boolean {
  return PRIMITIVE_KINDS.has(unwrapped(node).kind);
}

/** Whether `node` is a function or a class written where it is used. */
export function isWrittenInPlace(node: Node): boolean {
  return isArrowFunction(node) || isFunctionExpression(node) || isClassExpression(node);
}

/** `argument` past a spread: `items` of `...items`. */
export function spreadOf(argument: Expression): Expression {
  return isSpreadElement(argument) ? argument.expression : argument;
}

/**
 * Whether a value of `kind` runs nothing of the application's where it is handed on: harmless, a
 * builder's, or of either.
 */
export function isInert(kind: Kind): boolean {
  return kind === 'harmless' || kind === 'builder' || carries(kind);
}

/** Whether a value of `kind` may be a builder's class, or hold one: a maker, or a holder. */
export function carries(kind: Kind): boolean {
  return kind === 'maker' || kind === 'holder';
}

/**
 * What a value that is one of two is: the one, where they are alike; of two inert ones, what may
 * hold a builder's class where either may be or hold one, harmless otherwise.
 */
function joined(one: Kind, other: Kind): Kind {
  if (one === other) {
    return one;
  }
  if (!isInert(one) || !isInert(other)) {
    return 'application';
  }
  return carries(one) || carries(other) ? 'holder' : 'harmless';
}

/**
 * What holds values of `kinds` is, as the language's: harmless, of harmless values and what a
 * builder made alone; one that may hold a builder's class, of a maker or a holder among inert ones;
 * the application's, of any other.
 */
function heldOf(kinds: Iterable<Kind>): Kind {
  let held: Kind = 'harmless';
  for (const each of kinds) {
    if (!isInert(each)) {
      return 'application';
    }
    if (carries(each)) {
      held = 'holder';
    }
  }
  return held;
}

/** What `name` holds of `kind` where code writes into it what holds values of `written`. */
export function widened(kind: Kind, written: Kind | undefined): Kind {
  if (written === undefined) {
    return kind;
  }
  return written === 'holder' && isInert(kind) ? 'holder' : 'application';
}

/**
 * What the name `name` reads: of a walked function, what its frame holds; of a block, a loop or a
 * `catch` of the top level, the module's own; an import, of its module; a constant or an `enum`, as
 * judged — one not yet judged, read before it is declared, the module's own; any other name the
 * module declares, its own; a global, the language's.
 */
export function nameKind(name: Identifier, reading: Reading): Kind {
  if (!reading.free.has(name)) {
    const frame = reading.frames.findLast((each) => each.kinds.has(name.text));
    return frame?.kinds.get(name.text) ?? 'application';
  }
  const imported = reading.imports.get(name.text);
  if (imported !== undefined) {
    return IMPORTED[imported];
  }
  if (!reading.declared.has(name.text)) {
    // A global, the language's — but the loader of CommonJS, which answers a module's exports.
    return name.text === REQUIRE ? 'application' : 'harmless';
  }
  return reading.judged.get(name.text) ?? 'application';
}

/**
 * What `property` of an object literal holds: its value, or a spread's; of a method, the module's
 * own.
 */
function propertyKind(property: ObjectLiteralElementLike, reading: Reading): Kind {
  if (isPropertyAssignment(property)) {
    return valueKind(property.initializer, reading);
  }
  if (isSpreadAssignment(property)) {
    return valueKind(property.expression, reading);
  }
  return isShorthandPropertyAssignment(property) && isIdentifier(property.name)
    ? nameKind(property.name, reading)
    : 'application';
}

/** What `value`, an operation, answers: of what it is made of where it answers one of its sides. */
function operationKind(value: Expression, reading: Reading): Kind {
  if (isConditionalExpression(value)) {
    return joined(valueKind(value.whenTrue, reading), valueKind(value.whenFalse, reading));
  }
  if (!isBinaryExpression(value)) {
    return 'application';
  }
  const operator = value.operatorToken.kind;
  if (EITHER.has(operator)) {
    return joined(valueKind(value.left, reading), valueKind(value.right, reading));
  }
  // An assignment answers what it assigns; any other operator, text, a number or a flag.
  const assigns = operator >= SyntaxKind.FirstAssignment && operator <= SyntaxKind.LastAssignment;
  return assigns ? 'application' : 'harmless';
}

/** What a value that is no chain of members and calls is (`valueKind`). */
function rootKind(value: Expression, reading: Reading): Kind {
  if (PRIMITIVE_KINDS.has(value.kind)) {
    return 'harmless';
  }
  if (isIdentifier(value)) {
    return nameKind(value, reading);
  }
  if (isArrayLiteralExpression(value)) {
    return heldOf(value.elements.map((each) => valueKind(spreadOf(each), reading)));
  }
  if (isObjectLiteralExpression(value)) {
    return heldOf(value.properties.map((each) => propertyKind(each, reading)));
  }
  return operationKind(value, reading);
}

/**
 * The calls `node` is made of, outermost first, down to what they are reached from (`at`) or to one
 * read before in `frame` (`known`).
 */
function chainOf(
  node: Expression,
  reading: Reading,
  frame: Frame | undefined,
): { readonly at: Expression; readonly calls: readonly Called[]; readonly known?: Kind } {
  const calls: Called[] = [];
  let at = unwrapped(node);
  for (;;) {
    const read = reading.answers.get(at);
    if (read !== undefined && read.frame === frame) {
      return { at, calls, known: read.kind };
    }
    if (isPropertyAccessExpression(at) || isElementAccessExpression(at)) {
      at = unwrapped(at.expression);
    } else if (isCallExpression(at) || isNewExpression(at)) {
      calls.push(at);
      at = unwrapped(at.expression);
    } else if (isTaggedTemplateExpression(at)) {
      calls.push(at);
      at = unwrapped(at.tag);
    } else {
      return { at, calls };
    }
  }
}

/**
 * What `node` is (`Kind`), down the members and calls it is made of, without recursion along them
 * (`chainOf`): a member, of what holds it; a call, what it answers of what it is called on
 * (`answerOf`), and one of the module's own functions, what it answers (`ownAnswer`).
 */
export function valueKind(node: Expression, reading: Reading): Kind {
  const frame = reading.frames.at(-1);
  const { at, calls, known } = chainOf(node, reading, frame);
  if (known === undefined && isWrittenInPlace(at)) {
    return 'application';
  }
  const own = known === undefined ? ownFunction(at, reading) : undefined;
  let kind = known ?? rootKind(at, reading);
  // From what the chain is reached from outward, each call of what the one before it answers.
  for (let index = calls.length - 1; index >= 0; index -= 1) {
    const call = calls[index];
    if (call === undefined) {
      continue;
    }
    const first = own !== undefined && index === calls.length - 1 && isCallExpression(call);
    kind = first ? ownAnswer(own, call, reading) : answerOf(call, kind, reading);
    reading.answers.set(call, { frame, kind });
  }
  return kind;
}

/** The module's own function `node` names, of its top level, where it is one. */
function ownFunction(node: Expression, reading: Reading): Walked | undefined {
  return isIdentifier(node) && reading.free.has(node) && !reading.imports.has(node.text)
    ? reading.functions.get(node.text)
    : undefined;
}

/**
 * What `call` of `fn`, a function of the module's own, answers: what holds what its body answers
 * (`answered`), given what the call hands it, read once for each — the module's own where it is
 * handed what is not inert or a function written in place, where it calls itself, and deeper than
 * `OWN.deepest` calls.
 */
function ownAnswer(fn: Walked, call: CallExpression, reading: Reading): Kind {
  const handed = call.arguments;
  const given = handed.some((each) => isWrittenInPlace(unwrapped(each)))
    ? 'application'
    : givenTo(handed, 'harmless', reading);
  if (!isInert(given)) {
    return 'application';
  }
  const known = reading.owned.get(fn)?.get(given);
  if (known !== undefined) {
    return known;
  }
  if (reading.following.has(fn) || reading.following.size >= OWN.deepest) {
    return 'application';
  }
  reading.following.add(fn);
  let kind: Kind;
  try {
    kind = heldOf([answered(fn, given, reading).kind]);
  } finally {
    reading.following.delete(fn);
  }
  const of = reading.owned.get(fn) ?? new Map<Kind, Kind>();
  of.set(given, kind);
  reading.owned.set(fn, of);
  return kind;
}

/**
 * What `call` answers, `held` what it calls of — what it is called on, or what it calls: a
 * builder's call, a builder's value, but a `new`; a harmless call, or one of what may hold a
 * builder's but a `new`, what holds what it is handed (`handedKind`); any other, the application's.
 */
function answerOf(call: Called, held: Kind, reading: Reading): Kind {
  const builds = held === 'builder' || held === 'maker';
  if (builds || (held === 'holder' && isNewExpression(call))) {
    return builds && !isNewExpression(call) ? 'builder' : 'application';
  }
  return held === 'harmless' || held === 'holder' ? handedKind(call, held, reading) : 'application';
}

/**
 * What a harmless call of what `receiver` is, handed `handed`, gives the functions written in place
 * it is handed: harmless values, where it is handed harmless values alone; what may hold a
 * builder's, of inert ones; the application's, of any other.
 */
export function givenTo(handed: readonly Expression[], receiver: Kind, reading: Reading): Kind {
  let given: Kind = receiver === 'harmless' ? 'harmless' : 'holder';
  for (const each of handed) {
    if (!isWrittenInPlace(unwrapped(each))) {
      const held = valueKind(spreadOf(each), reading);
      given = joined(given, heldOf([held]));
    }
  }
  return given;
}

/**
 * What a harmless `call` of what `receiver` is answers: what holds what it is handed and what the
 * functions written in place it is handed answer (`answered`), given what it gives them
 * (`givenTo`); the application's, of a class written in place.
 */
function handedKind(call: Called, receiver: Kind, reading: Reading): Kind {
  const handed = argumentsOf(call);
  const given = givenTo(handed, receiver, reading);
  if (!isInert(given)) {
    return 'application';
  }
  let kind = given;
  for (const each of handed) {
    const value = unwrapped(each);
    if (isClassExpression(value)) {
      return 'application';
    }
    if (isArrowFunction(value) || isFunctionExpression(value)) {
      kind = joined(kind, heldOf([answered(value, given, reading).kind]));
    }
  }
  return isInert(kind) ? kind : 'application';
}

/**
 * What `fn`, given values of `given`, answers — its body, an expression, or each `return` and
 * `yield` of it: what holds them; and the first that is not inert (`by`), where one is.
 */
export function answered(
  fn: Walked,
  given: Kind,
  reading: Reading,
): { readonly kind: Kind; readonly by: Expression | undefined } {
  const { body } = fn;
  if (body === undefined) {
    return { by: undefined, kind: 'harmless' };
  }
  reading.frames.push(frameOf(fn, given, reading));
  try {
    let kind: Kind = 'harmless';
    const answers = isBlock(body) ? returnsOf(body) : [body];
    for (const each of answers) {
      const held = each === undefined ? 'harmless' : valueKind(each, reading);
      if (!isInert(held)) {
        return { by: each, kind: 'application' };
      }
      kind = heldOf([kind, held]);
    }
    return { by: undefined, kind };
  } finally {
    reading.frames.pop();
  }
}

/**
 * The names `name`, a binding, declares, each with what it holds of `value` — of its kind, as a
 * member read of it is (`cache` of `const { cache } = React`, another package's) — and of the
 * defaults on its way to it, as `joined` tells of two values: `roles` of `const { roles } = CONFIG`.
 */
export function boundKinds(
  name: BindingName,
  value: Kind,
  reading: Reading,
  found: Map<string, Kind>,
): void {
  if (isIdentifier(name)) {
    found.set(name.text, joined(found.get(name.text) ?? value, value));
    return;
  }
  for (const element of name.elements) {
    if (!isBindingElement(element) || element.name === undefined) {
      continue;
    }
    const fallback =
      element.initializer === undefined
        ? value
        : joined(value, valueKind(element.initializer, reading));
    boundKinds(element.name, fallback, reading, found);
  }
}

/** Whether `node`, a variable's declaration, is a `const`'s, not a `let`'s or a `var`'s. */
function isConstDeclaration(node: Node): boolean {
  const list = node.parent;
  return (
    isVariableDeclarationList(list) &&
    isBlockScoped(list) &&
    /^const\s/u.test(list.getText(list.getSourceFile()))
  );
}

/** Whether `node` is the declaration a loop's head makes, which each turn gives another value. */
function isForInOrOfHead(node: Node): boolean {
  const statement = node.parent.parent;
  return isForOfStatement(statement) || isForInStatement(statement);
}

/**
 * Adds to `frame` what `node`, within a walked function's body, declares: a `const`, of what it
 * holds, widened by what the body writes into it (`forced`); any other, the function's own.
 */
function declareIn(
  node: Node,
  frame: Frame,
  reading: Reading,
  forced: ReadonlyMap<string, Kind>,
): void {
  if (isVariableDeclaration(node)) {
    const held =
      isConstDeclaration(node) && node.initializer !== undefined && !isForInOrOfHead(node)
        ? valueKind(node.initializer, reading)
        : 'application';
    boundKinds(node.name, held, reading, frame.kinds);
    for (const name of bindingIdentifiers(node.name)) {
      const kind = frame.kinds.get(name.text) ?? 'application';
      frame.kinds.set(name.text, widened(kind, forced.get(name.text)));
    }
  } else if ((isFunctionDeclaration(node) || isClassDeclaration(node)) && node.name !== undefined) {
    frame.kinds.set(node.name.text, 'application');
  } else if (isCatchClause(node) && node.variableDeclaration !== undefined) {
    boundKinds(node.variableDeclaration.name, 'application', reading, frame.kinds);
  }
}

/**
 * `fn`'s frame (`frameOf`), of what `locals` reads of it, as `forced` widens what its constants
 * hold.
 */
function frameWith(
  fn: Walked,
  given: Kind,
  reading: Reading,
  { forced, locals }: { readonly forced: ReadonlyMap<string, Kind>; readonly locals: Locals },
): Frame {
  const frame: Frame = {
    holders: locals.holders,
    kinds: new Map(),
    parameters: locals.parameters,
    sources: locals.sources,
  };
  for (const parameter of fn.parameters) {
    const held =
      parameter.initializer === undefined
        ? given
        : joined(given, valueKind(parameter.initializer, reading));
    boundKinds(parameter.name, held, reading, frame.kinds);
  }
  // A parameter the body assigns again, or writes into, holds that too, as a constant written into
  // does; one an assignment takes a value apart into, the function's own.
  for (const name of locals.parameters) {
    const kind = locals.taken.has(name) ? 'application' : (frame.kinds.get(name) ?? 'application');
    frame.kinds.set(name, widened(kind, forced.get(name)));
  }
  reading.frames.push(frame);
  try {
    // In their order: a child's children before its next sibling.
    const pending: Node[] = fn.body === undefined ? [] : [fn.body];
    for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
      declareIn(node, frame, reading, forced);
      if (!isWalked(node) && !isClassDeclaration(node) && !isClassExpression(node)) {
        const children: Node[] = [];
        node.forEachChild((child) => {
          children.push(child);
        });
        pending.push(...children.toReversed());
      }
    }
  } finally {
    reading.frames.pop();
  }
  return frame;
}

/**
 * Widens `forced`, of each name `writes` writes into, by what holds what is written there
 * (`heldOf`), `then` told of each name it widens as it does; whether it widened any.
 */
export function widen(
  writes: Iterable<readonly [string, readonly Expression[]]>,
  forced: Map<string, Kind>,
  reading: Reading,
  then?: (name: string, written: Kind) => void,
): boolean {
  let more = false;
  for (const [name, values] of writes) {
    const before = forced.get(name) ?? 'harmless';
    const after = heldOf([before, heldOf(values.map((each) => valueKind(each, reading)))]);
    if (after === before) {
      continue;
    }
    forced.set(name, after);
    then?.(name, after);
    more = true;
  }
  return more;
}

/** Whether what `fn`'s body writes, read in `frame`, widens `forced` more (`widen`). */
function widenedIn(
  frame: Frame,
  writes: ReadonlyMap<string, readonly Expression[]>,
  forced: Map<string, Kind>,
  reading: Reading,
): boolean {
  reading.frames.push(frame);
  try {
    return widen(writes, forced, reading);
  } finally {
    reading.frames.pop();
  }
}

/**
 * The names `fn` declares — its parameters, given `given`, their defaults and what the body assigns
 * them again, and what its body declares, in their order: a `const`, of what it holds and of what
 * the body writes into it, again until no more is written; a `let`, a `var`, a function, a class,
 * a loop's or a `catch`'s, the function's own — each name read as one, of all it may hold.
 */
export function frameOf(fn: Walked, given: Kind, reading: Reading): Frame {
  const around = reading.frames.at(-1);
  const of = reading.made.get(fn) ?? new Map<Kind, Map<Frame | undefined, Frame>>();
  const made = of.get(given) ?? new Map<Frame | undefined, Frame>();
  const known = made.get(around);
  if (known !== undefined) {
    return known;
  }
  const locals =
    reading.locals.get(fn) ??
    localsOf(fn, (name) => reading.free.has(name) && reading.imports.has(name.text));
  reading.locals.set(fn, locals);
  const forced = new Map<string, Kind>();
  let frame = frameWith(fn, given, reading, { forced, locals });
  while (locals.writes.size > 0 && widenedIn(frame, locals.writes, forced, reading)) {
    frame = frameWith(fn, given, reading, { forced, locals });
  }
  made.set(around, frame);
  of.set(given, made);
  reading.made.set(fn, of);
  return frame;
}
