import {
  type ArrowFunction,
  type Expression,
  type EnumDeclaration,
  type FunctionDeclaration,
  type FunctionExpression,
  type Identifier,
  isArrayLiteralExpression,
  isArrowFunction,
  isBinaryExpression,
  isBindingElement,
  isCallExpression,
  isEnumDeclaration,
  isForOfStatement,
  isFunctionDeclaration,
  isFunctionExpression,
  isIdentifier,
  isModuleDeclaration,
  isNewExpression,
  isNumericLiteral,
  isObjectLiteralExpression,
  isOmittedExpression,
  isParameterDeclaration,
  isPostfixUnaryExpression,
  isPrefixUnaryExpression,
  isPropertyAssignment,
  isRegularExpressionLiteral,
  isShorthandPropertyAssignment,
  isSourceFile,
  isSpreadAssignment,
  isSpreadElement,
  isStringLiteral,
  isVariableDeclaration,
  type Node,
  type ObjectLiteralExpression,
  type SourceFile,
} from 'typescript/ast';

import { isBuilder } from './builders.ts';
import { type Called, calleeOf, handedTo, isCalled, rootOf } from './closed-at-load-calls.ts';
import { eitherOf, isPrimitive } from './closed-immutable.ts';
import { isMember, memberName } from './closed-kept-carried.ts';
import { ANSWERS } from './closed-kept-lists.ts';
import { declarationOf, functionOf } from './closed-kept-names.ts';
import { type Imported, importOf } from './closed-writes-holders.ts';
import { constantOf } from './declared-names.ts';
import { chainBase } from './drizzle-chains.ts';
import { answersOf } from './kept-code.ts';
import { makerOf } from './schema-makers.ts';
import { readsBinding } from './scope.ts';
import { isAmbient } from './type-syntax.ts';
import { insideOf, useOf } from './uses.ts';
import { writeOf } from './write-targets.ts';

/**
 * What a value shows where it is written, as the rule of what a module runs as it loads asks it
 * (`closed-at-load.ts`): whether it is plain (`ValuesAtLoad.isPlain`), so that no call of it or of a
 * member of it runs code of the application's that can read the database or make a query builder; and
 * whose code a call runs, by the import it is reached from (`whoseIs`).
 *
 * A name is what it is declared as, read once: an import, by what its module reaches; a constant, by
 * the one value it is given, or what its loop goes over; and a parameter plain, as the rule lets no call
 * hand a function what is not, but for a default, and what the function gives it again. A `let`, a
 * class, a function, and any form not named here are not plain.
 */

/** A function whose body the rule may read: written in place, or declared. */
export type OwnFunction = ArrowFunction | FunctionDeclaration | FunctionExpression;

/** What a module reaches: the database's module itself, that module, a builder alone, or neither. */
export type Reaches = 'builder' | 'database' | 'itself' | 'neither';

/** What the rule is told of a module beside its code. */
export interface LoadReading {
  /** What the module `specifier` names from it reaches: none of a package's. */
  readonly reaches: (specifier: string) => Reaches | undefined;
  /** Whether what it imports by `name` is what a builder of Drizzle's made (`isBuilt`). */
  readonly built: (name: string) => boolean;
  /** The names it holds the database by. */
  readonly handles: ReadonlySet<string>;
}

/**
 * Whose code a call runs, by an import: a builder's, a driver's of Drizzle's, that of React or of
 * Next.js which answers a function that calls the one it is handed, or another package's.
 */
type Whose = 'builder' | 'cache' | 'driver' | 'package';

/** The modules of React and of Next.js that cache what a function answers: `cache`, `unstable_cache`. */
const CACHES: ReadonlySet<string> = new Set(['next/cache', 'react']);

/** The methods of a function that call it, or bind it. */
const INVOKING: ReadonlySet<string> = new Set(['apply', 'bind', 'call']);

/** How many names and functions deep a value is read, at most: past it, it is not plain. */
const DEEPEST = 32;

/** Whether `node` is one. */
export function isOwnFunction(node: Node): node is OwnFunction {
  return isArrowFunction(node) || isFunctionExpression(node) || isFunctionDeclaration(node);
}

/** Whether `fn` is a generator, whose `yield`s are not read: what it answers is not plain. */
export function isGenerator(fn: OwnFunction): boolean {
  return !isArrowFunction(fn) && fn.asteriskToken !== undefined;
}

/** What `name`, where it reads an import of its module's, takes of which module. */
export function importedBy(name: Identifier): Imported | undefined {
  const found = declarationOf(name);
  return found !== undefined && isSourceFile(found.scope) ? importOf(name) : undefined;
}

/**
 * Whether `specifier`, no builder's, is a module of Drizzle's that may open a database, which what it
 * answers is then: `drizzle-orm/d1`, whatever name of it is called, `d1.drizzle(…)` of a namespace too.
 */
function isDriver(specifier: string): boolean {
  return specifier.startsWith('drizzle-orm/');
}

/** What `object`, written there, holds: none (`undefined`) where one is a method or an accessor. */
function membersOf(object: ObjectLiteralExpression): readonly (Expression | undefined)[] {
  return object.properties.map((each) => {
    if (isPropertyAssignment(each)) {
      return each.initializer;
    }
    if (isSpreadAssignment(each)) {
      return each.expression;
    }
    return isShorthandPropertyAssignment(each) && isIdentifier(each.name) ? each.name : undefined;
  });
}

/** What `value`, a list or an object written there, holds (`membersOf`): none of any other. */
export function heldIn(value: Expression): readonly (Expression | undefined)[] | undefined {
  if (isArrayLiteralExpression(value)) {
    return value.elements.map((each) => (isSpreadElement(each) ? each.expression : each));
  }
  return isObjectLiteralExpression(value) ? membersOf(value) : undefined;
}

/** What declares a name, past the patterns that take it apart, and the defaults they give it. */
function takenOf(declared: Identifier): {
  readonly by: Node;
  readonly defaults: readonly Expression[];
} {
  const defaults: Expression[] = [];
  let by: Node = declared.parent;
  while (isBindingElement(by)) {
    if (by.initializer !== undefined) {
      defaults.push(by.initializer);
    }
    by = by.parent.parent;
  }
  if (isParameterDeclaration(by) && by.initializer !== undefined) {
    defaults.push(by.initializer);
  }
  return { by, defaults };
}

/** What the constant `declared` is given, whole or taken apart: none of any other name. */
export function givenTo(declared: Identifier): Expression | undefined {
  const { by } = takenOf(declared);
  return isVariableDeclaration(by) && constantOf(by) ? by.initializer : undefined;
}

/**
 * What `name` is given where the code gives it another value: nothing, of a count, which is a number;
 * and what the code does not show (`undefined`), of a pattern or a loop.
 */
function givenAgain(name: Identifier): readonly (Expression | undefined)[] {
  const { at, parent } = useOf(name);
  if (isPrefixUnaryExpression(parent) || isPostfixUnaryExpression(parent)) {
    return [];
  }
  return [isBinaryExpression(parent) && at === parent.left ? parent.right : undefined];
}

/** What `sourceFile` gives each name another time, by its declaration (`givenAgain`). */
function againIn(
  sourceFile: SourceFile,
): ReadonlyMap<Identifier, readonly (Expression | undefined)[]> {
  const again = new Map<Identifier, (Expression | undefined)[]>();
  const note = (name: Identifier): void => {
    const declared = writeOf(name) === undefined ? undefined : declarationOf(name)?.declared;
    if (declared !== undefined) {
      const given = again.get(declared) ?? [];
      given.push(...givenAgain(name));
      again.set(declared, given);
    }
  };
  const visit = (node: Node): void => {
    if (isIdentifier(node) && readsBinding(node)) {
      note(node);
    }
    node.forEachChild(visit);
  };
  visit(sourceFile);
  return again;
}

/** Whether `value`, an `enum`'s member's, is a literal, or none is written. */
function isLiteral(value: Expression | undefined): boolean {
  return (
    value === undefined ||
    isStringLiteral(value) ||
    isNumericLiteral(value) ||
    isPrefixUnaryExpression(value)
  );
}

/** Whether `node` gives each member a literal. */
function isLiteralEnum(node: EnumDeclaration): boolean {
  return node.members.every((each) => isLiteral(each.initializer));
}

/** Whether `value` is what a call answered, or a member of it: `size()`, `size().length`. */
function isAnswer(value: Expression): boolean {
  let at = insideOf(value);
  while (isMember(at)) {
    at = insideOf(at.expression);
  }
  return isCalled(at);
}

/** What the values of one module show (above). */
export class ValuesAtLoad {
  readonly #reading: LoadReading;
  readonly #sourceFile: SourceFile;
  /** Whether the body of a function runs something that counts, as a package's call may run it. */
  readonly #counts: (fn: OwnFunction) => boolean;
  /** Whether what each call answers is plain, and each name, by its declaration. */
  readonly #plain = new Map<Node, boolean>();
  /** Whether all each function answers is plain. */
  readonly #answers = new Map<Node, boolean>();
  /** Whether each function handed to a package's call is harmless (`#isHarmless`). */
  readonly #harmless = new Map<Node, boolean>();
  /** What the module gives each name another time (`againIn`), read where one is asked. */
  #again: ReadonlyMap<Identifier, readonly (Expression | undefined)[]> | undefined;
  /** Whether the module declares a namespace, which may give an `enum` beside it another member. */
  readonly #hasNamespace: boolean;
  #deep = 0;

  constructor(sourceFile: SourceFile, reading: LoadReading, counts: (fn: OwnFunction) => boolean) {
    this.#sourceFile = sourceFile;
    this.#reading = reading;
    this.#counts = counts;
    this.#hasNamespace = sourceFile.statements.some(
      (each) => isModuleDeclaration(each) && !isAmbient(each),
    );
  }

  /** What `read` says of `node`, read once: no, while it is read, and past `DEEPEST`. */
  #once(known: Map<Node, boolean>, node: Node, read: () => boolean): boolean {
    const before = known.get(node);
    if (before !== undefined) {
      return before;
    }
    known.set(node, false);
    if (this.#deep >= DEEPEST) {
      return false;
    }
    this.#deep += 1;
    const answer = read();
    this.#deep -= 1;
    known.set(node, answer);
    return answer;
  }

  #againOf(declared: Identifier): readonly (Expression | undefined)[] | undefined {
    this.#again ??= againIn(this.#sourceFile);
    return this.#again.get(declared);
  }

  /** Whether `value`, which is no call and no member, is plain. */
  #isPlainRoot(value: Expression): boolean {
    if (isIdentifier(value)) {
      return this.#isPlainName(value);
    }
    const held = heldIn(value) ?? eitherOf(value);
    return held === undefined
      ? isPrimitive(value) || isRegularExpressionLiteral(value) || isOmittedExpression(value)
      : held.every((each) => this.isPlain(each));
  }

  /** Whether `name` is, by what declares it (above): a global is, but `require`. */
  #isPlainName(name: Identifier): boolean {
    const found = declarationOf(name);
    if (found === undefined) {
      return name.text !== 'require';
    }
    const { declared, scope } = found;
    return this.#once(this.#plain, declared, () => {
      const imported = importedBy(name);
      if (imported !== undefined) {
        return this.#isPlainImport(name.text, imported);
      }
      const { by, defaults } = takenOf(declared);
      const given = isParameterDeclaration(by) ? (this.#againOf(declared) ?? []) : [];
      return (
        (isParameterDeclaration(by) || this.#isPlainDeclaration(by, name.text, scope)) &&
        [...defaults, ...given].every((each) => this.isPlain(each))
      );
    });
  }

  /**
   * Whether `local`, a name the module imports as `imported`, is: an apart module's, what a builder
   * made, or a package's but a builder's, a driver's and `cache`'s own, which are called by name alone.
   */
  #isPlainImport(local: string, imported: Imported): boolean {
    const reaches = this.#reading.reaches(imported.specifier);
    return reaches === undefined
      ? this.#ofImport(local, imported) === 'package'
      : reaches === 'neither' || this.#reading.built(local);
  }

  /**
   * Whether `node`, which declares `name` in `scope`, gives it what is plain: a constant, of the top
   * level — none of the database — or of a function; a loop's, an element of what it goes over; or an
   * `enum` of the top level.
   */
  #isPlainDeclaration(node: Node, name: string, scope: Node): boolean {
    const isTop = isSourceFile(scope);
    if (!isVariableDeclaration(node)) {
      return isTop && isEnumDeclaration(node) && !this.#hasNamespace && isLiteralEnum(node);
    }
    const loop = node.parent.parent;
    if (isForOfStatement(loop)) {
      return constantOf(node) && this.isPlain(loop.expression);
    }
    return (
      constantOf(node) &&
      (isTop ? !this.#reading.handles.has(name) : functionOf(node) !== undefined) &&
      this.isPlain(node.initializer)
    );
  }

  /** Whether `call`, which calls what is `plain` or is not, answers what is. */
  #givesPlain(call: Called, plain: boolean): boolean {
    const own = this.ownCalled(call);
    if (own !== undefined) {
      return this.#answersPlain(own);
    }
    const whose = this.whoseIs(calleeOf(call));
    if (whose === 'builder') {
      return this.isMaking(call);
    }
    if (whose === 'driver') {
      return false;
    }
    const isPackages = whose === 'package';
    if (whose === undefined || (isPackages && !plain)) {
      return plain;
    }
    return handedTo(call).every((each) => this.#isHarmless(each, isPackages));
  }

  /**
   * Whether what a package's call answers, handed `value`, runs nothing that counts, as it may call
   * a function it was handed, `refine(isSlug)`: one that runs nothing that counts and answers what is
   * plain; a list or an object of such; and, of `schemas`, a name of a module that reaches a builder
   * alone, `followDrizzle(schema)`.
   */
  #isHarmless(value: Expression | undefined, schemas: boolean): boolean {
    if (value === undefined) {
      return false;
    }
    const inner = insideOf(value);
    const fn = isIdentifier(inner) ? this.#ownFunction(inner) : inner;
    if (fn !== undefined && isOwnFunction(fn)) {
      return this.#once(this.#harmless, fn, () => this.#answersPlain(fn) && !this.#counts(fn));
    }
    const held = heldIn(inner);
    if (held !== undefined) {
      return held.every((each) => this.#isHarmless(each, schemas));
    }
    const imported = isIdentifier(inner) ? importedBy(inner) : undefined;
    const reaches = imported === undefined ? imported : this.#reading.reaches(imported.specifier);
    return (schemas && reaches === 'builder') || this.isPlain(inner);
  }

  /** Whether all `fn` answers is plain: none of a generator's. */
  #answersPlain(fn: OwnFunction): boolean {
    return (
      !isGenerator(fn) &&
      this.#once(this.#answers, fn, () => answersOf(fn).every((each) => this.isPlain(each)))
    );
  }

  /** The function of the module's own top level `name` holds: none of a name given another again. */
  #ownFunction(name: Identifier): OwnFunction | undefined {
    const found = declarationOf(name);
    if (found === undefined || !isSourceFile(found.scope)) {
      return undefined;
    }
    const { parent } = found.declared;
    if (isFunctionDeclaration(parent)) {
      return this.#againOf(found.declared) === undefined ? parent : undefined;
    }
    const given = isVariableDeclaration(parent) ? givenTo(found.declared) : undefined;
    const held = given === undefined ? undefined : insideOf(given);
    return held !== undefined && isOwnFunction(held) ? held : undefined;
  }

  /** Whose import `local`, a name the module imports as `imported`, is. */
  #ofImport(local: string, { specifier }: Imported): Whose | undefined {
    if (isBuilder(specifier)) {
      return 'builder';
    }
    const reaches = this.#reading.reaches(specifier);
    if (reaches === undefined) {
      if (CACHES.has(specifier)) {
        return 'cache';
      }
      return isDriver(specifier) ? 'driver' : 'package';
    }
    return reaches !== 'neither' && this.#reading.built(local) ? 'builder' : undefined;
  }

  /**
   * Whether `value` is plain: text, a number, a pattern; a list or an object of such values; a member
   * of one; a global, but `require`; a name declared of one; and what a call answers that calls what
   * is plain. It is read down the calls it is made of in a loop, each once.
   */
  isPlain(value: Expression | undefined): boolean {
    const calls: Called[] = [];
    let at = value === undefined ? undefined : insideOf(value);
    while (at !== undefined && !this.#plain.has(at) && (isMember(at) || isCalled(at))) {
      if (isCalled(at)) {
        calls.push(at);
      }
      at = isMember(at) ? insideOf(at.expression) : calleeOf(at);
    }
    let plain = at !== undefined && (this.#plain.get(at) ?? this.#isPlainRoot(at));
    for (const call of calls.toReversed()) {
      plain = this.#givesPlain(call, plain);
      this.#plain.set(call, plain);
    }
    return plain;
  }

  /** The function of the module's own that `call` calls by its name, whose body runs then. */
  ownCalled(call: Called): OwnFunction | undefined {
    const callee = isCallExpression(call) ? calleeOf(call) : undefined;
    return callee !== undefined && isIdentifier(callee) ? this.#ownFunction(callee) : undefined;
  }

  /**
   * Whose import `value` is reached from, through the constants that hold one: none of no such, nor of
   * what a driver answered, a database, or `cache` of React's, which hands the function it keeps what it
   * is handed itself.
   */
  whoseIs(value: Expression): Whose | undefined {
    let at = rootOf(value);
    let answered = isAnswer(value);
    for (let deep = 0; isIdentifier(at) && deep < DEEPEST; deep += 1) {
      const imported = importedBy(at);
      if (imported !== undefined) {
        const whose = this.#ofImport(at.text, imported);
        return answered && (whose === 'cache' || whose === 'driver') ? undefined : whose;
      }
      const declared = declarationOf(at)?.declared;
      const given = declared === undefined ? undefined : givenTo(declared);
      if (given === undefined) {
        return undefined;
      }
      answered ||= isAnswer(given);
      at = rootOf(given);
    }
    return undefined;
  }

  /**
   * Whether `call`, reached from a builder's import, makes a part of a table or of a query: a call of
   * a builder's function, of a name that holds what one made, or of a method the lists know of such a
   * value. None of a `new`, which may make a query builder, nor of a method of one; nor of one that
   * calls what it is read of, or that may be a function of the application's: `todos.id.defaultFn()`.
   */
  isMaking(call: Called): boolean {
    if (isNewExpression(call)) {
      return false;
    }
    const callee = calleeOf(call);
    const method = memberName(callee);
    if (method === undefined) {
      return !isMember(callee);
    }
    let of = callee;
    while (isMember(of)) {
      of = insideOf(of.expression);
    }
    const root = rootOf(of);
    const imported = isIdentifier(root) ? importedBy(root) : undefined;
    if (imported !== undefined && isBuilder(imported.specifier)) {
      return (of === root || this.isPlain(of)) && !INVOKING.has(method);
    }
    return makerOf(call) !== undefined || chainBase(call) !== insideOf(call) || ANSWERS.has(method);
  }
}
