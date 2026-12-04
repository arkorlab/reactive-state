import {
  type Expression,
  type CallExpression,
  type Identifier,
  type ObjectLiteralExpression,
  type SetAccessorDeclaration,
  type Node,
  type VariableDeclaration,
  isTypeNode,
  isCallExpression,
  isIdentifier,
  isNoSubstitutionTemplateLiteral,
  isNewExpression,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isSetAccessorDeclaration,
  isGetAccessorDeclaration,
  isSpreadAssignment,
  isShorthandPropertyAssignment,
  isStringLiteral,
  isVariableDeclaration,
  isVariableDeclarationList,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { readsCodeGlobal, useOf } from './code-globals.ts';
import { writtenArrayKey } from './framed-array-functions.ts';
import { frameDeclarationOf } from './framed-bindings.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import {
  framedQuietData,
  framedQuietCopyInputs,
  framedQuietInputs,
  framedQuietSource,
} from './framed-native-evaluation.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { readsBinding } from './scope.ts';

const ASSIGN: ReadonlySet<string> = new Set(['Object.assign']);
const OBJECTS: ReadonlySet<string> = new Set(['Object']);
const OBJECT_KEYS: ReadonlySet<string> = new Set(['Object.keys']);
const FORM_DATA: ReadonlySet<string> = new Set(['FormData']);

/** Fixed native Object.assign of plain data literals keeps the last written body. */
export function assignedOptionsBodies(options: Expression): readonly Expression[] {
  const body = literalAssignedBody(options);
  if (body === undefined) return [];
  const source = framedQuietSource(body);
  return source !== undefined &&
    isNewExpression(source) &&
    framedNativeConstructor(source.expression, FORM_DATA)
    ? [body]
    : [];
}

/** The last own body supplied by a native assignment of plain literal data. */
export function literalAssignedBody(options: Expression): Expression | undefined {
  const value = framedQuietSource(options);
  if (
    value === undefined ||
    !isCallExpression(value) ||
    !originalOptionsAssign(value) ||
    !unchangedNativeBind(value.expression, value, FORM_DATA) ||
    !framedQuietInputs(value.arguments, FORM_DATA)
  )
    return undefined;
  let body: Expression | undefined;
  for (const argument of value.arguments) {
    const entries = plainEntries(argument);
    if (entries === undefined) return undefined;
    for (const entry of entries) if (entry.name === 'body') body = entry.value;
  }
  return body;
}

/** An empty own setter keeps the current getter when a native assignment copies a new body. */
export function discardingAssignTarget(
  target: Expression,
  sources: readonly Expression[],
): ObjectLiteralExpression | undefined {
  const literal = framedQuietSource(target, true);
  if (literal === undefined || !isObjectLiteralExpression(literal)) return undefined;
  if (unwrapped(target) !== literal && !framedQuietCopyInputs(sources, emptyNativeFormData))
    return undefined;
  if (copiedSetterMayRun(literal, sources)) return undefined;
  let drops = false;
  for (const member of literal.properties) {
    const key = isSpreadAssignment(member) ? undefined : writtenArrayKey(member.name);
    if (key === undefined) drops = false;
    else if (key === 'body' && !isGetAccessorDeclaration(member))
      drops = isSetAccessorDeclaration(member) && emptySetter(member);
  }
  return drops ? literal : undefined;
}

function emptySetter(member: SetAccessorDeclaration): boolean {
  return (
    member.body?.statements.length === 0 &&
    member.parameters.every((parameter) => {
      return (
        isIdentifier(parameter.name) &&
        parameter.initializer === undefined &&
        parameter.dotDotDotToken === undefined
      );
    })
  );
}

/** Copying another field can invoke a target setter that removes or replaces the body accessor. */
export function copiedSetterMayRun(
  target: ObjectLiteralExpression,
  sources: readonly Expression[],
): boolean {
  const setters = new Set<string>();
  for (const member of target.properties) {
    if (!isSetAccessorDeclaration(member) || emptySetter(member)) continue;
    const key = writtenArrayKey(member.name);
    if (key === undefined) return true;
    if (key !== 'body') setters.add(key);
  }
  if (setters.size === 0) return false;
  return sources.some((source) => {
    const literal = framedQuietSource(source, true);
    if (literal === undefined || !isObjectLiteralExpression(literal)) return true;
    return literal.properties.some((member) => {
      const key = isSpreadAssignment(member) ? undefined : writtenArrayKey(member.name);
      return key === undefined || setters.has(key);
    });
  });
}

/** Constructing an empty native FormData has no caller-supplied evaluation that can change the target. */
function emptyNativeFormData(value: Expression): boolean {
  return (
    isNewExpression(value) &&
    (value.arguments?.length ?? 0) === 0 &&
    framedNativeConstructor(value.expression, FORM_DATA) &&
    unchangedNativeBind(value.expression, value, FORM_DATA)
  );
}

/** Only a stable native Object.assign can install the body's data. */
export function originalOptionsAssign(call: CallExpression): boolean {
  return (
    !exposedGlobalHolder(call) &&
    framedNativeConstructor(call.expression, ASSIGN) &&
    unchangedNativeBind(
      call.expression,
      call,
      OBJECTS,
      (name) => surroundingAssignRead(name, call) || quietObjectKeysRead(name),
    )
  );
}

/** The outer callee is read before its arguments, and its call runs after the inner assignment. */
function surroundingAssignRead(name: Identifier, inner: CallExpression): boolean {
  const { at, parent } = useOf(name);
  if (
    !isPropertyAccessExpression(parent) ||
    parent.expression !== at ||
    parent.name.text !== 'assign'
  )
    return false;
  const { at: method, parent: outer } = useOf(parent);
  return (
    isCallExpression(outer) &&
    outer.expression === method &&
    outer.arguments.some((argument) => unwrapped(argument) === inner) &&
    framedNativeConstructor(parent, ASSIGN)
  );
}

/** A plain literal exposes no computed keys, accessors, prototype changes or unknown spreads. */
function plainEntries(
  argument: Expression,
): readonly { name: string; value: Expression }[] | undefined {
  const literal = unwrapped(argument);
  if (!isObjectLiteralExpression(literal)) return undefined;
  const entries: { name: string; value: Expression }[] = [];
  for (const property of literal.properties) {
    if (!isPropertyAssignment(property) && !isShorthandPropertyAssignment(property))
      return undefined;
    const name = property.name;
    if (!isIdentifier(name) && !isStringLiteral(name) && !isNoSubstitutionTemplateLiteral(name))
      return undefined;
    if (name.text === '__proto__') return undefined;
    entries.push({
      name: name.text,
      value: isPropertyAssignment(property) ? property.initializer : name,
    });
  }
  return entries;
}

/** A global object handed to code can replace either native constructor. */
function exposedGlobalHolder(node: Node): boolean {
  const pending: Node[] = [node.getSourceFile()];
  for (let value = pending.pop(); value !== undefined; value = pending.pop()) {
    if (isTypeNode(value)) continue;
    if (
      isIdentifier(value) &&
      ['global', 'globalThis', 'self', 'window'].includes(value.text) &&
      readsCodeGlobal(value)
    )
      return true;
    value.forEachChild((child) => {
      pending.push(child);
    });
  }
  return false;
}

/** Only a proven native Object.keys on quiet fresh data preserves native assign history. */
export function quietObjectKeysRead(name: Identifier): boolean {
  const { at, parent } = useOf(name);
  if (
    !isPropertyAccessExpression(parent) ||
    parent.expression !== at ||
    !framedNativeConstructor(parent, OBJECT_KEYS)
  )
    return false;
  const call = parent.parent;
  if (isVariableDeclaration(call)) return quietKeysAlias(call, parent);
  if (!isCallExpression(call) || call.expression !== parent || call.arguments.length !== 1)
    return false;
  const argument = call.arguments[0];
  return (
    argument !== undefined &&
    isObjectLiteralExpression(unwrapped(argument)) &&
    framedQuietData(argument) &&
    unchangedNativeBind(parent, call, OBJECTS)
  );
}

/** A whole const alias may only call the original keys method with quiet literal data. */
function quietKeysAlias(declaration: VariableDeclaration, native: Expression): boolean {
  if (
    !isIdentifier(declaration.name) ||
    declaration.initializer !== native ||
    !isVariableDeclarationList(declaration.parent) ||
    !/^const\b/u.test(declaration.parent.getText(declaration.getSourceFile())) ||
    !unchangedNativeBind(native, native, OBJECTS)
  )
    return false;
  const pending: Node[] = [declaration.getSourceFile()];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isTypeNode(node)) continue;
    if (
      isIdentifier(node) &&
      node !== declaration.name &&
      frameDeclarationOf(node) === declaration &&
      readsBinding(node) &&
      !quietKeysAliasCall(node)
    )
      return false;
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return true;
}

/** A direct one-argument invocation does not expose the original keys method. */
function quietKeysAliasCall(name: Identifier): boolean {
  const { at, parent } = useOf(name);
  if (!isCallExpression(parent) || parent.expression !== at || parent.arguments.length !== 1)
    return false;
  const argument = parent.arguments[0];
  return (
    argument !== undefined &&
    isObjectLiteralExpression(unwrapped(argument)) &&
    framedQuietData(argument)
  );
}
