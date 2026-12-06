import {
  type Identifier,
  type ConstructorDeclaration,
  type ComputedPropertyName,
  type Expression,
  type CallExpression,
  type NewExpression,
  isArrayLiteralExpression,
  isSpreadAssignment,
  isSpreadElement,
  isJsxSpreadAttribute,
  isObjectLiteralExpression,
  isObjectBindingPattern,
  isArrayBindingPattern,
  isVariableDeclaration,
  isBindingElement,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isBinaryExpression,
  type Node,
  type ParameterDeclaration,
  type BindingName,
  SyntaxKind,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isComputedPropertyName,
  isDecorator,
  isConstructorDeclaration,
  isPropertyAccessExpression,
  isElementAccessExpression,
  isPropertyDeclaration,
  isTaggedTemplateExpression,
  type PropertyDeclaration,
  isIdentifier,
  isNewExpression,
  isParameterDeclaration,
  isSignatureDeclaration,
} from 'typescript/ast';

import { isAnswering } from './answers.ts';
import { opaqueOperandRead } from './argument-effects.ts';
import { implicitOperandMayInvoke } from './binary-coercions.ts';
import { unwrapped } from './bounded.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { originalPackedDefaults, originalParameterDefaults } from './framed-mapper-defaults.ts';
import { mapperSlotAbsent, mapperSlotValues, type MapperSlot } from './framed-mapper-slots.ts';
import {
  framedQuietData,
  framedQuietPrimitive,
  framedQuietSource,
} from './framed-native-evaluation.ts';
import { metadataCallee } from './input-callees.ts';
import { literalPropertyName, selected, stableRestMember } from './input-selections.ts';
import { answersOf, targetsOf } from './kept-code.ts';
import { bindingIdentifiers } from './scope.ts';
import {
  forEachDecorator,
  forEachHeaderNode,
  isArrayIndexKey,
  isDeferredMember,
} from './statement-call-scopes.ts';
import { evaluatesApplication } from './written-evaluation.ts';
import { writtenBy } from './written.ts';

type ParameterOf = (node: Identifier) => ParameterDeclaration | undefined;
const CAPTURED_WRITES = new WeakMap<ParameterDeclaration, Map<string, boolean>>();

/** A source expression can only rebind a lexical parameter directly or through a closure that writes it. */
export function mayReassignParameter(
  node: Node,
  parameter: ParameterDeclaration,
  name: string,
  resolve: ParameterOf,
): boolean {
  const writes = (at: Node) => writesBinding(at, name, parameter, resolve);
  const pending = [node];
  for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
    if (isSignatureDeclaration(at) || deferredField(at)) {
      appendHeader(at, pending);
      continue;
    }
    if (writes(at)) return true;
    if (
      potentialInvocation(at) &&
      capturedWrite(parameter, name, writes) &&
      canRunWriter(at, writes)
    )
      return true;
    at.forEachChild((child) => {
      pending.push(child);
    });
  }
  return false;
}

function appendHeader(node: Node, pending: Node[]): void {
  const collect = (part: Node) => {
    pending.push(part);
  };
  if (isDeferredMember(node)) forEachHeaderNode(node, collect);
  else if (isPropertyDeclaration(node)) {
    forEachDecorator(node.modifiers, collect);
    if (isComputedPropertyName(node.name)) pending.push(node.name);
  }
}

function deferredField(node: Node): node is PropertyDeclaration {
  return (
    isPropertyDeclaration(node) &&
    node.modifiers?.some((modifier) => modifier.kind === SyntaxKind.StaticKeyword) !== true
  );
}

/** A resolved source call can leave the parameter intact even when a different closure writes it. */
function canRunWriter(node: Node, writes: (at: Node) => boolean): boolean {
  if (isCallExpression(node) || isNewExpression(node)) {
    const target = metadataCallee(node.expression);
    if (
      target !== undefined &&
      isNewExpression(node) &&
      (isClassDeclaration(target) || isClassExpression(target))
    ) {
      if (target.heritageClauses !== undefined) return true;
      return target.members.some((member) => {
        if (isConstructorDeclaration(member) && constructionDefaultsWrite(node, member, writes))
          return true;
        const field = deferredField(member) ? member.initializer : undefined;
        const executed = isConstructorDeclaration(member) ? member.body : field;
        return executed !== undefined && executesWriter(executed, writes);
      });
    }
    return (
      callableMayWrite(target, writes) ||
      (target !== undefined &&
        isAnswering(target) &&
        constructionDefaultsWrite(node, target, writes))
    );
  }
  if (isDecorator(node)) return callableMayWrite(metadataCallee(node.expression), writes);
  if (isTaggedTemplateExpression(node)) return callableMayWrite(metadataCallee(node.tag), writes);
  return true;
}

/** Check only defaults selected by the supplied arguments, and the patterns that read them. */
function constructionDefaultsWrite(
  call: CallExpression | NewExpression,
  callee: Pick<ConstructorDeclaration, 'parameters'>,
  writes: (at: Node) => boolean,
): boolean {
  const prefix = framedArgumentPrefix(call, call.arguments ?? [], Infinity);
  const slotsAt = (index: number): MapperSlot[] => {
    if (prefix.unknown && index >= (prefix.knownLength ?? prefix.values.length)) return ['unknown'];
    const argument = prefix.values[index];
    if (argument === undefined) return ['absent'];
    const values = mapperSlotValues(argument);
    const hasMembers = values.some((slot) => {
      return (
        typeof slot !== 'string' &&
        (isObjectLiteralExpression(slot) || isArrayLiteralExpression(slot))
      );
    });
    return hasMembers && !stableRestMember(argument, call) ? ['unknown'] : values;
  };
  const mayWrite = (value: Expression) => executesWriter(value, writes);
  const parameters = callee.parameters.filter(
    (each) => !isIdentifier(each.name) || each.name.text !== 'this',
  );
  return parameters.some((parameter, index) => {
    if (bindingKeyWrites(parameter.name, writes)) return true;
    if (unreachedDefaults(parameter.name).some((value) => selectedDefaultWrites(value, mayWrite)))
      return true;
    if (parameter.dotDotDotToken !== undefined) {
      const slotsForKey = (key: string): MapperSlot[] => {
        if (key === 'length') return ['defined'];
        return isArrayIndexKey(key) ? slotsAt(index + Number(key)) : ['unknown'];
      };
      if (packedPatternReads(parameter.name, slotsForKey)) return true;
      return bindingIdentifiers(parameter.name).some((bound) => {
        return originalPackedDefaults(bound, parameter, slotsForKey).some(({ value }) =>
          selectedDefaultWrites(value, mayWrite),
        );
      });
    }
    const argument = prefix.values[index];
    const slots =
      argument !== undefined &&
      isIdentifier(parameter.name) &&
      index < (prefix.knownLength ?? prefix.values.length)
        ? mapperSlotValues(argument)
        : slotsAt(index);
    if (
      parameter.initializer !== undefined &&
      slots.some((slot) => mapperSlotAbsent(slot)) &&
      mayWrite(parameter.initializer)
    )
      return true;
    if (isIdentifier(parameter.name)) return false;
    const actual = prefix.values[index];
    if (actual !== undefined && patternMayInvoke(parameter.name, actual)) return true;
    if (
      parameter.initializer !== undefined &&
      slots.some((slot) => mapperSlotAbsent(slot)) &&
      patternMayInvoke(parameter.name, parameter.initializer)
    )
      return true;
    return bindingIdentifiers(parameter.name).some((bound) => {
      return originalParameterDefaults(bound, parameter, slots).some(({ value }) =>
        selectedDefaultWrites(value, mayWrite),
      );
    });
  });
}

/** A selected default runs its own code, and then the pattern it initializes reads the value it gives. */
function selectedDefaultWrites(
  value: Expression,
  mayWrite: (value: Expression) => boolean,
): boolean {
  const owner = value.parent;
  return (
    mayWrite(value) ||
    ((isBindingElement(owner) || isParameterDeclaration(owner)) &&
      owner.name !== undefined &&
      !isIdentifier(owner.name) &&
      patternMayInvoke(owner.name, value))
  );
}

/**
 * The defaults the paths to bound names never reach: one of a pattern that binds no name, and one
 * below a computed key or a rest element whose name the compile cannot resolve. Which slot selects
 * them is unproven, so they are taken to be selected.
 */
function unreachedDefaults(name: BindingName): readonly Expression[] {
  const found: Expression[] = [];
  const pending: { readonly pattern: BindingName; readonly resolved: boolean }[] = [
    { pattern: name, resolved: true },
  ];
  for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
    if (isIdentifier(at.pattern)) continue;
    for (const element of at.pattern.elements) {
      if (!isBindingElement(element) || element.name === undefined) continue;
      const resolved =
        at.resolved &&
        element.dotDotDotToken === undefined &&
        (isArrayBindingPattern(at.pattern) || frameMemberName(element) !== undefined);
      const binds = isIdentifier(element.name) || bindingIdentifiers(element.name).length > 0;
      if (element.initializer !== undefined && (!resolved || !binds))
        found.push(element.initializer);
      pending.push({ pattern: element.name, resolved });
    }
  }
  return found;
}

/** Computed keys run during parameter initialization, even when a supplied value is plain data. */
function bindingKeyWrites(name: BindingName, writes: (at: Node) => boolean): boolean {
  const pending = [name];
  for (let part = pending.pop(); part !== undefined; part = pending.pop()) {
    if (isIdentifier(part)) continue;
    for (const element of part.elements) {
      if (!isBindingElement(element) || element.name === undefined) continue;
      pending.push(element.name);
      const { propertyName } = element;
      if (propertyName === undefined || !isComputedPropertyName(propertyName)) continue;
      if (containsWrite(propertyName, (at) => writes(at) || keyMayInvokeWriter(at, writes), true))
        return true;
    }
  }
  return false;
}

function keyMayInvokeWriter(node: Node, writes: (at: Node) => boolean): boolean {
  if (isComputedPropertyName(node) && returnedPrimitiveKey(node)) return false;
  if (isCallExpression(node)) return callableMayWrite(metadataCallee(node.expression), writes);
  return potentialInvocation(node);
}

/** Calling a source function that returns a literal may run work, but its key needs no user conversion. */
function returnedPrimitiveKey(key: ComputedPropertyName): boolean {
  const value = unwrapped(key.expression);
  if (!isCallExpression(value)) return false;
  const target = metadataCallee(value.expression);
  return (
    target !== undefined &&
    isAnswering(target) &&
    answersOf(target).every((answer) => framedQuietPrimitive(answer))
  );
}

/** A nested rest binding destructures the corresponding actual, after the fresh outer array is created. */
function packedPatternReads(
  name: BindingName,
  slots: (key: string) => readonly MapperSlot[],
): boolean {
  if (isIdentifier(name)) return false;
  return name.elements.some((entry, index) => {
    if (!isBindingElement(entry) || entry.name === undefined || isIdentifier(entry.name))
      return false;
    const key = isArrayBindingPattern(name)
      ? String(index)
      : literalPropertyName(entry.propertyName ?? entry.name);
    if (key === undefined) return true;
    const pattern = entry.name;
    return slots(key).some((value) =>
      typeof value === 'string' ? value === 'unknown' : patternMayInvoke(pattern, value),
    );
  });
}

/** A named object binding reads only its selected properties. */
function patternMayInvoke(pattern: Node, holder: Expression): boolean {
  if (framedQuietData(holder)) return false;
  const source = framedQuietSource(holder, true);
  if (source === undefined || !isObjectLiteralExpression(source)) return true;
  if (!isObjectBindingPattern(pattern) && !isObjectLiteralExpression(pattern)) return true;
  const fields = isObjectBindingPattern(pattern) ? pattern.elements : pattern.properties;
  return fields.some((field) => {
    if (isBindingElement(field)) {
      if (
        field.dotDotDotToken !== undefined ||
        field.name === undefined ||
        !isIdentifier(field.name)
      )
        return true;
      const key = literalPropertyName(field.propertyName ?? field.name);
      return selected(source, key).unknown;
    }
    if (!isShorthandPropertyAssignment(field) && !isPropertyAssignment(field)) return true;
    if (isPropertyAssignment(field) && !isIdentifier(unwrapped(field.initializer))) return true;
    return selected(source, literalPropertyName(field.name)).unknown;
  });
}

/** Reading an object binding can invoke a getter; iterating an array binding can execute its source. */
function readsPattern(node: Node): boolean {
  if (isVariableDeclaration(node))
    return (
      (isArrayBindingPattern(node.name) || isObjectBindingPattern(node.name)) &&
      node.initializer !== undefined &&
      patternMayInvoke(node.name, node.initializer)
    );
  if (!isBinaryExpression(node) || node.operatorToken.kind !== SyntaxKind.EqualsToken) return false;
  const left = unwrapped(node.left);
  return (
    (isArrayLiteralExpression(left) || isObjectLiteralExpression(left)) &&
    patternMayInvoke(left, node.right)
  );
}

/** Copying the slots of a fresh array does not invoke conversions on the values it contains. */
function spreadMayInvoke(node: Node): boolean {
  if (!isSpreadAssignment(node) && !isSpreadElement(node) && !isJsxSpreadAttribute(node))
    return false;
  const source = framedQuietSource(node.expression, true);
  if (source !== undefined && isArrayLiteralExpression(source)) return false;
  return !framedQuietData(node.expression);
}

function potentialInvocation(node: Node): boolean {
  if (isPropertyAccessExpression(node) || isElementAccessExpression(node))
    return opaqueOperandRead(node);
  return (
    isDecorator(node) ||
    evaluatesApplication(node) ||
    readsPattern(node) ||
    spreadMayInvoke(node) ||
    implicitOperandMayInvoke(node)
  );
}

function callableMayWrite(target: Node | undefined, writes: (at: Node) => boolean): boolean {
  return target === undefined || !isAnswering(target) || executesWriter(target, writes);
}

function executesWriter(executed: Node, writes: (at: Node) => boolean): boolean {
  return containsWrite(executed, (at) => writes(at) || potentialInvocation(at), true);
}

/** An opaque call cannot change this lexical binding unless a nested callable can write it. */
function capturedWrite(
  parameter: ParameterDeclaration,
  name: string,
  writes: (at: Node) => boolean,
): boolean {
  const known = CAPTURED_WRITES.get(parameter) ?? new Map<string, boolean>();
  const found = known.get(name);
  if (found !== undefined) return found;
  const pending: Node[] = [parameter.parent];
  let captured = false;
  for (let at = pending.pop(); at !== undefined && !captured; at = pending.pop()) {
    if (at !== parameter.parent && (isSignatureDeclaration(at) || deferredField(at)))
      captured = containsWrite(at, writes);
    else
      at.forEachChild((child) => {
        pending.push(child);
      });
  }
  known.set(name, captured);
  CAPTURED_WRITES.set(parameter, known);
  return captured;
}

function containsWrite(node: Node, writes: (at: Node) => boolean, executing = false): boolean {
  const pending = [node];
  for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
    if (executing && at !== node && (isSignatureDeclaration(at) || deferredField(at))) {
      appendHeader(at, pending);
      continue;
    }
    if (writes(at)) return true;
    at.forEachChild((child) => {
      pending.push(child);
    });
  }
  return false;
}

function writesBinding(
  node: Node,
  name: string,
  parameter: ParameterDeclaration,
  resolve: ParameterOf,
): boolean {
  if (isCallExpression(node)) return false;
  const written = writtenBy(node);
  return (
    written !== undefined &&
    targetsOf(written).some(
      (target) => isIdentifier(target) && target.text === name && resolve(target) === parameter,
    )
  );
}
