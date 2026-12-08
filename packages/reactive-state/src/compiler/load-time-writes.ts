import {
  type ArrowFunction,
  type Block,
  type CallExpression,
  type Expression,
  type FunctionDeclaration,
  type FunctionExpression,
  type Identifier,
  isArrayLiteralExpression,
  isArrowFunction,
  isBinaryExpression,
  isCallExpression,
  isCatchClause,
  isClassDeclaration,
  isClassExpression,
  isElementAccessExpression,
  isForInStatement,
  isForOfStatement,
  isFunctionDeclaration,
  isFunctionExpression,
  isIdentifier,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isReturnStatement,
  isTaggedTemplateExpression,
  isTemplateExpression,
  isVariableDeclaration,
  isVariableStatement,
  isYieldExpression,
  type NewExpression,
  type Node,
  type TaggedTemplateExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { bindingIdentifiers } from './scope.ts';
import { isConstant } from './statements.ts';
import { CALLING } from './throw-callback-methods.ts';
import { methodOf, writtenBy } from './written.ts';

/**
 * What code writes into, by the name it writes through, as what a module runs as it loads is read
 * (`load-time-calls.ts`): the name a write is of, past the members it reads; what it writes; and,
 * of a function the walk reads the body of, the names it declares — its parameters, the names it
 * declares of what another holds — and what its body writes into each, a parameter assigned again
 * among them.
 */

/** A call, a `new`, or a tagged template, which calls its tag. */
export type Called = CallExpression | NewExpression | TaggedTemplateExpression;

/** What `call` is handed: its arguments, or the values its template substitutes. */
export function argumentsOf(call: Called): readonly Expression[] {
  if (!isTaggedTemplateExpression(call)) {
    return call.arguments ?? [];
  }
  const { template } = call;
  return isTemplateExpression(template)
    ? template.templateSpans.map((each) => each.expression)
    : [];
}

/** The methods of text that call the function they are handed, of each match. */
const REPLACING: ReadonlySet<string> = new Set(['replace', 'replaceAll']);

/**
 * Whether `call` is of a method of the language's that calls the function it is handed as it runs,
 * by its name: `map`, `forEach`, `filter`, `sort` and their kin, of an array, and of a `Map`, a
 * `Set` or an iterator by the same names (`CALLING`); `replace` and `replaceAll`, of text. Of what
 * a builder's call answers it is the language's too — an array or a name Drizzle answers,
 * `getTableConfig(projects).columns` — where a builder's own methods that take a function,
 * `$defaultFn`, `references`, `mapWith`, keep it for later, and none is named so.
 */
export function callsHanded(call: Called): boolean {
  const method = isCallExpression(call) ? methodOf(call) : undefined;
  return method !== undefined && (CALLING.has(method) || REPLACING.has(method));
}

/**
 * What the `return`s and `yield`s of `body` that are its own answer, none of a function within it:
 * none, of `return;`.
 */
export function returnsOf(body: Block): readonly (Expression | undefined)[] {
  const found: (Expression | undefined)[] = [];
  const pending: Node[] = [body];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isReturnStatement(node)) {
      found.push(node.expression);
    } else if (!isWalked(node) && !isClassDeclaration(node) && !isClassExpression(node)) {
      if (isYieldExpression(node)) {
        found.push(node.expression);
      }
      node.forEachChild((child) => {
        pending.push(child);
      });
    }
  }
  return found;
}

/**
 * What `node` writes into (`writtenBy`), but of a call of a name `imported` tells the file
 * imports: such a call is no method, no global's function and no name bound of one, so it writes
 * into nothing `writtenBy` reads — and asking it would search the file for the name's declaration.
 */
export function writtenOf(node: Node, imported: (name: Identifier) => boolean): Node | undefined {
  if (isCallExpression(node)) {
    const callee = unwrapped(node.expression);
    if (isIdentifier(callee) && imported(callee)) {
      return undefined;
    }
  }
  return writtenBy(node);
}

/** A function the walk reads the body of: written in place, or declared. */
export type Walked = ArrowFunction | FunctionDeclaration | FunctionExpression;

/** Whether `node` is a function the walk may read the body of. */
export function isWalked(node: Node): node is Walked {
  return isArrowFunction(node) || isFunctionExpression(node) || isFunctionDeclaration(node);
}

/** The name `target`, what a write writes into, is of, past the members read of it. */
export function writtenName(target: Node): Identifier | undefined {
  let at = target;
  while (isPropertyAccessExpression(at) || isElementAccessExpression(at)) {
    at = unwrapped(at.expression);
  }
  return isIdentifier(at) ? at : undefined;
}

/** What `node`, which writes into `target`, writes there: what it assigns, or hands the call. */
export function writtenValues(node: Node, target: Node): readonly Expression[] {
  if (isBinaryExpression(node)) {
    return [node.right];
  }
  if (isCallExpression(node)) {
    return node.arguments.filter((each) => unwrapped(each) !== target);
  }
  return isForOfStatement(node) || isForInStatement(node) ? [node.expression] : [];
}

/** The names a walked function declares, as its frame is made of them (`frameOf`). */
export interface Locals {
  /** Its parameters' names. */
  readonly parameters: ReadonlySet<string>;
  /**
   * What each name it declares of what another name holds is of: `all` of
   * `const inner = all.inner`; of a loop's head or a `catch`'s, nothing the code tells
   * (`undefined`).
   */
  readonly holders: ReadonlyMap<string, string | undefined>;
  /**
   * What each name it declares of a value of its own is declared of: a constant's initializer, or
   * the declaration of a function or a class, as a write into it is read (`isMadeHere`) — none of a
   * `let` or a `var`, which may be assigned again.
   */
  readonly sources: ReadonlyMap<string, Node>;
  /**
   * What its body, a function within it among it, writes into each name it declares, by the name
   * that one holds at the last, `all` of `inner.client = orm`; and what it writes into a parameter,
   * through a name that holds it among them, or assigns it again, `factory` of
   * `factory ??= () => …`.
   */
  readonly writes: ReadonlyMap<string, readonly Expression[]>;
  /**
   * Its parameters an assignment takes a value apart into, `make` of `[make] = pair` and of
   * `({ make = load } = options)`: what each holds then, the code does not tell.
   */
  readonly taken: ReadonlySet<string>;
}

/** Whether `node` is a scope of its own within a function: a function, or a class. */
function isOwnScope(node: Node): boolean {
  return isWalked(node) || isClassDeclaration(node) || isClassExpression(node);
}

/** Adds to `declared`, `holders` and `sources` what `node`, of `fn`'s own scope, declares. */
function declaredBy(
  node: Node,
  declared: Set<string>,
  { holders, sources }: { holders: Map<string, string | undefined>; sources: Map<string, Node> },
): void {
  if (isVariableDeclaration(node)) {
    const statement = node.parent.parent;
    const unknown =
      isForOfStatement(statement) || isForInStatement(statement) || isCatchClause(node.parent);
    const held =
      unknown || node.initializer === undefined
        ? undefined
        : writtenName(unwrapped(node.initializer));
    for (const name of bindingIdentifiers(node.name)) {
      declared.add(name.text);
      if (unknown || held !== undefined) {
        holders.set(name.text, held?.text);
      }
    }
    // A `let` or a `var` may be assigned again: only a `const` tells what the name holds.
    if (
      !unknown &&
      isIdentifier(node.name) &&
      node.initializer !== undefined &&
      isVariableStatement(statement) &&
      isConstant(statement, statement.getSourceFile())
    ) {
      sources.set(node.name.text, node.initializer);
    }
  } else if ((isFunctionDeclaration(node) || isClassDeclaration(node)) && node.name !== undefined) {
    declared.add(node.name.text);
    sources.set(node.name.text, node);
  }
}

/**
 * The name `name` holds at the last, down `holders`, of the names `declared` — a parameter ends the
 * chain: `p` of `const q = p; q.run = load`, which writes into what `p` holds.
 */
function lastHolder(
  name: string,
  { declared, holders, parameters }: Pick<Declared, 'declared' | 'holders' | 'parameters'>,
): string {
  const seen = new Set<string>();
  let last = name;
  for (let held = holders.get(last); held !== undefined && !seen.has(held);) {
    if (parameters.has(held)) {
      return held;
    }
    if (!declared.has(held)) {
      break;
    }
    seen.add(last);
    last = held;
    held = holders.get(last);
  }
  return last;
}

/** What a walked function declares, as what its body writes is read (`writesIn`). */
interface Declared extends Pick<Locals, 'holders' | 'parameters'> {
  /** The names its body declares. */
  readonly declared: ReadonlySet<string>;
  /** Whether a name is one the file imports (`writtenOf`). */
  readonly imported: (name: Identifier) => boolean;
}

/**
 * The name a write rooted at `name` is noted under: a parameter's own; of a name the body
 * declares, the name it holds at the last (`lastHolder`), a parameter it holds among them.
 */
function notedUnder(name: string, of: Declared): string | undefined {
  if (of.parameters.has(name)) {
    return name;
  }
  return of.declared.has(name) ? lastHolder(name, of) : undefined;
}

/** Adds to `taken` each of `parameters` that `target`, a pattern an assignment assigns, names. */
function takenBy(target: Node, parameters: ReadonlySet<string>, taken: Set<string>): void {
  if (!isArrayLiteralExpression(target) && !isObjectLiteralExpression(target)) {
    return;
  }
  const pending: Node[] = [target];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isIdentifier(node) && parameters.has(node.text)) {
      taken.add(node.text);
    }
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
}

/**
 * What `body` writes into each name `of` declares or takes (`notedUnder`), a function within it
 * among it; and the parameters an assignment takes a value apart into (`takenBy`).
 */
function writesIn(body: Node, of: Declared): Pick<Locals, 'taken' | 'writes'> {
  const writes = new Map<string, Expression[]>();
  const taken = new Set<string>();
  const all: Node[] = [body];
  for (let node = all.pop(); node !== undefined; node = all.pop()) {
    const target = writtenOf(node, of.imported);
    const name = target === undefined ? undefined : writtenName(target);
    const noted = name === undefined ? undefined : notedUnder(name.text, of);
    if (target !== undefined && noted !== undefined) {
      const into = writes.get(noted) ?? [];
      into.push(...writtenValues(node, target));
      writes.set(noted, into);
    }
    if (target !== undefined) {
      takenBy(target, of.parameters, taken);
    }
    node.forEachChild((child) => {
      all.push(child);
    });
  }
  return { taken, writes };
}

/** What `fn` declares and writes into (`Locals`). */
export function localsOf(fn: Walked, imported: (name: Identifier) => boolean): Locals {
  const parameters = new Set<string>();
  for (const parameter of fn.parameters) {
    for (const name of bindingIdentifiers(parameter.name)) {
      parameters.add(name.text);
    }
  }
  const declared = new Set<string>();
  const holders = new Map<string, string | undefined>();
  const sources = new Map<string, Node>();
  const { body } = fn;
  if (body === undefined) {
    return { holders, parameters, sources, taken: new Set(), writes: new Map() };
  }
  const own: Node[] = [body];
  for (let node = own.pop(); node !== undefined; node = own.pop()) {
    declaredBy(node, declared, { holders, sources });
    if (!isOwnScope(node)) {
      node.forEachChild((child) => {
        own.push(child);
      });
    }
  }
  return {
    holders,
    parameters,
    sources,
    ...writesIn(body, { declared, holders, imported, parameters }),
  };
}
