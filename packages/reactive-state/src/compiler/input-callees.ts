import {
  type BindingElement,
  type CallExpression,
  type ClassDeclaration,
  type Expression,
  type FunctionDeclaration,
  type Identifier,
  isArrayBindingPattern,
  isArrayLiteralExpression,
  isBindingElement,
  isCallExpression,
  isClassDeclaration,
  isElementAccessExpression,
  isFunctionDeclaration,
  isGetAccessorDeclaration,
  isIdentifier,
  isMethodDeclaration,
  isNoSubstitutionTemplateLiteral,
  isObjectBindingPattern,
  isObjectLiteralExpression,
  isOmittedExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isSetAccessorDeclaration,
  isShorthandPropertyAssignment,
  isSourceFile,
  isSpreadAssignment,
  isSpreadElement,
  isStringLiteral,
  isVariableDeclaration,
  type MethodDeclaration,
  type NewExpression,
  type Node,
  type ObjectLiteralExpression,
  type SourceFile,
  SyntaxKind,
} from 'typescript/ast';

import { isAnswering } from './answers.ts';
import { argumentChanges } from './argument-effects.ts';
import { unwrapped } from './bounded.ts';
import { calleeUncertain } from './callee-evaluation.ts';
import { globalPathOf } from './code-globals.ts';
import { frameDeclarationOf } from './framed-bindings.ts';
import { unchangedArgumentList } from './framed-keys.ts';
import { constantOrigin } from './framed-sources.ts';
import { declarationOf } from './framed.ts';
import {
  bindingElementSteps,
  bindingStepKey,
  declaredBindingTarget,
  isConstVariable,
} from './function-assignment-patterns.ts';
import { rootOf, targetsOf } from './kept-code.ts';
import { writtenBy } from './written.ts';

/** Source call targets and their actual arguments, for metadata dependence on input writes. */

/** A constant's initializer, excluding mutable bindings and destructuring projections. */
export function metadataInitializer(name: Identifier): Expression | undefined {
  const declared = declarationOf(name);
  if (declared === undefined || !isVariableDeclaration(declared) || !isIdentifier(declared.name)) {
    return undefined;
  }
  let file: Node = declared;
  while (!isSourceFile(file)) {
    file = file.parent;
  }
  return /^const\s/u.test(declared.parent.getText(file)) ? declared.initializer : undefined;
}

type CalleeMode = 'direct' | 'captures';
type CapturedValue = Expression | MethodDeclaration;

/** A source callee or a global reference, followed through constant aliases. */
export function metadataCallee(node: Expression, mode: CalleeMode = 'direct'): Node | undefined {
  return calleeOf(node, new Set(), mode);
}

/** A lexical target or literal own member, without executing a getter. */
function calleeOf(
  node: Expression,
  seen: ReadonlySet<Expression>,
  mode: CalleeMode = 'direct',
): Node | undefined {
  let value = unwrapped(node);
  const trail = new Set(seen);
  while (!trail.has(value)) {
    trail.add(value);
    if (!isIdentifier(value)) {
      return memberValue(value, trail, mode);
    }
    const declared = mode === 'captures' ? frameDeclarationOf(value) : declarationOf(value);
    if (isCallableDeclaration(declared)) {
      return declarationWritten(declared) ? undefined : declared;
    }
    const initializer =
      mode === 'captures' ? capturedInitializer(value, declared) : metadataInitializer(value);
    if (initializer === undefined || isMethodDeclaration(initializer)) return initializer ?? value;
    value = unwrapped(initializer);
  }
  return undefined;
}

function isCallableDeclaration(
  node: Node | undefined,
): node is FunctionDeclaration | ClassDeclaration {
  return node !== undefined && (isFunctionDeclaration(node) || isClassDeclaration(node));
}

/** An immutable binding captures a literal member at the binding site, before later holder writes. */
function capturedInitializer(
  name: Identifier,
  declared: Node | undefined,
): CapturedValue | undefined {
  if (
    declared === undefined ||
    !isVariableDeclaration(declared) ||
    !isConstVariable(declared) ||
    declared.initializer === undefined
  )
    return undefined;
  const { initializer } = declared;
  if (isIdentifier(declared.name)) return initializer;
  const binding = declaredBindingTarget(name, declared);
  if (!isIdentifier(binding)) return undefined;
  const holder = constantOrigin(initializer);
  if (
    holder === undefined ||
    (holder !== unwrapped(initializer) && calleeUncertain(holder, initializer))
  )
    return undefined;
  let selected: CapturedValue | undefined = holder;
  for (const step of bindingElementSteps(binding)) {
    if (selected === undefined || isMethodDeclaration(selected)) return undefined;
    selected = capturedMember(unwrapped(selected), step);
  }
  return selected;
}

/** Earlier pattern entries must not run application code before the capture. */
function capturedMember(value: Expression, step: BindingElement): CapturedValue | undefined {
  const pattern = step.parent;
  if (!isObjectBindingPattern(pattern) && !isArrayBindingPattern(pattern)) return undefined;
  const elements: readonly Node[] = pattern.elements;
  const index = elements.indexOf(step);
  if (
    index === -1 ||
    step.dotDotDotToken !== undefined ||
    elements.slice(0, index).some((element) => !quietBinding(element))
  )
    return undefined;
  if (isArrayBindingPattern(pattern)) return capturedElement(value, index);
  if (
    !isObjectLiteralExpression(value) ||
    value.properties.some(
      (property) => isGetAccessorDeclaration(property) || isSetAccessorDeclaration(property),
    )
  )
    return undefined;
  const key = bindingStepKey(step);
  return key === undefined ? undefined : ownMember(value, key);
}

function capturedElement(value: Expression, index: number): Expression | undefined {
  if (
    !isArrayLiteralExpression(value) ||
    value.elements.slice(0, index + 1).some((element) => isSpreadElement(element))
  )
    return undefined;
  const item = value.elements[index];
  if (item === undefined || isOmittedExpression(item)) return undefined;
  return item;
}

function quietBinding(node: Node): boolean {
  if (isOmittedExpression(node)) return true;
  if (
    !isBindingElement(node) ||
    node.dotDotDotToken !== undefined ||
    node.initializer !== undefined
  )
    return false;
  return node.name === undefined
    ? isArrayBindingPattern(node.parent)
    : isIdentifier(node.name) && bindingStepKey(node) !== undefined;
}

/** A static own member of a fresh literal; other references keep their native path. */
function memberValue(
  value: Expression,
  seen: ReadonlySet<Expression>,
  mode: CalleeMode,
): Node | undefined {
  if (!isPropertyAccessExpression(value) && !isElementAccessExpression(value)) {
    return value;
  }
  // A captured callable is fixed; a captured object's members can change before the call.
  const holder = calleeOf(value.expression, seen);
  if (holder === undefined) {
    return undefined;
  }
  if (!isObjectLiteralExpression(holder)) {
    return value;
  }
  const key = isPropertyAccessExpression(value)
    ? value.name.text
    : elementName(value.argumentExpression, seen);
  if (key === undefined || calleeUncertain(holder, value)) {
    return undefined;
  }
  const member = ownMember(holder, key);
  if (member === undefined || isMethodDeclaration(member)) {
    return member;
  }
  return calleeOf(member, seen, mode);
}

/** A literal data property's value or a method, with later own properties taking precedence. */
function ownMember(
  holder: ObjectLiteralExpression,
  key: string,
): Expression | MethodDeclaration | undefined {
  let found: Expression | MethodDeclaration | undefined;
  for (const property of holder.properties) {
    if (isSpreadAssignment(property)) {
      return undefined;
    }
    const name = staticName(property.name);
    if (name === undefined || name === '__proto__') {
      return undefined;
    }
    if (name !== key) {
      continue;
    }
    if (isPropertyAssignment(property)) {
      found = property.initializer;
    } else if (isShorthandPropertyAssignment(property) && isIdentifier(property.name)) {
      found = property.name;
    } else {
      found = isMethodDeclaration(property) ? property : undefined;
    }
  }
  return found;
}

/** A key written without executing application code or coercing a value. */
function staticName(node: Node): string | undefined {
  return isIdentifier(node) || isStringLiteral(node) || isNoSubstitutionTemplateLiteral(node)
    ? node.text
    : undefined;
}

/** An element key whose value is literal text, past constant aliases. */
function elementName(node: Expression, seen: ReadonlySet<Expression>): string | undefined {
  const value = calleeOf(node, seen);
  return value !== undefined && (isStringLiteral(value) || isNoSubstitutionTemplateLiteral(value))
    ? value.text
    : undefined;
}

/** Expand a local constructor's stable rest inputs only when the other operands cannot change them. */
function constructionArguments(call: NewExpression): readonly Expression[] | undefined {
  const given = call.arguments ?? [];
  if (given.every((argument) => !isSpreadElement(argument))) return given;
  if (given.some((argument) => argumentChanges(argument, metadataCallee, true))) return undefined;
  return unchangedArgumentList(call, given);
}

/** A source invocation's target and positional arguments. */
export function metadataInvocation(
  call: CallExpression | NewExpression,
): { readonly callee: Node; readonly given: readonly Expression[] } | undefined {
  const callee = metadataCallee(call.expression);
  const given = isCallExpression(call) ? call.arguments : constructionArguments(call);
  if (
    callee === undefined ||
    given === undefined ||
    given.some((argument) => isSpreadElement(argument) || argumentChanges(argument, metadataCallee))
  ) {
    return undefined;
  }
  if (!isCallExpression(call)) {
    return { callee, given };
  }
  if (isAnswering(callee)) {
    return usesReceiver(callee) ? undefined : { callee, given };
  }
  if (globalPathOf(callee)?.join('.') === 'Reflect.apply') {
    const target = given[0] === undefined ? undefined : metadataCallee(given[0]);
    const args = given[2] === undefined ? undefined : applyArguments(given[2], call);
    return target === undefined || args === undefined || usesReceiver(target)
      ? undefined
      : { callee: target, given: args };
  }
  return functionInvocation(call, callee);
}

/** Source-written assignments to lexical function and class declarations, indexed once per file. */
const DECLARATION_WRITES = new WeakMap<SourceFile, WeakSet<Node>>();

function declarationWritten(target: FunctionDeclaration | ClassDeclaration): boolean {
  const source = target.getSourceFile();
  const known = DECLARATION_WRITES.get(source);
  if (known !== undefined) return known.has(target);
  const written = writtenDeclarations(source);
  DECLARATION_WRITES.set(source, written);
  return written.has(target);
}

function writtenDeclarations(source: SourceFile): WeakSet<Node> {
  const written = new WeakSet<Node>();
  const pending: Node[] = [source];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    const target = writtenBy(node);
    const targets = target === undefined ? [] : targetsOf(target);
    for (const each of targets) {
      if (!isIdentifier(each)) continue;
      const declared = declarationOf(each);
      if (
        declared !== undefined &&
        (isFunctionDeclaration(declared) || isClassDeclaration(declared))
      )
        written.add(declared);
    }
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return written;
}

/** Function call/apply methods receive the receiver separately from the source parameters. */
function functionInvocation(
  call: CallExpression,
  callee: Node,
): { readonly callee: Node; readonly given: readonly Expression[] } | undefined {
  const expression = unwrapped(call.expression);
  if (!isPropertyAccessExpression(expression) && !isElementAccessExpression(expression)) {
    return { callee, given: call.arguments };
  }
  const key = isPropertyAccessExpression(expression)
    ? expression.name.text
    : elementName(expression.argumentExpression, new Set());
  if (key !== 'call' && key !== 'apply') {
    return { callee, given: call.arguments };
  }
  const target = metadataCallee(expression.expression);
  if (
    target === undefined ||
    !isAnswering(target) ||
    usesReceiver(target) ||
    callableWritten(target)
  ) {
    return undefined;
  }
  const given = key === 'call' ? call.arguments.slice(1) : applyArguments(call.arguments[1], call);
  return given === undefined ? undefined : { callee: target, given };
}

/** Receiver-dependent calls stay unknown until their invocation's this binding can be followed. */
function usesReceiver(node: Node): boolean {
  let found = false;
  const visit = (each: Node): void => {
    found ||= each.kind === SyntaxKind.ThisKeyword;
    if (!found) {
      each.forEachChild(visit);
    }
  };
  visit(node);
  return found;
}

/** An assigned callable or own call/apply property can replace the native invocation method. */
function callableWritten(target: Node): boolean {
  let found = false;
  const visit = (node: Node): void => {
    if (found) {
      return;
    }
    const written = writtenBy(node);
    const targets = written === undefined ? [] : targetsOf(written);
    found = targets.some((each) => {
      const root = rootOf(each);
      return root !== undefined && metadataCallee(root) === target;
    });
    if (!found) {
      node.forEachChild(visit);
    }
  };
  visit(target.getSourceFile());
  return found;
}

/** A statically written apply argument list, including stable aliases and nested tuple spreads. */
function applyArguments(
  value: Expression | undefined,
  call: CallExpression,
): Expression[] | undefined {
  if (value === undefined || unwrapped(value).kind === SyntaxKind.NullKeyword) {
    return [];
  }
  const resolved = metadataCallee(value);
  if (resolved !== undefined && globalPathOf(resolved)?.join('.') === 'undefined') {
    return [];
  }
  return arrayArguments(value, call, new Set());
}

/** Known array entries, deferred if evaluating intervening application code may change them. */
function arrayArguments(
  value: Expression,
  call: CallExpression,
  seen: ReadonlySet<Node>,
): Expression[] | undefined {
  const resolved = metadataCallee(value);
  if (
    resolved === undefined ||
    !isArrayLiteralExpression(resolved) ||
    seen.has(resolved) ||
    calleeUncertain(resolved, call)
  ) {
    return undefined;
  }
  const trail = new Set([...seen, resolved]);
  const found: Expression[] = [];
  for (const element of resolved.elements) {
    if (isSpreadElement(element)) {
      const entries = arrayArguments(element.expression, call, trail);
      if (entries === undefined) {
        return undefined;
      }
      found.push(...entries);
    } else if (element.kind === SyntaxKind.OmittedExpression) {
      return undefined;
    } else {
      found.push(element);
    }
  }
  return found;
}
