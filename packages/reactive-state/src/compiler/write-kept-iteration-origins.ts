import {
  type CallExpression,
  type Expression,
  type ForOfStatement,
  type FunctionDeclaration,
  type Identifier,
  isArrayLiteralExpression,
  isArrowFunction,
  isAsExpression,
  isCallExpression,
  isCatchClause,
  isElementAccessExpression,
  isExpression,
  isForInStatement,
  isForOfStatement,
  isFunctionDeclaration,
  isFunctionExpression,
  isIdentifier,
  isMethodDeclaration,
  isNewExpression,
  isNonNullExpression,
  isObjectLiteralExpression,
  isParameterDeclaration,
  isParenthesizedExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isSatisfiesExpression,
  isShorthandPropertyAssignment,
  isSourceFile,
  isSpreadElement,
  isTypeAssertion,
  isVariableDeclaration,
  isVariableDeclarationList,
  type NewExpression,
  type Node,
  type ParameterDeclaration,
  type SourceFile,
  type VariableDeclaration,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { constructionOf } from './constructions.ts';
import { functionSources } from './cross-functions.ts';
import { bindingIdentifiers } from './scope.ts';
import {
  awaitedContext,
  elementContext,
  type returnedContext,
  shiftedContext,
} from './write-call-returns.ts';
import { declaringOf } from './write-declarations.ts';
import type { HeldImport } from './write-import-origins.ts';

/**
 * What a name holds of what a construction handed where the code gives it an element or an
 * argument the reader of a value does not follow: a name a `for … of` gives each element of what it
 * iterates — declared in its head, or declared before and assigned there — holds what those elements
 * hold: a member of an instance, or what a call of a member answers, a generator's yield among it,
 * of a `for await` each awaited, an async generator's among them;
 * and a parameter of a function handed to a call of a member of an instance, or to a construction —
 * written where it is handed, within an object or an array handed there, or by the name it is
 * declared by — holds whatever the instance keeps, as the member may hand the function any of it.
 * Of what these hold, only what a construction handed (`kept`) is taken, as of a call of a member
 * (`write-member-call-origins.ts`); what another module holds is followed there for that alone.
 * Other iteration and other callbacks keep what the reader of a value finds of them.
 */
type Scene = Map<Node, Set<string>> & Parameters<typeof returnedContext>[0];
type Hold = (value: Expression, path: readonly string[], scene: Scene) => readonly HeldImport[];
type Handing = CallExpression | NewExpression;

/** The key a `for … of`'s variable is followed by, once along a follow. */
const LOOP = 'for-of';

/** Each function's calls and constructions it is handed to, read once. */
const HANDED = new WeakMap<Node, readonly Handing[]>();

/** Each module's names handed to a call or a construction, by their text. */
const NAMES = new WeakMap<SourceFile, ReadonlyMap<string, readonly Identifier[]>>();

/** Each module's `for … of` statements whose head assigns names declared before, read once. */
const ASSIGNING = new WeakMap<SourceFile, readonly ForOfStatement[]>();

/**
 * Of `origins`, each read past itself — its elements — what a construction handed; what another
 * module holds, to be followed there for that alone, its elements too.
 */
function keptOf(origins: readonly HeldImport[]): readonly HeldImport[] {
  return origins.flatMap((each): readonly HeldImport[] => {
    if (each.kept === true || each.memberCall === true) return [{ ...each, fromCall: true }];
    if (each.local === true) return [];
    return [{ ...each, memberCall: true, fromCall: true, returnedElements: true }];
  });
}

/**
 * What iterating `loop`'s iterable gives each pass, of what a construction handed: of a
 * `for await`, each value awaited — an async generator's yields among them (`yieldedAnswers`).
 */
function heldByIterated(loop: ForOfStatement, scene: Scene, held: Hold): readonly HeldImport[] {
  const elements = elementContext(shiftedContext(scene, Infinity), true);
  const passes = loop.awaitModifier === undefined ? elements : awaitedContext(elements, [0]);
  return keptOf(held(loop.expression, [], passes));
}

/** `node` with the parentheses and casts written around it. */
function outermost(node: Node): Node {
  let at = node;
  while (
    isParenthesizedExpression(at.parent) ||
    isAsExpression(at.parent) ||
    isSatisfiesExpression(at.parent) ||
    isNonNullExpression(at.parent) ||
    isTypeAssertion(at.parent)
  )
    at = at.parent;
  return at;
}

/** `node` with what holds it as a part written around it: casts, an object, an array. */
function heldWithin(node: Node): Node {
  let at = outermost(node);
  while (
    isPropertyAssignment(at.parent) ||
    isShorthandPropertyAssignment(at.parent) ||
    isSpreadElement(at.parent) ||
    isObjectLiteralExpression(at.parent) ||
    isArrayLiteralExpression(at.parent)
  )
    at = outermost(at.parent);
  return at;
}

/** The call or the construction `node` is handed to, as an argument or within one. */
function argumentOf(node: Node): Handing | undefined {
  const value = heldWithin(node);
  const { parent } = value;
  return (isCallExpression(parent) || isNewExpression(parent)) &&
    (parent.arguments ?? []).some((each) => each === value)
    ? parent
    : undefined;
}

/** The declaration whose name a function is given: its own, or the variable it initializes. */
function namedBy(fn: Node): FunctionDeclaration | VariableDeclaration | undefined {
  if (isFunctionDeclaration(fn)) return fn.name === undefined ? undefined : fn;
  const value = outermost(fn);
  return isVariableDeclaration(value.parent) &&
    isExpression(value) &&
    value.parent.initializer === value
    ? value.parent
    : undefined;
}

/** The names of `sourceFile` handed to a call or a construction, by their text: read once. */
function handedNames(sourceFile: SourceFile): ReadonlyMap<string, readonly Identifier[]> {
  const known = NAMES.get(sourceFile);
  if (known !== undefined) return known;
  const found = new Map<string, Identifier[]>();
  const visit = (node: Node): void => {
    if (isIdentifier(node) && argumentOf(node) !== undefined)
      found.set(node.text, [...(found.get(node.text) ?? []), node]);
    node.forEachChild(visit);
  };
  visit(sourceFile);
  NAMES.set(sourceFile, found);
  return found;
}

/** The calls and constructions where the name `declaration` gives a function is handed. */
function handedByName(declaration: FunctionDeclaration | VariableDeclaration): readonly Handing[] {
  const { name } = declaration;
  if (name === undefined || !isIdentifier(name)) return [];
  return (handedNames(declaration.getSourceFile()).get(name.text) ?? []).flatMap((each) => {
    const declared = declaringOf(each);
    const handing = argumentOf(each);
    return handing !== undefined && (declared?.variable ?? declared?.own) === declaration
      ? [handing]
      : [];
  });
}

/** The calls and constructions `fn` is handed to: where it is written, or by the name it is given. */
function handedTo(fn: Node): readonly Handing[] {
  const known = HANDED.get(fn);
  if (known !== undefined) return known;
  const direct = argumentOf(fn);
  const declaration = namedBy(fn);
  const found = [
    ...(direct === undefined ? [] : [direct]),
    ...(declaration === undefined ? [] : handedByName(declaration)),
  ];
  HANDED.set(fn, found);
  return found;
}

/**
 * What a call or a construction may hand a function it is given of what a construction handed: the
 * instance a construction makes, or the receiver of a member the code resolves to no function.
 */
function receiverOf(handing: Handing): Expression | undefined {
  if (isNewExpression(handing) || constructionOf(handing) !== undefined) return handing;
  const callee = unwrapped(handing.expression);
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return undefined;
  return functionSources(callee).functions.length > 0 ? undefined : callee.expression;
}

/** Whether `declaration` binds the name `name` reads. */
function binds(declaration: VariableDeclaration, name: Identifier): boolean {
  return bindingIdentifiers(declaration.name).some((each) => each.text === name.text);
}

/**
 * Of a node that gives each pass a name of its own, the variable a `for … of` declares that `name`
 * reads; `null` where it is a `for … in`'s or a `catch`'s, which holds nothing kept; none where `at`
 * declares no such name.
 */
function passVariable(at: Node, name: Identifier): VariableDeclaration | null | undefined {
  if (isCatchClause(at)) {
    const caught = at.variableDeclaration;
    return caught !== undefined && binds(caught, name) ? null : undefined;
  }
  if (!isForOfStatement(at) && !isForInStatement(at)) return undefined;
  const head = at.initializer;
  const declared = isVariableDeclarationList(head)
    ? head.declarations.find((each) => binds(each, name))
    : undefined;
  if (declared === undefined) return undefined;
  return isForOfStatement(at) ? declared : null;
}

/** The variable a `for … of` declares that `name` reads, where the nearest declaration of it is one. */
function loopVariableOf(name: Identifier): VariableDeclaration | undefined {
  for (let at: Node = name.parent; !isSourceFile(at); at = at.parent) {
    const declared = passVariable(at, name);
    if (declared !== undefined) return declared ?? undefined;
  }
  return undefined;
}

/** The `for … of` statements of `sourceFile` whose head assigns names declared before it. */
function assigningLoops(sourceFile: SourceFile): readonly ForOfStatement[] {
  const known = ASSIGNING.get(sourceFile);
  if (known !== undefined) return known;
  const found: ForOfStatement[] = [];
  const visit = (node: Node): void => {
    if (isForOfStatement(node) && !isVariableDeclarationList(node.initializer)) found.push(node);
    node.forEachChild(visit);
  };
  visit(sourceFile);
  ASSIGNING.set(sourceFile, found);
  return found;
}

/** Whether the head of `loop` assigns the name `declaration` binds as `name`. */
function assignsName(
  loop: ForOfStatement,
  declaration: VariableDeclaration,
  name: string,
): boolean {
  let found = false;
  const visit = (node: Node): void => {
    if (isIdentifier(node) && node.text === name && declaringOf(node)?.variable === declaration)
      found = true;
    else node.forEachChild(visit);
  };
  visit(loop.initializer);
  return found;
}

/** What a parameter of a function handed to a member of an instance, or a construction, holds. */
function heldByCallbackParameter(
  parameter: ParameterDeclaration,
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  const fn = parameter.parent;
  const handed =
    isArrowFunction(fn) ||
    isFunctionExpression(fn) ||
    isFunctionDeclaration(fn) ||
    (isMethodDeclaration(fn) && isObjectLiteralExpression(fn.parent));
  if (!handed) return [];
  const context = elementContext(shiftedContext(scene, Infinity), true);
  return handedTo(fn).flatMap((handing) => {
    const receiver = receiverOf(handing);
    return receiver === undefined ? [] : keptOf(held(receiver, [], context));
  });
}

/**
 * What the name `name`, which no declaration the reader of a value follows gives a value, holds of
 * what a construction handed, whole, where a `for … of` declares it: each element of what it
 * iterates. Read once along a follow.
 */
export function heldByKeptLoop(name: Identifier, scene: Scene, held: Hold): readonly HeldImport[] {
  const declaration = loopVariableOf(name);
  if (declaration === undefined) return [];
  const followed = scene.get(declaration) ?? new Set<string>();
  if (followed.has(LOOP)) return [];
  followed.add(LOOP);
  scene.set(declaration, followed);
  const loop = declaration.parent.parent;
  return isForOfStatement(loop) ? heldByIterated(loop, scene, held) : [];
}

/**
 * What `declaration` holds of what a construction handed, whole, as `name`: where it is a parameter
 * of a function handed to a member of an instance, or to a construction; or a variable a `for … of`
 * assigns each element of what it iterates.
 */
export function heldByKeptPasses(
  declaration: VariableDeclaration | ParameterDeclaration | FunctionDeclaration,
  name: string,
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  if (isParameterDeclaration(declaration)) return heldByCallbackParameter(declaration, scene, held);
  if (!isVariableDeclaration(declaration)) return [];
  return assigningLoops(declaration.getSourceFile())
    .filter((loop) => assignsName(loop, declaration, name))
    .flatMap((loop) => heldByIterated(loop, scene, held));
}
