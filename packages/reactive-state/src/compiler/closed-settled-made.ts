import {
  type CallExpression,
  type ClassLikeDeclaration,
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isArrowFunction,
  isAssignmentOperator,
  isBinaryExpression,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isElementAccessExpression,
  isExpressionWithTypeArguments,
  isForInStatement,
  isForOfStatement,
  isFunctionExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isMethodDeclaration,
  isNewExpression,
  isNumericLiteral,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isPropertyDeclaration,
  isRegularExpressionLiteral,
  isSetAccessorDeclaration,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isSpreadElement,
  isStringLiteral,
  isVariableDeclaration,
  isVariableDeclarationList,
  isVoidExpression,
  type NewExpression,
  type Node,
  type ObjectLiteralExpression,
  type SourceFile,
  SyntaxKind,
} from 'typescript/ast';

import { globalCallee, isMember, type Member, memberName } from './closed-kept-carried.ts';
import { writesItself } from './closed-kept-given.ts';
import { namedBy, topDeclarationOf } from './closed-kept-names.ts';
import { choicesOf, givenOnce } from './closed-settled-writes.ts';
import { textOf } from './closed-untracked.ts';
import { targetsOf } from './kept-code.ts';
import { insideOf } from './uses.ts';

/**
 * What a `shared` module plainly made of the language's and the platform's classes as it loaded, and
 * whether a method writes it (`madeOf`, `madeWrites`), as the closed rule of a `shared` module asks of
 * a write into its own value (`ownWrittenAt`, `closed-settled-imports.ts`). Of the module's own value
 * a doubt is no write, as it would refuse an application that worked, so what it made is what the
 * code plainly shows:
 *
 * - what a name of its top level is given where it is declared — of `const`, and of `let` or `var`
 *   the code gives nothing again (`givenAgainIn`) — what a name a function declares is given once, a
 *   list's element a method hands a function too (`givenOnce`, `closed-settled-writes.ts`), a member
 *   of an object or an element of a list written there, of a number's key too, either of a choice
 *   written there, and a `URL`'s `searchParams`, a `URLSearchParams` (`HELD`);
 * - of a class whose methods write it (`MADE`), made by `new`; and a pattern the code writes, or makes
 *   of a source and flags it shows, or of a pattern it copies (`flagsOf`), which `test` and `exec`
 *   move where it starts at next where it is of the flag `g` or `y` (`MOVING`);
 * - of an object written there, of a class the module declares or writes there, made by `new`, and
 *   of such a class itself, a method of its own, or of a class it extends that it names so, that
 *   writes its `this` as the rule of what a module keeps reads a class's static method
 *   (`writesItself`, `closed-kept-given.ts`): `ids.next()` of `const ids = { last: 0, next() {
 *   this.last += 1; … } }` (`ownMethodWrites`, `staticWrites`).
 *
 * A chain of names, each given the last, is read some hundreds of names deep (`CHAIN`), as one of
 * thousands would overflow the stack; patterns made of each other are a doubt.
 */

/** The language's and the platform's classes whose values `WRITERS` write, as the module makes one. */
const MADE: ReadonlySet<string> = new Set([
  'AbortController',
  'ArrayBuffer',
  'DataView',
  'Date',
  'Event',
  'EventTarget',
  'FormData',
  'Headers',
  'Map',
  'ReadableStream',
  'URLSearchParams',
  'WeakMap',
  'WritableStream',
]);

/** The members of what the platform's classes make that hold a value of another, by the class and the member. */
const HELD: ReadonlyMap<string, string> = new Map([['URL searchParams', 'URLSearchParams']]);

/** The methods of a pattern of the flag `g` or `y`, which move where it starts at next. */
export const MOVING: ReadonlySet<string> = new Set(['exec', 'test']);

/**
 * The symbols of a pattern's methods, borrowed, that move a pattern of the flag `y` and no `g`
 * where it starts at next: of the flag `g`, they start it anew and leave it there.
 */
export const STICKY_MOVING: ReadonlySet<string> = new Set(['Symbol.match', 'Symbol.replace']);

/**
 * How many names `madeOf` reads through at once, each given the last, before it takes a value for a
 * doubt: a chain of thousands would overflow the stack.
 */
const CHAIN = { names: 256 } as const;

/** A value the module made, with the name of its top level that holds it, of a value it holds. */
export interface Made {
  readonly name: Identifier | undefined;
  readonly value: Expression;
  /** The class it is of, where `value` made what holds it: `URLSearchParams` of a `URL`'s `searchParams`. */
  readonly of?: string;
}

/** What each name is plainly made (`madeOf`), read once: none while it is read. */
const MADE_BY = new WeakMap<Identifier, readonly Made[]>();

/** The flags of each pattern the module makes of another (`flagsOf`), read once: `null` of a doubt. */
const FLAGS = new WeakMap<Expression, string | null>();

/** How many names `madeOf` is reading through now (`CHAIN`). */
const READING = { names: 0 };

/** The names of each file's top level that its code gives a value again (`givenAgainIn`), read once. */
const GIVEN_AGAIN = new WeakMap<SourceFile, ReadonlySet<Identifier>>();

/**
 * The names of the top level of `sourceFile` that its code gives a value again, by `=` and its kin,
 * and as a loop's target: a value stepped by `++` or `--` is a number, which no method here writes.
 */
function givenAgainIn(sourceFile: SourceFile): ReadonlySet<Identifier> {
  let given = GIVEN_AGAIN.get(sourceFile);
  if (given !== undefined) {
    return given;
  }
  const found = new Set<Identifier>();
  const add = (targets: readonly Node[]): void => {
    for (const target of targets) {
      const value = insideOf(target as Expression);
      const declared = isIdentifier(value) ? topDeclarationOf(value) : undefined;
      if (declared !== undefined) {
        found.add(declared);
      }
    }
  };
  const visit = (node: Node): void => {
    if (isBinaryExpression(node) && isAssignmentOperator(node.operatorToken.kind)) {
      add(targetsOf(node.left));
    } else if (
      (isForOfStatement(node) || isForInStatement(node)) &&
      !isVariableDeclarationList(node.initializer)
    ) {
      add(targetsOf(node.initializer));
    }
    node.forEachChild(visit);
  };
  sourceFile.forEachChild(visit);
  given = found;
  GIVEN_AGAIN.set(sourceFile, given);
  return given;
}

/**
 * What a name of the module's top level, `declared`, is given where it is declared and never again:
 * of `const`, and of `let` or `var` the code gives no value again; none of a pattern's.
 */
function givenOnceOf(declared: Identifier): Expression | undefined {
  const { parent } = declared;
  if (!isVariableDeclaration(parent) || parent.name !== declared) {
    return undefined;
  }
  const isConstant = /^const\s/u.test(parent.parent.getText());
  const isOnce = isConstant || !givenAgainIn(declared.getSourceFile()).has(declared);
  return isOnce ? parent.initializer : undefined;
}

/**
 * The values of `object`, an object written, by the key `key`, or by any of a key the code computes
 * (`null`): none where it spreads what may give it, nor of a method's.
 */
function membersOf(object: ObjectLiteralExpression, key: string | null): readonly Expression[] {
  if (object.properties.some((each) => isSpreadAssignment(each))) {
    return [];
  }
  return object.properties.flatMap((each): readonly Expression[] => {
    if (!isPropertyAssignment(each) && !isShorthandPropertyAssignment(each)) {
      return [];
    }
    const { name } = each;
    const text = isIdentifier(name) || isStringLiteral(name) ? name.text : undefined;
    if (key !== null && text !== key) {
      return [];
    }
    if (isPropertyAssignment(each)) {
      return [each.initializer];
    }
    return isIdentifier(name) ? [name] : [];
  });
}

/** The key `member` reads, where the code writes it, a number's too: `null` of one it computes. */
function keyOf(member: Member): string | null {
  const name = memberName(member);
  if (name !== undefined) {
    return name;
  }
  const key = isElementAccessExpression(member) ? insideOf(member.argumentExpression) : undefined;
  return key !== undefined && isNumericLiteral(key) ? key.text : null;
}

/** The class of the platform's that `value` plainly makes there: `URL` of `new URL(…)`. */
function makerOf(value: Expression): string | undefined {
  return isNewExpression(value) ? globalCallee(value.expression) : undefined;
}

/** What `made` holds by the key `key`, or by any of a key the code computes (`null`) (see above). */
function partOf(made: Made, key: string | null): readonly Made[] {
  const { value } = made;
  const held = HELD.get(`${made.of ?? makerOf(value) ?? ''} ${key ?? ''}`);
  if (held !== undefined) {
    return [{ name: made.name, of: held, value }];
  }
  let parts: readonly Expression[] = [];
  if (isObjectLiteralExpression(value)) {
    parts = membersOf(value, key);
  } else if (isArrayLiteralExpression(value) && (key === null || /^\d+$/u.test(key))) {
    const elements = value.elements.filter((each) => !isSpreadElement(each));
    const isPlace = key !== null && elements.length === value.elements.length;
    parts = isPlace ? elements.slice(Number(key), Number(key) + 1) : elements;
  }
  return parts.flatMap((part) =>
    madeOf(part).map((each) => ({ ...each, name: made.name ?? each.name })),
  );
}

/** What `declared`, a name of the module's top level, is plainly made (see above), held by it. */
function heldMade(declared: Identifier): readonly Made[] {
  const given = givenOnceOf(declared);
  const made = given === undefined ? [] : madeOf(given);
  // What a part tells of its class (`of`, a `URL`'s `searchParams`) is kept with the name.
  return made.map((each) => ({ ...each, name: declared }));
}

/** What `local`, a name `scope` declares in a function, is plainly made (see above). */
function localMade(local: Identifier, scope: Node): readonly Made[] {
  const source = givenOnce(local, scope);
  if (source === undefined) {
    return [];
  }
  let made = madeOf(source.value);
  for (const step of source.steps) {
    // A copy, `[...ROWS]`, or a list made of it, `[ROWS]`, is no value the module made.
    if (step !== 'same') {
      const key = typeof step === 'string' ? null : step.taken;
      const isPart = step === 'element' || typeof step !== 'string';
      made = isPart ? made.flatMap((each) => partOf(each, key)) : [];
    }
  }
  return made;
}

/** What `read`, a name, is plainly made (see above), read once. */
function madeByName(read: Identifier): readonly Made[] {
  const named = namedBy(read);
  const declared = named === undefined || 'held' in named ? named?.topLevel : named.local;
  if (named === undefined || declared === undefined) {
    return [];
  }
  let made = MADE_BY.get(declared);
  if (made !== undefined) {
    return made;
  }
  if (READING.names >= CHAIN.names) {
    return [];
  }
  // None of a name made of itself.
  MADE_BY.set(declared, []);
  READING.names += 1;
  try {
    made = 'held' in named ? heldMade(declared) : localMade(named.local, named.scope);
  } finally {
    READING.names -= 1;
  }
  MADE_BY.set(declared, made);
  return made;
}

/**
 * Each value `node`, written into where it stands, plainly is of what the module made (see above),
 * with the name of its top level that holds it: of a choice, each.
 */
export function madeOf(node: Expression): readonly Made[] {
  const value = insideOf(node);
  const [only, other] = choicesOf(value);
  if (other !== undefined || only !== value) {
    return choicesOf(value).flatMap((each) => madeOf(each));
  }
  if (isIdentifier(value)) {
    return madeByName(value);
  }
  if (isMember(value)) {
    const key = keyOf(value);
    return madeOf(value.expression).flatMap((each) => partOf(each, key));
  }
  return [{ name: undefined, value }];
}

/** The text `node` plainly is (`madeOf`): none of a doubt. */
function madeText(node: Expression): string | undefined {
  const [made, other] = madeOf(node);
  return made === undefined || other !== undefined ? undefined : textOf(made.value);
}

/** Whether `value` makes a pattern there: `new RegExp(…)`, `RegExp(…)`. */
function isPatternMade(value: Expression): value is CallExpression | NewExpression {
  return (
    (isNewExpression(value) || isCallExpression(value)) &&
    globalCallee(insideOf(value.expression)) === 'RegExp'
  );
}

/** What a pattern made there shows of its flags: the flags, `null` of a doubt, or the pattern it copies. */
type Shown = { readonly copied: Expression } | { readonly flags: string | null };

/**
 * What `made`, a pattern made there, shows of its flags: those it is given, of text written there or
 * in a `const`; of none given, the pattern it copies, whose flags it takes; `null` of any other — a
 * source of text, or none, gives it no flag that moves it, and a doubt gives none either.
 */
function flagsShown(made: CallExpression | NewExpression): Shown {
  const [source, flags] = made.arguments ?? [];
  const given = flags === undefined ? undefined : insideOf(flags);
  const isNone =
    given === undefined ||
    isVoidExpression(given) ||
    (isIdentifier(given) && given.text === 'undefined');
  if (!isNone) {
    return { flags: madeText(given) ?? null };
  }
  const [copied, other] = source === undefined ? [] : madeOf(source);
  return copied !== undefined && other === undefined ? { copied: copied.value } : { flags: null };
}

/**
 * The flags of `value`, a pattern the code writes, `/a/g`, or makes of what it writes there or in a
 * `const`, `new RegExp('a', 'g')`, `new RegExp(/a/g)`, read through each pattern it copies to the
 * first that shows them, once: none of anything else, of a doubt, nor of patterns made of each other.
 */
function flagsOf(value: Expression): string | undefined {
  const seen = new Set<Expression>();
  let flags: string | null = null;
  let at: Expression | null = value;
  while (at !== null && !seen.has(at)) {
    const known = FLAGS.get(at);
    if (known !== undefined) {
      flags = known;
      break;
    }
    if (isRegularExpressionLiteral(at)) {
      const { text } = at;
      flags = text.slice(text.lastIndexOf('/') + 1);
      break;
    }
    if (!isPatternMade(at)) {
      break;
    }
    seen.add(at);
    const shown = flagsShown(at);
    flags = 'flags' in shown ? shown.flags : null;
    at = 'copied' in shown ? shown.copied : null;
  }
  for (const each of seen) {
    FLAGS.set(each, flags);
  }
  return flags ?? undefined;
}

/** The class `node` plainly is: one written there, or one the module's top level declares by name. */
function declaredClassOf(node: Expression): ClassLikeDeclaration | undefined {
  const value = insideOf(node);
  const declared = isIdentifier(value) ? topDeclarationOf(value) : undefined;
  if (declared !== undefined && isClassDeclaration(declared.parent)) {
    return declared.parent;
  }
  return isClassExpression(value) ? value : undefined;
}

/** The class `made` extends, where it plainly names one (`declaredClassOf`). */
function extendedOf(made: ClassLikeDeclaration): ClassLikeDeclaration | undefined {
  const clause = made.heritageClauses?.find((each) => each.token === SyntaxKind.ExtendsKeyword);
  const [extended] = clause?.types ?? [];
  return extended !== undefined && isExpressionWithTypeArguments(extended)
    ? declaredClassOf(extended.expression)
    : undefined;
}

/** The name `member`, of an object's or a class's, is declared by, where the code writes it. */
function memberNameOf(member: Node): string | undefined {
  const isNamed =
    isMethodDeclaration(member) ||
    isPropertyDeclaration(member) ||
    isPropertyAssignment(member) ||
    isGetAccessorDeclaration(member) ||
    isSetAccessorDeclaration(member);
  const named = isNamed ? member.name : undefined;
  return named !== undefined && (isIdentifier(named) || isStringLiteral(named))
    ? named.text
    : undefined;
}

/**
 * Whether `member`'s code writes its `this` (`writesItself`): of a member given a function, that
 * function's.
 */
function memberWritesItself(member: Node): boolean {
  const given =
    isPropertyAssignment(member) || isPropertyDeclaration(member) ? member.initializer : undefined;
  const value = given === undefined ? undefined : insideOf(given);
  const isFunction = value !== undefined && (isFunctionExpression(value) || isArrowFunction(value));
  return writesItself(isFunction ? value : member);
}

/** Of `members`, each of a name, into `into` by its name: of one name given twice, both. */
function namedInto(members: Iterable<Node>, into: Map<string, Node[]>): void {
  for (const member of members) {
    const name = memberNameOf(member);
    if (name !== undefined) {
      const named = into.get(name);
      if (named === undefined) {
        into.set(name, [member]);
      } else {
        named.push(member);
      }
    }
  }
}

/** Of each object written, its members by their names, read once. */
const OBJECT_MEMBERS = new WeakMap<ObjectLiteralExpression, ReadonlyMap<string, readonly Node[]>>();

/** The members of a class a method is read of: its static ones, or those of its instances. */
type Side = 'instances' | 'statics';

/** What a class declares itself, by name, and the class it extends (`extendedOf`): none of its line's. */
interface ClassMembers extends Readonly<Record<Side, ReadonlyMap<string, readonly Node[]>>> {
  readonly extended: ClassLikeDeclaration | undefined;
  /** Of each name asked of the class, whether a member of its line writes its `this` (`lineWrites`). */
  readonly asked: Readonly<Record<Side, Map<string, boolean>>>;
}

/** Whether `member`, of a class, is static. */
function isStaticMember(member: Node): boolean {
  const { modifiers } = member as { readonly modifiers?: readonly Node[] };
  return modifiers?.some((modifier) => modifier.kind === SyntaxKind.StaticKeyword) === true;
}

/** Of each class, what it declares itself, read once (`ownMembersOf`). */
const CLASS_MEMBERS = new WeakMap<ClassLikeDeclaration, ClassMembers>();

/** The members of `object`, an object written, by their names, read once. */
function objectMembersOf(object: ObjectLiteralExpression): ReadonlyMap<string, readonly Node[]> {
  let members = OBJECT_MEMBERS.get(object);
  if (members === undefined) {
    const named = new Map<string, Node[]>();
    namedInto(object.properties, named);
    members = named;
    OBJECT_MEMBERS.set(object, members);
  }
  return members;
}

/** What `made`, a class, declares itself, by name, and the class it extends, read once. */
function ownMembersOf(made: ClassLikeDeclaration): ClassMembers {
  let members = CLASS_MEMBERS.get(made);
  if (members === undefined) {
    const statics = new Map<string, Node[]>();
    const instances = new Map<string, Node[]>();
    namedInto(
      made.members.filter((member) => isStaticMember(member)),
      statics,
    );
    namedInto(
      made.members.filter((member) => !isStaticMember(member)),
      instances,
    );
    const asked = { instances: new Map<string, boolean>(), statics: new Map<string, boolean>() };
    members = { asked, extended: extendedOf(made), instances, statics };
    CLASS_MEMBERS.set(made, members);
  }
  return members;
}

/** Whether any of `members`, of a name, writes its `this` (`memberWritesItself`). */
function anyWrites(members: readonly Node[] | undefined): boolean {
  return members?.some((member) => memberWritesItself(member)) === true;
}

/**
 * Whether a member `name` of `made`, a class, or of a class it extends that it plainly names
 * (`declaredClassOf`) writes its `this`: any of the line, fail closed. Each class holds its own
 * members alone, and the line is walked once of a class and a name asked of it, as an index of each
 * class's line would hold each member once for every class below it.
 */
function lineWrites(made: ClassLikeDeclaration, name: string, side: Side): boolean {
  const asked = ownMembersOf(made).asked[side];
  let writes = asked.get(name);
  if (writes === undefined) {
    writes = false;
    let at: ClassLikeDeclaration | undefined = made;
    // A line that returns to itself, `class A extends A`, comes back to the mark, which moves twice as
    // far along it each time: so each class is met, and the walk holds none of them.
    let mark: ClassLikeDeclaration | undefined;
    let stride = 1;
    let left = stride;
    while (at !== undefined && at !== mark && !writes) {
      const members = ownMembersOf(at);
      writes = anyWrites(members[side].get(name));
      left -= 1;
      if (left === 0) {
        mark = at;
        stride *= 2;
        left = stride;
      }
      at = members.extended;
    }
    asked.set(name, writes);
  }
  return writes;
}

/**
 * Whether a method `name` of `made`, a value the module made, writes it as the method writes its
 * `this` (`writesItself`, `closed-kept-given.ts`): a member of an object written there, of the
 * instances a class makes, or of a class written there, of its own or of a class it extends — any
 * of them where several are, fail closed.
 */
export function ownMethodWrites({ value }: Made, name: string): boolean {
  if (isObjectLiteralExpression(value)) {
    return anyWrites(objectMembersOf(value).get(name));
  }
  const made = isNewExpression(value) ? declaredClassOf(value.expression) : undefined;
  if (made !== undefined) {
    return lineWrites(made, name, 'instances');
  }
  return isClassExpression(value) && lineWrites(value, name, 'statics');
}

/**
 * The name of the class the module's top level declares that `on` reads, where its static method
 * `name` writes it (`ownMethodWrites`).
 */
export function staticWrites(on: Expression, name: string): Identifier | undefined {
  const value = insideOf(on);
  const made = isIdentifier(value) ? declaredClassOf(value) : undefined;
  const isWritten = made !== undefined && lineWrites(made, name, 'statics');
  return isWritten && isClassDeclaration(made) ? made.name : undefined;
}

/**
 * Whether `method`, of `WRITERS`, `MOVING` or `STICKY_MOVING`, called on `made`, a value the module
 * made, writes it.
 */
export function madeWrites({ of, value }: Made, method: string): boolean {
  const isSticky = STICKY_MOVING.has(method);
  if (isSticky || MOVING.has(method)) {
    const flags = (of === undefined ? flagsOf(value) : undefined) ?? '';
    return isSticky ? flags.includes('y') && !flags.includes('g') : /[gy]/u.test(flags);
  }
  return (
    MADE.has(of ?? makerOf(value) ?? '') ||
    isRegularExpressionLiteral(value) ||
    isPatternMade(value)
  );
}
