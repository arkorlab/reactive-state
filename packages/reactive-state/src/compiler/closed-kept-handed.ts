import {
  type CallExpression,
  type ClassLikeDeclaration,
  type Expression,
  type ForOfStatement,
  type Identifier,
  isArrowFunction,
  isAwaitExpression,
  isBindingElement,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isDecorator,
  isExportAssignment,
  isExpression,
  isForOfStatement,
  isFunctionExpression,
  isFunctionLike,
  isIdentifier,
  isMethodDeclaration,
  isNewExpression,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSourceFile,
  isSpreadAssignment,
  isTaggedTemplateExpression,
  isTemplateExpression,
  isVariableDeclaration,
  type NewExpression,
  type Node,
} from 'typescript/ast';

import {
  chainOf,
  DEEPEST,
  deeper,
  meets,
  readWithin,
  type Walk,
  walkAnew,
} from './closed-handed-walk.ts';
import { eitherOf, isPrimitive } from './closed-immutable.ts';
import { declarationsOf, exportCalled } from './closed-imported.ts';
import {
  globalCallee,
  handedBeside,
  isMember,
  type Member,
  memberName,
} from './closed-kept-carried.ts';
import {
  ANSWERS,
  DRIZZLE_CHANGING,
  HOOKED_READERS,
  ITERATING,
  READERS,
  READING_NAMESPACES,
  SETTLING,
  TIMERS,
  WRITING_FUNCTIONS,
} from './closed-kept-lists.ts';
import { declarationOf, namedBy, topDeclarationOf, topLevelOf } from './closed-kept-names.ts';
import type { KeptReading } from './closed-kept.ts';
import { variableOf } from './closed-part-places.ts';
import { type Parts } from './closed-parts.ts';
import { shownOf, valueOf, valuesRead } from './closed-whole.ts';
import { type HolderReading, importOf } from './closed-writes-holders.ts';
import { constantOf } from './declared-names.ts';
import { type ClientNames, isBuilderName, isDrizzleCall, rootName } from './drizzle-values.ts';
import { answersOf, isCalledInPlace, rootOf, runsPerCall } from './kept-code.ts';
import { callsRequire, isImport } from './load-specifiers.ts';
import { makerOf } from './schema-makers.ts';
import { insideOf, useOf } from './uses.ts';

/**
 * What a module hands, as it loads, to a function of the application's that may give it a member
 * (`handedState`), as the closed rule of what a module keeps between calls asks it
 * (`closed-kept-declared.ts`): a function, a class or a component of the application's, which no
 * rule follows — `withCache(viewerName)`, as the rule follows no call. What the code shows to hold
 * nothing of the application's — what the language's functions and methods make of text and
 * numbers, `String(viewerName)`, `Object.keys(API)`, and data written of such alone (`shownOf`,
 * `closed-made.ts`) — is handed as nothing; of what its module writes into as it loads, its
 * constant is kept by the hand-out (`closed-part-uses.ts`). It fails closed: what is handed is
 * state where it may hold one (`heldBy`) — a function, a class or an object of a method written
 * there; by its name, through a constant or an import of one, a pattern's default, what a
 * module exports by default, a loop's each of a list, or a pattern's default of it; a list, an
 * object, a spread, either of two; what the language's and a package's calls answer of what they
 * are handed, `Object.values(API)`, `memo(Card)`; and anything the application's calls answer, a
 * module loaded too — named by its first name, else by the call's. A function of the application's
 * is one a name of it declares, or one written in place and called there; one named as a method of
 * the language's is the language's, `PLANS.map(toOption)`, but of a module's whole, or of an object
 * that holds one of the name of its own. And a function of the application's handed to any other
 * call, `FNS.forEach(withCache)`, is handed what the call is called of and given beside it, of two
 * handed together each the other, but by the language's functions that call none of it and by a
 * library's that makes a component of it, `memo(Card, sameProps)`; so is what a promise's `then`,
 * `catch` or `finally`, `forEach` or a timer is called of or handed, the `this` `forEach` is handed
 * too (`handedBeside`), `Promise.resolve(viewerName).then(…)`, `[1].forEach(reset, viewerName)`, as
 * the function it calls may give it a member. What of the module's own a function written in place
 * reads — a name its top level declares or imports, or a block of its top level declares — where the
 * language calls it as the module loads — a list's method, `Array.from`, a promise's `then`, `catch`
 * or `finally` or its executor, a timer —, within a function called where it is written too, is
 * handed out, `FNS.forEach((fn) => withCache(fn))` (`handedOutAt`). What a library's function is
 * handed alone, React's or the language's, is no state. Nor is what a builder of Drizzle's made
 * (`isBuiltValue`), whatever function it was made with: the rule takes a table of an index or a
 * check, `sqliteTable('todos', { … }, (table) => […])`, to hold no function of the application's
 * that a hand-out could give a member, `mark(todos)`; and it takes a builder's call, a table's
 * maker's, and a builder's own method that changes what a builder made, called on its name, to
 * call none of what it is handed with another (`isBuildersCall`),
 * `relations(todos, ({ one }) => …)`, `createTable('todos', { … }, (table) => […])`,
 * `REMAINING_SQL.mapWith((value) => Number(value))`. So it reads neither a function a builder was
 * given by name, given a member by what the table is then handed to, `instrument(notes)` of
 * `text().$defaultFn(newId)`, nor one a table's maker or a custom type was given, called with what
 * a later call hands it, `createTable(viewerName, …)` of `sqliteTableCreator(withCache)`,
 * `json('body', viewerName)` of `customType({ dataType: withCache })`: a known limit.
 */

/** What the rule is told beside the code: the modules, and what a builder of Drizzle's made. */
type HandedReading = HolderReading & Pick<KeptReading, 'built'>;

/** No name holds the application's Drizzle, for a builder's call alone (`isBuildersCall`). */
const NO_CLIENTS: ClientNames = {
  clientsOf: () => new Set(),
  formals: { holds: () => false },
};

/**
 * Whether `value` is what a name of its module's top level is given that a builder of Drizzle's
 * made (`KeptReading.built`): a constant's value, `sqliteTable('todos', { … }, (table) => […])`,
 * of whichever name the code reads it by, which the rule takes to hold no function of the
 * application's (see above).
 */
function isBuiltValue(value: Expression, reading: HandedReading): boolean {
  const { parent } = useOf(value);
  if (!isVariableDeclaration(parent) || !isIdentifier(parent.name)) {
    return false;
  }
  const sourceFile = value.getSourceFile();
  const { text } = parent.name;
  return (
    topLevelOf(sourceFile).get(text) === parent.name && reading.built(sourceFile.fileName, text)
  );
}

/**
 * The name `node` calls a method of a builder's that changes what it is called on, by its name
 * (`DRIZZLE_CHANGING`), of: `REMAINING_SQL` of `REMAINING_SQL.mapWith((value) => Number(value))`,
 * `base` of `base.$defaultFn(() => …)`; none of a method of another name, nor of a member.
 */
function changedOf(node: CallExpression): Identifier | undefined {
  const callee = insideOf(node.expression);
  if (!isPropertyAccessExpression(callee) || !DRIZZLE_CHANGING.has(callee.name.text)) {
    return undefined;
  }
  const receiver = insideOf(callee.expression);
  return isIdentifier(receiver) ? receiver : undefined;
}

/**
 * Whether `node` is a call of a builder of Drizzle's, which the rule takes to call none of what it
 * is handed with another: a builder's function, or a method of what it answers, reached from its
 * import by no constant, `relations(todos, ({ one }) => …)`, `text().$defaultFn(() => …)`
 * (`isDrizzleCall`, of no client's name); a table's maker, of the module or imported, called as it
 * makes a schema's object (`makerOf`), `createTable('todos', { … }, (table) => […])`,
 * `app.table(…)` of a `pgSchema`; and a method of a builder's that changes what it is called on
 * (`DRIZZLE_CHANGING`), called by its name on a name of what a builder made (`changedOf`),
 * `REMAINING_SQL.mapWith((value) => Number(value))`, `base.references(() => projects.id)`: each,
 * as `drizzle-orm` 0.45.4 ships it, calls none of what it is handed, and a function it keeps is
 * called later with no value of the application's — a decoder with what a row holds, a default
 * with nothing —, so a decoder of the application's, `COUNTED.mapWith(viewerName)`, is handed
 * nothing either. None of another member of what a builder made,
 * `(notes.id as any).defaultFn(viewerName)`, the function a column keeps, which calls what it was
 * given with what it is handed.
 */
function isBuildersCall(node: Node, reading: HandedReading): boolean {
  if (!isCallExpression(node) && !isTaggedTemplateExpression(node)) {
    return false;
  }
  const root = rootName(isTaggedTemplateExpression(node) ? node.tag : node.expression);
  if (root !== undefined && isBuilderName(root)) {
    return isDrizzleCall(node, NO_CLIENTS);
  }
  const isBuiltName = (name: Identifier | undefined): boolean => {
    return (
      name !== undefined &&
      topDeclarationOf(name) !== undefined &&
      reading.built(name.getSourceFile().fileName, name.text)
    );
  };
  return isCallExpression(node) && (isBuiltName(makerOf(node)) || isBuiltName(changedOf(node)));
}

/** Whether `node` is a class, declared or written in place. */
function isClass(node: Node): node is ClassLikeDeclaration {
  return isClassDeclaration(node) || isClassExpression(node);
}

/**
 * Whether `value` is a call of a maker's, whose answer is a function, a component or an object of
 * the module's own, which what it is handed to may give a member whatever the maker was handed:
 * `attach(Theme)` of `const Theme = createContext(null)`, `withCache(badge)` of `const badge =
 * cva('badge')`; and so of a member of it, as a context's `Provider` is the context, and a font's
 * `style` an object. None of a font's names, `inter.variable` (`FONT_NAMES`).
 */
function isMadeWhole(value: Expression, parts: Parts, { read }: Walk): boolean {
  const isMade = isCallExpression(value) && parts.calls.isMaker(value.expression);
  const from = isMade && read.length > 0 ? exportCalled(value.expression)?.from : '';
  return isMade && from?.startsWith('next/font/') !== true;
}

/**
 * The values `value`, written in place, holds or is made of in sight: either of two; what an object
 * holds; what a call or a construction is handed and is called of, which what it answers may hold,
 * `Object.values(API)`, `new Set([viewerName])` — of a function written there that a list's method of
 * the language's calls, what the function answers, `PLANS.map((plan) => plan.id)`; and of any other
 * but a primitive, each value it is made of: a list's elements, a spread, what is awaited.
 */
function writtenWithin(value: Expression): readonly Expression[] {
  const either = eitherOf(value);
  if (either !== undefined) {
    return either;
  }
  if (isObjectLiteralExpression(value)) {
    return value.properties.flatMap((each) => {
      if (isPropertyAssignment(each)) {
        return [each.initializer];
      }
      if (isSpreadAssignment(each)) {
        return [each.expression];
      }
      return isShorthandPropertyAssignment(each) && isIdentifier(each.name) ? [each.name] : [];
    });
  }
  if (isCallExpression(value) || isNewExpression(value)) {
    return calledWithin(value);
  }
  if (isPrimitive(value)) {
    return [];
  }
  const within: Expression[] = [];
  value.forEachChild((child) => {
    if (isExpression(child)) {
      within.push(child);
    }
  });
  return within;
}

/** Of `writtenWithin`, what `call`, of the language's or a package's, is handed and is called of (see there). */
function calledWithin(call: CallExpression | NewExpression): readonly Expression[] {
  const callee = insideOf(call.expression);
  const [first, ...others] = call.arguments ?? [];
  const fn = first === undefined ? undefined : insideOf(first);
  const isCalled =
    fn !== undefined &&
    (isArrowFunction(fn) || isFunctionExpression(fn)) &&
    isMember(callee) &&
    ITERATING.has(memberName(callee) ?? '');
  const given = isCalled ? [...answersOf(fn), ...others] : [...(call.arguments ?? [])];
  return [...(isMember(callee) ? [callee.expression] : []), ...given];
}

/**
 * The name `value`, read of members, of what calls answer and what is awaited, is read of first:
 * `make` of `make().viewerName`; none of a value written in place, nor of a global, `require`.
 */
function firstNameOf(value: Expression): Identifier | undefined {
  let at = insideOf(value);
  while (isMember(at) || isCallExpression(at) || isNewExpression(at) || isAwaitExpression(at)) {
    at = insideOf(at.expression);
  }
  return isIdentifier(at) && globalCallee(at) === undefined ? at : undefined;
}

/**
 * Whether `value`, a call or a construction, answers no function of the module's but what it is
 * handed and is called of: the language's or the platform's, a global's, `Object.values(API)`, or a
 * method of the language's name of what owns none of its own; a package's, whose code is none of the
 * module's, `memo(Card)`. Any other may answer anything: the application's, and a load the module it
 * loads.
 */
function answersWhatItIsHanded(value: Expression, parts: Parts): boolean {
  const callee =
    isCallExpression(value) || isNewExpression(value) ? insideOf(value.expression) : undefined;
  if (callee === undefined) {
    return true;
  }
  // A module `require` loads, or `import()`, answers what it exports.
  if (callsRequire(value)) {
    return false;
  }
  const name = isMember(callee) ? (memberName(callee) ?? '') : '';
  if (
    globalCallee(callee) !== undefined ||
    (ANSWERS.has(name) && isMember(callee) && !parts.ownsMethod(callee.expression, name))
  ) {
    return true;
  }
  // Of a package's, the name its calls and members are read of first: `text` of `text().notNull()`.
  const root = firstNameOf(callee);
  const declared = root === undefined ? undefined : topDeclarationOf(root);
  return (
    root !== undefined &&
    declared !== undefined &&
    importOf(declared) !== undefined &&
    !parts.isDeclared(root)
  );
}

/** The loop of each of a list `declared` is the name of, `fn` of `for (const fn of FNS)`. */
function loopOf(declared: Identifier): ForOfStatement | undefined {
  const list = variableOf(declared)?.parent;
  const loop = list?.parent;
  return loop !== undefined && isForOfStatement(loop) && loop.initializer === list
    ? loop
    : undefined;
}

/** The defaults of the patterns `declared` is taken by, the nearest first: `load` of `const { lookup = load } = …`. */
function defaultsOf(declared: Node): readonly Expression[] {
  const defaults: Expression[] = [];
  for (let at = declared.parent; isBindingElement(at); at = at.parent.parent) {
    if (at.initializer !== undefined) {
      defaults.push(at.initializer);
    }
  }
  return defaults;
}

/**
 * Whether `declared`, of `declarationsOf`, may hold a function, a class or a component of the
 * application's: one itself; a variable but a constant, which may be given one later; or a
 * constant whose value may (`heldBy`), or the default of a pattern that takes it, or what a module
 * exports by default, `export default cache((key) => key)`.
 */
function holdsDeclared(declared: Node, parts: Parts, reading: HandedReading, walk: Walk): boolean {
  const variable = isIdentifier(declared) ? variableOf(declared) : undefined;
  const value = valueOf(declared);
  if (
    isFunctionLike(value) ||
    isClass(value) ||
    (variable !== undefined && !constantOf(variable))
  ) {
    return true;
  }
  const initializer = variable?.initializer;
  const given = [
    ...(initializer === undefined ? [] : [initializer]),
    ...defaultsOf(declared),
    ...(isExportAssignment(declared) ? [declared.expression] : []),
  ];
  return given.some((each) => heldBy(each, parts, reading, deeper(walk, walk.read)) !== undefined);
}

/**
 * What of the module's code `value`, handed to a function, may hold a function, a class or a
 * component of the application's by, which that function may give a member (see above): one written
 * there, an object of a method; the name of one, of a constant or an import whose value may, of a
 * loop's each of what may; what a list or an object written in place, either of two, a spread or a
 * call holds (`writtenWithin`), and a maker's answer itself, where what it is handed holds none
 * (`isMadeWhole`); a member of an object of literals that may, or of what may; what a call answers
 * that may answer anything (`answersWhatItIsHanded`), `make().viewerName`. None of a
 * primitive, nor of what a builder made (`isBuiltValue`); each declaration read once, and past
 * `DEEPEST` values down, any (`Walk`).
 */
function heldBy(
  value: Expression,
  parts: Parts,
  reading: HandedReading,
  walk: Walk,
): Expression | undefined {
  const inner = insideOf(value);
  if (walk.depth > DEEPEST) {
    return inner;
  }
  const shown = shownOf(inner, parts.telling);
  // Nothing of the application's: text, numbers, a list or data of such alone; or a builder's value.
  if ((shown !== undefined && shown !== 'whole') || isBuiltValue(inner, reading)) {
    return undefined;
  }
  const hasMethod =
    isObjectLiteralExpression(inner) && inner.properties.some((each) => isMethodDeclaration(each));
  if (
    hasMethod ||
    isFunctionLike(inner) ||
    isClass(inner) ||
    !answersWhatItIsHanded(inner, parts)
  ) {
    return inner;
  }
  if (isIdentifier(inner)) {
    return nameHeld(inner, parts, reading, walk);
  }
  if (isMember(inner)) {
    return memberHeld(inner, parts, reading, walk);
  }
  for (const each of writtenWithin(inner)) {
    const found = heldBy(each, parts, reading, deeper(walk, readWithin(inner, walk.read)));
    if (found !== undefined) {
      return found;
    }
  }
  return isMadeWhole(inner, parts, walk) ? inner : undefined;
}

/** Of `heldBy`, the name `name` itself, where what it declares may hold one; of a loop's each, its list's (see there). */
function nameHeld(
  name: Identifier,
  parts: Parts,
  reading: HandedReading,
  walk: Walk,
): Expression | undefined {
  const declared = declarationOf(name)?.declared;
  if (declared === undefined || !meets(walk, declared)) {
    return undefined;
  }
  // A loop's each, of what its list may hold, or what a pattern's default that takes it may.
  const loop = loopOf(declared);
  if (loop !== undefined) {
    for (const each of [loop.expression, ...defaultsOf(declared)]) {
      // A loop's each is read one member down its list.
      const read = each === loop.expression ? ['', ...walk.read] : walk.read;
      const found = heldBy(each, parts, reading, deeper(walk, read));
      if (found !== undefined) {
        return found;
      }
    }
    return undefined;
  }
  const isTop = topDeclarationOf(name) !== undefined;
  const declarations = isTop ? declarationsOf(name, reading) : [declared];
  const holds = declarations?.some((each) => holdsDeclared(each, parts, reading, walk)) ?? true;
  return holds ? name : undefined;
}

/**
 * Of `heldBy`, `member` itself, where what it reads may hold one (see there): of what no object of
 * literals shows there, what the member is read of first, as it may hold one at any place.
 */
function memberHeld(
  member: Member,
  parts: Parts,
  reading: HandedReading,
  walk: Walk,
): Expression | undefined {
  const read = valuesRead(member, reading);
  const { base, names } = chainOf(member);
  const isHeld = (each: Node): boolean => {
    return (
      isFunctionLike(each) ||
      isClass(each) ||
      (isExpression(each) && heldBy(each, parts, reading, deeper(walk, walk.read)) !== undefined)
    );
  };
  const holds =
    read.length === 0
      ? heldBy(base, parts, reading, deeper(walk, [...names, ...walk.read])) !== undefined
      : read.some((each) => isHeld(each));
  return holds ? member : undefined;
}

/**
 * Whether `callee`, of a call, calls a function of the application's: one written in place; one a
 * name of the application's reads, of what a call answers the one called first,
 * `withAuth(options)(Page)`; none named as a method of the language's (`ANSWERS`), but of a module's
 * whole, or one an object of literals gives it.
 */
function isApplications(callee: Expression, parts: Parts, reading: HolderReading): boolean {
  let called = insideOf(callee);
  while (isCallExpression(called)) {
    called = insideOf(called.expression);
  }
  if (isArrowFunction(called) || isFunctionExpression(called)) {
    return true;
  }
  const root = rootOf(called);
  if (root === undefined || !parts.isDeclared(root)) {
    return false;
  }
  const declared = topDeclarationOf(root);
  const isWhole = declared !== undefined && importOf(declared)?.name === '*';
  return (
    !isMember(called) ||
    !ANSWERS.has(memberName(called) ?? '') ||
    isWhole ||
    valuesRead(called, reading).length > 0
  );
}

/** What `node` calls and hands what it calls: of a call, a construction, a tagged template, a decorator; none of another. */
function calledBy(
  node: Node,
): { readonly callee: Expression; readonly handed: readonly Expression[] } | undefined {
  if (isCallExpression(node) || isNewExpression(node)) {
    return { callee: node.expression, handed: [...(node.arguments ?? [])] };
  }
  if (isTaggedTemplateExpression(node)) {
    const { template } = node;
    const spans = isTemplateExpression(template) ? template.templateSpans : [];
    return { callee: node.tag, handed: spans.map((each) => each.expression) };
  }
  if (!isDecorator(node)) {
    return undefined;
  }
  // A decorator is handed the class it stands on, or the class of the member it stands on.
  const owner = isClass(node.parent) ? node.parent : node.parent.parent;
  const name = isClass(owner) ? owner.name : undefined;
  return { callee: node.expression, handed: name === undefined ? [] : [name] };
}

/**
 * Whether `callee` is the language's function that only reads what it is handed, or writes what it is
 * given first, and calls none of it: `Object.assign(Card, { Title })`, `console.info(Card)`.
 */
function callsNone(callee: Expression): boolean {
  const global = globalCallee(callee) ?? '';
  const [space = ''] = global.split('.', 1);
  return (
    WRITING_FUNCTIONS.has(global) ||
    READING_NAMESPACES.has(space) ||
    (READERS.has(global) && !HOOKED_READERS.has(global))
  );
}

/**
 * Whether `callee` is a promise's `then`, `catch` or `finally`, `forEach`, or a timer (`TIMERS`): it
 * hands the function it is handed what it is called of, or what it is handed beside it.
 */
function isHandingOn(callee: Expression): boolean {
  const method = isMember(callee) ? (memberName(callee) ?? '') : '';
  return SETTLING.has(method) || method === 'forEach' || TIMERS.has(globalCallee(callee) ?? '');
}

/**
 * Whether `value`, handed to a call that is not the application's, may be a function of the
 * application's that the call calls (see above): a name or a member that may hold one, either of two
 * such, what the application's call answers. Not one written there, which the module's top level calls
 * through the call it hands it to, a known limit (`closed-kept-declared.ts`); nor a list or an object
 * written there, a module `import()` loads, or what the language's or a package's call answers of
 * what it is handed, none of which is a function of the application's.
 */
function isCalledBack(value: Expression, parts: Parts, reading: HandedReading): boolean {
  const inner = insideOf(value);
  const either = eitherOf(inner);
  if (either !== undefined) {
    return either.some((each) => isCalledBack(each, parts, reading));
  }
  const isCall = isCallExpression(inner) || isNewExpression(inner);
  const mayBe =
    isIdentifier(inner) ||
    isMember(inner) ||
    (isCall && !isImport(inner) && !answersWhatItIsHanded(inner, parts));
  return mayBe && heldBy(inner, parts, reading, walkAnew()) !== undefined;
}

/**
 * What `node`, a call or a decorator as the module loads, hands a function of the application's
 * (see above): nothing of a builder's call (`isBuildersCall`).
 */
export function handedState(
  node: Node,
  parts: Parts,
  reading: HandedReading,
): Identifier | undefined {
  const called = calledBy(node);
  if (called === undefined || isBuildersCall(node, reading)) {
    return undefined;
  }
  const { handed } = called;
  const callee = insideOf(called.callee);
  // What holds one by no name of its own, `withCache(await import('./loaders'))`, is named by the call.
  const named = [callee, ...handed]
    .map((each) => firstNameOf(each))
    .find((each) => each !== undefined);
  const firstHeld = (values: readonly Expression[]): Identifier | undefined => {
    const walk = walkAnew();
    for (const each of values) {
      const found = heldBy(each, parts, reading, walk);
      if (found !== undefined) {
        // A maker's answer that holds none of the module's has no name of its own: the call's, or
        // else the maker's, as what is handed is kept whatever names it.
        const own = firstNameOf(found);
        return isMadeWhole(found, parts, walk) ? (named ?? own) : (own ?? named);
      }
    }
    return undefined;
  };
  if (isApplications(callee, parts, reading)) {
    return firstHeld(handed);
  }
  // What a promise's `then`, `catch` or `finally` or `forEach` is called of, what `forEach` hands
  // the function it is handed first as its `this`, and what a timer hands it: that function may give
  // it a member, which the rule does not follow.
  if (isHandingOn(callee)) {
    return firstHeld([
      ...(isMember(callee) ? [callee.expression] : []),
      ...handedBeside(callee, handed),
    ]);
  }
  // A function of the application's handed to any other call, `FNS.forEach(withCache)`, may be
  // handed what the call is called of and given beside it, each of a list it goes over: of two
  // handed, `Array.from(FNS, withCache)`, the other. But by none of a library's that makes a
  // component or a font of what it is handed, or only reads it, whose contract calls none with
  // another, `memo(Card, sameProps)`, `clsx(classOf, STYLES)` (`closed-makers.ts`).
  const callbacks = handed.filter((each) => isCalledBack(each, parts, reading));
  if (callbacks.length === 0 || callsNone(callee) || parts.calls.keepsNone(callee)) {
    return undefined;
  }
  const receiver = isMember(callee) ? [callee.expression] : [];
  const beside = callbacks.length > 1 ? handed : handed.filter((each) => !callbacks.includes(each));
  return firstHeld([...receiver, ...beside]);
}

/**
 * The call of the language's that calls `fn`, a function written in place, it is handed: a list's
 * method that goes over what it is called on (`ITERATING`), `Array.from`, a promise's `then`, `catch`
 * or `finally`, a timer (`TIMERS`), and `new Promise(fn)`; none of another.
 */
function languagesCaller(fn: Node): CallExpression | NewExpression | undefined {
  if (!isArrowFunction(fn) && !isFunctionExpression(fn)) {
    return undefined;
  }
  const { at, parent } = useOf(fn);
  const isHanded =
    (isCallExpression(parent) || isNewExpression(parent)) &&
    (parent.arguments ?? []).some((each) => each === at);
  if (!isHanded) {
    return undefined;
  }
  const callee = insideOf(parent.expression);
  const global = globalCallee(callee) ?? '';
  const method = isMember(callee) ? (memberName(callee) ?? '') : '';
  const isLanguages = isNewExpression(parent)
    ? global === 'Promise'
    : TIMERS.has(global) ||
      global === 'Array.from' ||
      ITERATING.has(method) ||
      SETTLING.has(method);
  return isLanguages ? parent : undefined;
}

/** Of each run (`Parts`), whether what each declaration gives a name may hold one, read anew (`heldAnew`). */
const HELD_ANEW = new WeakMap<Parts, Map<Node, boolean>>();

/**
 * Whether what `name`, of the module's own, declares may hold a function, a class or a component of
 * the application's, read anew (`heldBy`): of a reading begun anew, what it answers is its
 * declaration's alone, so it is read once of each declaration and run, however many times the code
 * reads the name.
 */
function heldAnew(name: Identifier, parts: Parts, reading: HandedReading): boolean {
  const declared = declarationOf(name)?.declared ?? name;
  let known = HELD_ANEW.get(parts);
  if (known === undefined) {
    known = new Map();
    HELD_ANEW.set(parts, known);
  }
  let held = known.get(declared);
  if (held === undefined) {
    held = heldBy(name, parts, reading, walkAnew()) !== undefined;
    known.set(declared, held);
  }
  return held;
}

/**
 * What `node`, a name of the module's own read within a function written in place that the language
 * calls as the module loads (`languagesCaller`), names that may hold a function, a class or a
 * component of the application's (`heldAnew`): the function may hand it to anyone, which the rule
 * does not follow, so it is handed out. A name of the module's own is one its top level declares or
 * imports, or a block of its top level declares (`namedBy`). Of a function within another, each is so
 * called, the outermost as the module loads, but one called where it is written, `(() => { … })()`.
 */
export function handedOutAt(
  node: Node,
  parts: Parts,
  reading: HandedReading,
): Identifier | undefined {
  if (
    !isIdentifier(node) ||
    (isPropertyAccessExpression(node.parent) && node.parent.name === node)
  ) {
    return undefined;
  }
  const named = namedBy(node);
  if (named === undefined || !('held' in named) || named.held.kind === 'global') {
    return undefined;
  }
  for (let at = node.parent; !isSourceFile(at); at = at.parent) {
    if (!isFunctionLike(at) || isCalledInPlace(at)) {
      continue;
    }
    const call = languagesCaller(at);
    if (call === undefined) {
      return undefined;
    }
    if (!runsPerCall(call)) {
      return heldAnew(node, parts, reading) ? node : undefined;
    }
  }
  return undefined;
}
