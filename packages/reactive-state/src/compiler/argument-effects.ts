import {
  type BindingName,
  type ClassLikeDeclaration,
  type ConstructorDeclaration,
  type Expression,
  isArrayLiteralExpression,
  isBindingElement,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isClassStaticBlockDeclaration,
  isComputedPropertyName,
  isConstructorDeclaration,
  isDecorator,
  isFunctionDeclaration,
  isFunctionExpression,
  isArrayBindingPattern,
  isBinaryExpression,
  isObjectBindingPattern,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isIdentifier,
  isMethodDeclaration,
  isNewExpression,
  isOmittedExpression,
  isPropertyDeclaration,
  isSpreadElement,
  isJsxSpreadAttribute,
  isSpreadAssignment,
  isPropertyAccessExpression,
  isElementAccessExpression,
  isTaggedTemplateExpression,
  isVariableDeclaration,
  type Node,
  type ObjectLiteralExpression,
  type ParameterDeclaration,
  SyntaxKind,
} from 'typescript/ast';

import { type Answering, isAnswering } from './answers.ts';
import { allWrittenTargets, localArrayCall, localWrite } from './argument-local-arrays.ts';
import {
  type CalleeLookup,
  classifyNativeInvocation,
  type NativeInvocation,
  tagArguments,
} from './argument-native-calls.ts';
import { implicitOperandMayInvoke, wellKnownCoercionKey } from './binary-coercions.ts';
import { unwrapped } from './bounded.ts';
import { BUILT_INS, PLATFORM_ALIKE } from './built-ins.ts';
import { globalPathOf } from './code-globals.ts';
import { writtenArrayKey } from './framed-array-functions.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedQuietSource, framedQuietData } from './framed-native-evaluation.ts';
import { forEachDecorator, forEachHeaderNode, isDeferredMember } from './statement-call-scopes.ts';
import { writtenBy } from './written.ts';

interface Execution {
  readonly root: Node;
  readonly fn: Node | undefined;
  readonly trail: ReadonlySet<Node>;
  readonly calleeOf: CalleeLookup;
  readonly checksReads: boolean;
}
type Callable = Answering | ConstructorDeclaration;
const DEFINED: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.ArrayLiteralExpression,
  SyntaxKind.ArrowFunction,
  SyntaxKind.BigIntLiteral,
  SyntaxKind.ClassExpression,
  SyntaxKind.FalseKeyword,
  SyntaxKind.FunctionExpression,
  SyntaxKind.NewExpression,
  SyntaxKind.NoSubstitutionTemplateLiteral,
  SyntaxKind.NullKeyword,
  SyntaxKind.NumericLiteral,
  SyntaxKind.ObjectLiteralExpression,
  SyntaxKind.RegularExpressionLiteral,
  SyntaxKind.StringLiteral,
  SyntaxKind.TemplateExpression,
  SyntaxKind.TrueKeyword,
]);

/**
 * Executing an argument can invalidate values another argument selected before the callee runs. A
 * body is walked once however many calls reach it: a second visit finds what the first did, and a
 * recursion is still found, by the trail, before a body is taken for walked.
 */
export function argumentChanges(
  argument: Expression,
  calleeOf: CalleeLookup,
  checksReads = false,
): boolean {
  const pending: Execution[] = [
    { root: argument, fn: undefined, trail: new Set(), calleeOf, checksReads },
  ];
  const walked = new Set<Node>();
  for (let current = pending.pop(); current !== undefined; current = pending.pop()) {
    if (current.trail.has(current.root)) {
      return true;
    }
    if (walked.has(current.root)) {
      continue;
    }
    walked.add(current.root);
    const context = current;
    const trail = new Set([...current.trail, current.root]);
    const status = { changed: false };
    const visit = (node: Node): void => {
      if (status.changed) {
        return;
      }
      if (isDecorator(node)) {
        status.changed = true;
        return;
      }
      if (isClassDeclaration(node) || isClassExpression(node)) {
        definedClass(node, visit);
        return;
      }
      if (isDeferredMember(node)) {
        forEachHeaderNode(node, visit);
        return;
      }
      if (
        checksReads &&
        (opaqueOperandRead(node) || implicitOperandMayInvoke(node) || destructures(node))
      ) {
        status.changed = true;
        return;
      }
      status.changed = allWrittenTargets(node).some(
        (target) => !localWrite(target, node, context.fn),
      );
      if (!status.changed && invoked(node)) {
        const written = writtenBy(node);
        const local = written !== undefined && localArrayCall(node, written, context.fn);
        status.changed = !local && !queueInvocation(node, { ...context, trail }, pending);
      }
      if (!status.changed && !isAnswering(node)) {
        node.forEachChild(visit);
      }
    };
    visit(current.root);
    if (status.changed) {
      return true;
    }
  }
  return false;
}

/** Reading a known own data slot runs no getter between two constructor arguments. */
export function opaqueOperandRead(node: Node): boolean {
  if (isSpreadAssignment(node)) return true;
  if (isSpreadElement(node)) return !framedQuietSpread(node.expression);
  if (isJsxSpreadAttribute(node)) return !framedQuietData(node.expression);
  if (!isPropertyAccessExpression(node) && !isElementAccessExpression(node)) return false;
  if (wellKnownCoercionKey(node)) return false;
  const literal = framedQuietSource(node.expression, true);
  if (literal === undefined || !isObjectLiteralExpression(literal)) return true;
  return literalMemberRuns(literal, frameMemberName(node));
}

/** A declaration or an assignment that takes a value apart through a pattern reads from the value. */
function destructures(node: Node): boolean {
  if (isVariableDeclaration(node))
    return (
      !isIdentifier(node.name) &&
      node.initializer !== undefined &&
      patternRuns(node.name, node.initializer)
    );
  if (!isBinaryExpression(node) || node.operatorToken.kind !== SyntaxKind.EqualsToken) return false;
  const target = unwrapped(node.left);
  return (
    (isArrayLiteralExpression(target) || isObjectLiteralExpression(target)) &&
    patternRuns(target, node.right)
  );
}

/**
 * Reading a key of a written object runs code unless its last write of the key is plain data or a
 * method, which is read as a function and not called.
 */
function literalMemberRuns(literal: ObjectLiteralExpression, key: string | undefined): boolean {
  if (key === undefined) return true;
  for (const property of literal.properties.toReversed()) {
    if (isSpreadAssignment(property)) return true;
    const name = writtenArrayKey(property.name);
    if (name === undefined) return true;
    if (name === key)
      return (
        !isPropertyAssignment(property) &&
        !isShorthandPropertyAssignment(property) &&
        !isMethodDeclaration(property)
      );
  }
  return true;
}

/** Spreading a written array, or data with no iterator hook, runs no source code. */
function framedQuietSpread(expression: Expression): boolean {
  const source = framedQuietSource(expression, true);
  return (source !== undefined && isArrayLiteralExpression(source)) || framedQuietData(expression);
}

/** Calls, constructions and tags execute source code; a function merely passed as a value does not. */
function invoked(node: Node): node is NativeInvocation {
  return isCallExpression(node) || isNewExpression(node) || isTaggedTemplateExpression(node);
}

/** Source invocation roots and native call handling. */
function queueInvocation(
  node: NativeInvocation,
  current: Execution,
  pending: Execution[],
): boolean {
  const callee = current.calleeOf(isTaggedTemplateExpression(node) ? node.tag : node.expression);
  if (callee === undefined) {
    return false;
  }
  const path = globalPathOf(callee);
  if (path !== undefined && (BUILT_INS.has(path[0] ?? '') || PLATFORM_ALIKE.has(path[0] ?? ''))) {
    return queueNative(node, path, current, pending);
  }
  return queueSource(node, callee, current, pending);
}

/** Known globals with no synchronous hook, or whose callback body can be queued directly. */
function queueNative(
  node: NativeInvocation,
  path: readonly string[],
  current: Execution,
  pending: Execution[],
): boolean {
  const decision = classifyNativeInvocation(node, path, current.calleeOf);
  if (decision.kind === 'rejected') {
    return false;
  }
  if (decision.kind === 'callback') {
    if (!queueDefaults(decision.fn, [], current, pending)) return false;
    if (!generator(decision.fn)) {
      pending.push({ ...current, root: decision.body, fn: decision.fn });
    }
  }
  return true;
}

/** A known source function's immediate defaults, body and instance fields. */
function queueSource(
  node: NativeInvocation,
  callee: Node,
  current: Execution,
  pending: Execution[],
): boolean {
  const fn = isNewExpression(node) ? sourceConstructor(callee) : callee;
  if (isNewExpression(node) && (isClassDeclaration(callee) || isClassExpression(callee))) {
    queueFields(callee, current, pending);
    if (fn === undefined) {
      return callee.heritageClauses === undefined;
    }
  }
  if (fn === undefined || (!isAnswering(fn) && !isConstructorDeclaration(fn))) {
    return false;
  }
  const given = isTaggedTemplateExpression(node) ? tagArguments(node) : (node.arguments ?? []);
  if (!queueDefaults(fn, given, current, pending)) return false;
  // A generator's call only acquires its iterator, but what consumes it within the argument
  // (`Array.from(gen())`, `[...gen()]`, `new Set(gen())`) runs the body: it is walked as any body.
  if (fn.body !== undefined) {
    pending.push({ ...current, root: fn.body, fn });
  }
  return fn.body !== undefined;
}

/** Instance fields are evaluated for an actual construction rather than class definition. */
function queueFields(callee: ClassLikeDeclaration, current: Execution, pending: Execution[]): void {
  for (const member of callee.members) {
    if (isPropertyDeclaration(member) && member.initializer !== undefined && !isStatic(member)) {
      pending.push({ ...current, root: member.initializer, fn: callee });
    }
  }
}

/**
 * Omitted, undefined, spread-shifted or unproven actual values may execute a parameter default. A
 * walk that checks reads cannot follow a pattern that destructures what may hold a getter.
 */
function queueDefaults(
  fn: Callable,
  given: readonly Expression[],
  current: Execution,
  pending: Execution[],
): boolean {
  let index = 0;
  let shifted = false;
  for (const parameter of fn.parameters) {
    if (isIdentifier(parameter.name) && parameter.name.text === 'this') {
      continue;
    }
    const actual = given[index];
    shifted ||= actual !== undefined && isSpreadElement(actual);
    const defaulted = shifted || mayBeUndefined(actual, current.calleeOf);
    if (defaulted && parameter.initializer !== undefined) {
      pending.push({ ...current, root: parameter.initializer, fn });
    }
    if (!isIdentifier(parameter.name)) {
      if (current.checksReads && (shifted || destructuresOpaque(parameter, actual, defaulted)))
        return false;
      queuePattern(parameter.name, fn, current, pending);
    }
    index += 1;
  }
  return true;
}

/**
 * Destructuring reads properties, so an actual value, or the default it may select, whose selected
 * members are not plain data may run a getter.
 */
function destructuresOpaque(
  parameter: ParameterDeclaration,
  actual: Expression | undefined,
  defaulted: boolean,
): boolean {
  const values = defaulted ? [actual, parameter.initializer] : [actual];
  return values.some((value) => value !== undefined && patternRuns(parameter.name, value));
}

/**
 * Taking a value apart reads each selected member of an object, which may run a getter, and
 * iterates an array, which runs no code for a written array unless an element is itself taken apart.
 * Quiet data gives plain members, but a member it lacks takes its default, which may be taken apart.
 */
function patternRuns(pattern: Node, value: Expression): boolean {
  if (framedQuietData(value)) return nestedDefaultRuns(pattern);
  const source = framedQuietSource(value, true);
  if (source === undefined) return true;
  if (isArrayBindingPattern(pattern) || isArrayLiteralExpression(pattern))
    return (
      !isArrayLiteralExpression(source) ||
      !pattern.elements.every((element) => boundDirectly(element))
    );
  if (!isObjectLiteralExpression(source)) return true;
  if (isObjectBindingPattern(pattern))
    return pattern.elements.some((element) => boundMemberRuns(source, element));
  return (
    !isObjectLiteralExpression(pattern) ||
    pattern.properties.some((member) => boundMemberRuns(source, member))
  );
}

/** A nested pattern that takes apart its own default, which a member the value lacks selects. */
function nestedDefaultRuns(pattern: Node): boolean {
  if (!isObjectBindingPattern(pattern) && !isArrayBindingPattern(pattern)) return false;
  return pattern.elements.some((element) => {
    return (
      isBindingElement(element) &&
      element.initializer !== undefined &&
      element.name !== undefined &&
      !isIdentifier(element.name) &&
      patternRuns(element.name, element.initializer)
    );
  });
}

/**
 * Whether one member of an object pattern reads code from a written object: a rest copy, a nested
 * pattern and a key that cannot be resolved do, and so does a name that takes a getter, while a name
 * bound or assigned from a data property or a method does not.
 */
function boundMemberRuns(source: ObjectLiteralExpression, member: Node): boolean {
  if (isBindingElement(member))
    return (
      member.dotDotDotToken !== undefined ||
      member.name === undefined ||
      !isIdentifier(member.name) ||
      literalMemberRuns(source, frameMemberName(member))
    );
  if (isShorthandPropertyAssignment(member))
    return literalMemberRuns(source, writtenArrayKey(member.name));
  if (!isPropertyAssignment(member)) return true;
  const target = unwrapped(member.initializer);
  const assigned =
    isBinaryExpression(target) && target.operatorToken.kind === SyntaxKind.EqualsToken
      ? unwrapped(target.left)
      : target;
  return !isIdentifier(assigned) || literalMemberRuns(source, writtenArrayKey(member.name));
}

/** An array pattern's hole, or element that binds or assigns a name, whose value it never inspects. */
function boundDirectly(element: Node): boolean {
  if (isBindingElement(element)) return element.name === undefined || isIdentifier(element.name);
  return isIdentifier(element) || isOmittedExpression(element);
}

/** Binding-element defaults and computed keys inside a destructured parameter pattern. */
function queuePattern(
  root: BindingName,
  fn: Callable,
  current: Execution,
  pending: Execution[],
): void {
  const stack: BindingName[] = [root];
  for (let name = stack.pop(); name !== undefined; name = stack.pop()) {
    if (isIdentifier(name)) {
      continue;
    }
    for (const element of name.elements) {
      const nested = queuePatternElement(element, fn, current, pending);
      if (nested !== undefined) {
        stack.push(nested);
      }
    }
  }
}

/** Queues one binding element's computed key and default, returning any nested binding pattern. */
function queuePatternElement(
  element: Node,
  fn: Callable,
  current: Execution,
  pending: Execution[],
): BindingName | undefined {
  if (!isBindingElement(element)) {
    return undefined;
  }
  if (element.propertyName !== undefined && isComputedPropertyName(element.propertyName)) {
    pending.push({ ...current, root: element.propertyName, fn });
  }
  if (element.initializer !== undefined) {
    pending.push({ ...current, root: element.initializer, fn });
  }
  return element.name === undefined || isIdentifier(element.name) ? undefined : element.name;
}

/** A source-proven present value skips a default; other actuals retain its possible effects. */
function mayBeUndefined(value: Expression | undefined, calleeOf: CalleeLookup): boolean {
  const held = value === undefined ? undefined : calleeOf(value);
  return (
    held === undefined ||
    (!DEFINED.has(held.kind) && !isAnswering(held) && !isClassDeclaration(held))
  );
}

/** A source constructor or an ordinary function called with new. */
function sourceConstructor(node: Node): Node | undefined {
  return isClassDeclaration(node) || isClassExpression(node)
    ? node.members.find((member) => isConstructorDeclaration(member) && member.body !== undefined)
    : node;
}

/** A native's generator callback is called, not consumed: its parameters run, its body does not. */
function generator(node: Node): boolean {
  return (
    (isFunctionDeclaration(node) || isFunctionExpression(node) || isMethodDeclaration(node)) &&
    node.asteriskToken !== undefined
  );
}

/**
 * Class definition applies decorators and evaluates names and static members while deferring
 * instance bodies. A decorator is source code the compile does not follow, so it counts as a change.
 */
function definedClass(node: ClassLikeDeclaration, visit: (node: Node) => void): void {
  evaluatedBases(node, visit);
  forEachDecorator(node.modifiers, visit);
  for (const member of node.members) {
    if (isDeferredMember(member)) forEachHeaderNode(member, visit);
    else if (isPropertyDeclaration(member)) {
      forEachDecorator(member.modifiers, visit);
      if (isComputedPropertyName(member.name)) visit(member.name);
    }
    if (isPropertyDeclaration(member) && member.initializer !== undefined && isStatic(member)) {
      visit(member.initializer);
    } else if (isClassStaticBlockDeclaration(member)) {
      visit(member.body);
    }
  }
}

/** Defining an extends expression executes its source but no type-only heritage. */
function evaluatedBases(node: ClassLikeDeclaration, visit: (node: Node) => void): void {
  const clauses = node.heritageClauses;
  if (clauses === undefined) {
    return;
  }
  for (const clause of clauses) {
    if (clause.token === SyntaxKind.ExtendsKeyword) {
      for (const base of clause.types) {
        if ('expression' in base) {
          visit(base.expression);
        }
      }
    }
  }
}

/** A property initialized once at class definition, rather than for each instance. */
function isStatic(node: Node & { readonly modifiers?: readonly Node[] }): boolean {
  return node.modifiers?.some((modifier) => modifier.kind === SyntaxKind.StaticKeyword) === true;
}
