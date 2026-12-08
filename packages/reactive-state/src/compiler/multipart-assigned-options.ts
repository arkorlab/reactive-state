import {
  type Expression,
  type CallExpression,
  type ObjectLiteralElementLike,
  SyntaxKind,
  isDeleteExpression,
  isExpressionStatement,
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
import { isPrototypeEntry } from './exported-prototypes.ts';
import { writtenArrayKey } from './framed-array-functions.ts';
import { frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { framedLiteralAccessor } from './framed-member-accessors.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import {
  framedQuietData,
  framedQuietGetter,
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
  if (heldTargetMayChange(target, literal, sources)) return undefined;
  if (copiedSetterEffect(literal, sources) !== 'none') return undefined;
  let drops = false;
  for (const member of literal.properties) {
    const key = isSpreadAssignment(member) ? undefined : writtenArrayKey(member.name);
    if (key === undefined) drops = false;
    else if (key === 'body' && !isGetAccessorDeclaration(member))
      drops = isSetAccessorDeclaration(member) && emptySetter(member);
  }
  return drops ? literal : undefined;
}

/** A target held by name can lose or gain a setter while code in the copied sources is evaluated. */
function heldTargetMayChange(
  target: Expression,
  literal: ObjectLiteralExpression,
  sources: readonly Expression[],
): boolean {
  return unwrapped(target) !== literal && !framedQuietCopyInputs(sources, emptyNativeFormData);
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

type Setter = 'deleted' | 'maybeDeleted' | 'unknown';
type SetterEffect = Setter | 'accepted' | 'none';

/** A sibling setter may change the body descriptor before or after a source copies its body. */
export function copiedSetterEffect(
  target: ObjectLiteralExpression,
  sources: readonly Expression[],
): SetterEffect {
  const setters = siblingSetters(target);
  if (setters === undefined) return 'unknown';
  if (setters.size === 0) return 'none';
  const keys = copiedKeys(sources);
  if (keys === undefined) return 'unknown';
  const ordinaryBody =
    !framedLiteralAccessor(target, 'body') &&
    !target.properties.some((property) => isPrototypeEntry(property));
  let effect: SetterEffect = 'none';
  for (const key of keys) effect = copiedKeyEffect(effect, key, setters.get(key), ordinaryBody);
  return effect;
}

/** The setters a native assignment runs on a literal target, as written or held by name. */
export function assignedSetterEffect(
  target: Expression,
  sources: readonly Expression[],
): SetterEffect {
  const literal = framedQuietSource(target, true);
  if (literal === undefined || !isObjectLiteralExpression(literal)) return 'none';
  const effect = copiedSetterEffect(literal, sources);
  return effect === 'deleted' && heldTargetMayChange(target, literal, sources) ? 'unknown' : effect;
}

function copiedKeyEffect(
  effect: SetterEffect,
  key: string,
  setter: Setter | undefined,
  ordinaryBody: boolean,
): SetterEffect {
  if (setter === 'maybeDeleted') {
    if (effect === 'deleted' || effect === 'unknown') return effect;
    return ordinaryBody || effect === 'accepted' ? 'maybeDeleted' : 'unknown';
  }
  // An earlier setter that runs unknown code may already have removed a later deleting setter.
  if (setter === 'deleted' && effect === 'unknown') return effect;
  if (setter !== undefined) return setter;
  return key === 'body' && (effect === 'deleted' || effect === 'maybeDeleted')
    ? 'accepted'
    : effect;
}

/** A sequence of simple source literals supplies these keys in native copy order. */
function copiedKeys(sources: readonly Expression[]): readonly string[] | undefined {
  const keys: string[] = [];
  for (const source of sources) {
    const literal = framedQuietSource(source, true);
    if (literal === undefined || !isObjectLiteralExpression(literal)) return undefined;
    const own = new Map<string, boolean>();
    for (const property of literal.properties) {
      const key = quietCopiedKey(property);
      if (key === undefined) return undefined;
      own.set(key, true);
    }
    keys.push(...Object.keys(Object.fromEntries(own)));
  }
  return keys;
}

/** A data field or a quiet getter can be copied without changing the descriptors on the target. */
function quietCopiedKey(property: ObjectLiteralElementLike): string | undefined {
  if (isSpreadAssignment(property)) return undefined;
  if (isGetAccessorDeclaration(property)) {
    const answer = framedQuietGetter(property);
    if (answer === undefined || !framedQuietCopyInputs([answer], emptyNativeFormData))
      return undefined;
  }
  const key = writtenArrayKey(property.name);
  return key === '__proto__' ? undefined : key;
}

function siblingSetters(target: ObjectLiteralExpression): ReadonlyMap<string, Setter> | undefined {
  const setters = new Map<string, Setter>();
  return target.properties.every((member) => updateSetter(setters, member)) ? setters : undefined;
}

/** Object literal spreads install data properties; a getter can share a descriptor with its setter. */
function updateSetter(setters: Map<string, Setter>, member: ObjectLiteralElementLike): boolean {
  if (isSpreadAssignment(member)) {
    displaceSetters(setters, copiedKeys([member.expression]));
    return true;
  }
  const key = writtenArrayKey(member.name);
  if (key === undefined) {
    if (isSetAccessorDeclaration(member)) return false;
    if (!isGetAccessorDeclaration(member)) displaceSetters(setters);
  } else if (key !== 'body' && !isGetAccessorDeclaration(member)) {
    if (isSetAccessorDeclaration(member) && !emptySetter(member))
      setters.set(key, deletesReceiverBody(member) ? 'deleted' : 'unknown');
    else setters.delete(key);
  }
  return true;
}

/** Known data fields displace their setters; unknown data leaves an earlier setter conditional. */
function displaceSetters(setters: Map<string, Setter>, keys?: readonly string[]): void {
  if (keys === undefined) {
    for (const [key, setter] of setters) {
      if (setter === 'deleted') setters.set(key, 'maybeDeleted');
    }
  } else {
    for (const key of keys) setters.delete(key);
  }
}

/** A sole direct deletion releases the setter before the next copied data property is written. */
function deletesReceiverBody(setter: SetAccessorDeclaration): boolean {
  const only = setter.body?.statements[0];
  if (only === undefined || setter.body?.statements.length !== 1 || !isExpressionStatement(only))
    return false;
  const value = unwrapped(only.expression);
  if (!isDeleteExpression(value)) return false;
  const member = unwrapped(value.expression);
  return (
    isPropertyAccessExpression(member) &&
    member.expression.kind === SyntaxKind.ThisKeyword &&
    frameMemberName(member) === 'body'
  );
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
