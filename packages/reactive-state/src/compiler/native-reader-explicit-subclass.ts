import {
  type ClassElement,
  type Expression,
  type ConstructorDeclaration,
  type PrivateIdentifier,
  isClassDeclaration,
  isClassExpression,
  isArrayLiteralExpression,
  isObjectLiteralExpression,
  isReturnStatement,
  isExpressionStatement,
  isHeritageClause,
  isVariableStatement,
  type Node,
  isCallExpression,
  isNewExpression,
  isConstructorDeclaration,
  isGetAccessorDeclaration,
  isMethodDeclaration,
  isPrivateIdentifier,
  isPropertyAccessExpression,
  isElementAccessExpression,
  isPropertyDeclaration,
  isSetAccessorDeclaration,
  isTaggedTemplateExpression,
  SyntaxKind,
} from 'typescript/ast';

import { typeOnlyField } from './class-member-entries.ts';
import { useOf } from './code-globals.ts';
import { writtenTarget } from './framed-array-mutations.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedConstructionTargets, type SubclassChain } from './framed-constructors.ts';
import { framedQuietPrimitive } from './framed-native-evaluation.ts';
import { constantOrigin } from './framed-sources.ts';
import {
  BODY_TYPES,
  nativeBodyCall,
  nativeBodyClone,
  nativeMemberValue,
} from './native-body-consumers.ts';
import { nativeCallableSource } from './native-out-writes.ts';
import {
  bodyPrototypeClasses,
  constructorInstalls,
  installedBodyMember,
} from './native-reader-members.ts';
import { memberName } from './write-member-names.ts';

const BODY_METADATA = new Set([
  'bodyUsed',
  'headers',
  'method',
  'ok',
  'redirected',
  'status',
  'statusText',
  'type',
  'url',
]);

/** Explicit subclass construction keeps a possible native body-owner write. */
export function explicitNativeReaderOwner(
  chain: SubclassChain | undefined,
  creation: Expression,
  method?: string | null,
): boolean {
  return (
    chain !== undefined &&
    framedConstructionTargets(creation) !== undefined &&
    readsNativeBodyMember(chain, creation, method) &&
    chain.classes.every((declared) => {
      return declared.members.every(
        (member) => !isConstructorDeclaration(member) || !returnsReplacement(member),
      );
    }) &&
    chain.classes.some((declared) =>
      declared.members.some((member) => isConstructorDeclaration(member)),
    )
  );
}

/** Use the surviving instance field or prototype member at the point a consumer is selected. */
export function readsNativeBodyMember(
  chain: SubclassChain,
  creation: Expression,
  method: string | null | undefined,
): boolean {
  if (typeof method !== 'string')
    return chain.classes.every((declared) =>
      declared.members.every((member) => ordinaryBodyMember(member, method, chain.classes)),
    );
  const selected = installedBodyMember(
    chain.classes,
    bodyPrototypeClasses(creation, chain.classes),
    method,
  );
  return (
    constructorInstalls(chain.classes, method) ||
    selected === undefined ||
    selected === 'unknown' ||
    ordinaryBodyMember(selected, method, chain.classes)
  );
}

/** Instance overrides may replace the native stream or the flag that records its consumption. */
export function ordinaryBodyMember(
  member: Node,
  method: string | null | undefined,
  classes: SubclassChain['classes'],
): boolean {
  if (
    !isPropertyDeclaration(member) &&
    !isMethodDeclaration(member) &&
    !isGetAccessorDeclaration(member) &&
    !isSetAccessorDeclaration(member)
  )
    return true;
  if (member.modifiers?.some((modifier) => modifier.kind === SyntaxKind.StaticKeyword) === true)
    return true;
  if (method === null || typeOnlyField(member) || isPrivateIdentifier(member.name)) return true;
  const key = memberName(member.name);
  if (key === undefined) return false;
  if (method === undefined) return key !== 'body' && key !== 'bodyUsed';
  if (key !== method) return true;
  return (
    nativeMemberValue(member, method === 'clone' ? nativeBodyClone : nativeBodyCall) ||
    usesBodyReceiver(member, classes)
  );
}

/** The body's receiver can be consumed when its override invokes or exposes it. */
function usesBodyReceiver(member: Node, classes: SubclassChain['classes']): boolean {
  const pending: Node[] = [member];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (
      (node.kind === SyntaxKind.ThisKeyword || node.kind === SyntaxKind.SuperKeyword) &&
      !metadataRead(node, classes, member.parent)
    )
      return true;
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return false;
}

/** Reading an inherited Request or Response metadata property leaves the body's stream alone. */
function metadataRead(receiver: Node, classes: SubclassChain['classes'], owner: Node): boolean {
  const access = receiver.parent;
  if (
    (!isPropertyAccessExpression(access) && !isElementAccessExpression(access)) ||
    access.expression !== receiver
  )
    return false;
  if (isPropertyAccessExpression(access) && isPrivateIdentifier(access.name)) {
    const { at, parent } = useOf(access);
    if (
      ((isCallExpression(parent) || isNewExpression(parent)) && parent.expression === at) ||
      (isTaggedTemplateExpression(parent) && parent.tag === at)
    )
      return false;
    return primitivePrivateFields(owner).has(access.name.text);
  }
  const key = frameMemberName(access);
  if (key === undefined || !BODY_METADATA.has(key)) return false;
  return classes.every((declared) => {
    return declared.members.every((member) => {
      if (
        !isPropertyDeclaration(member) &&
        !isMethodDeclaration(member) &&
        !isGetAccessorDeclaration(member) &&
        !isSetAccessorDeclaration(member)
      )
        return true;
      if (typeOnlyField(member) || isPrivateIdentifier(member.name)) return true;
      const name = memberName(member.name);
      return name !== undefined && name !== key;
    });
  });
}

const PRIVATE_PRIMITIVES = new WeakMap<Node, ReadonlySet<string>>();

/** A lexical private field remains primitive when no write can replace its initializer. */
function primitivePrivateFields(owner: Node): ReadonlySet<string> {
  const cached = PRIVATE_PRIMITIVES.get(owner);
  if (cached !== undefined) return cached;
  const fields = new Set<string>();
  const writes = new Set<string>();
  owner.forEachChild((member) => {
    if (
      isPropertyDeclaration(member) &&
      isPrivateIdentifier(member.name) &&
      member.initializer !== undefined &&
      framedQuietPrimitive(member.initializer)
    )
      fields.add(member.name.text);
  });
  const pending: Node[] = [owner];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (
      isPropertyAccessExpression(node) &&
      isPrivateIdentifier(node.name) &&
      writtenTarget(node) &&
      writesOwnerField(node, node.name, owner)
    )
      writes.add(node.name.text);
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  for (const key of writes) fields.delete(key);
  PRIVATE_PRIMITIVES.set(owner, fields);
  return fields;
}

/**
 * A write of a private name reaches the owner's field unless a class nested inside it declares the
 * name; the `extends` expression of that class is outside its private names, so a write there does.
 */
function writesOwnerField(write: Node, name: PrivateIdentifier, owner: Node): boolean {
  let inner = write;
  for (let at = write.parent; at !== owner; at = at.parent) {
    if (
      (isClassDeclaration(at) || isClassExpression(at)) &&
      !isHeritageClause(inner) &&
      at.members.some((member) => declaresPrivate(member, name))
    )
      return false;
    inner = at;
  }
  return true;
}

function declaresPrivate(member: ClassElement, name: PrivateIdentifier): boolean {
  return (
    (isPropertyDeclaration(member) ||
      isMethodDeclaration(member) ||
      isGetAccessorDeclaration(member) ||
      isSetAccessorDeclaration(member)) &&
    isPrivateIdentifier(member.name) &&
    member.name.text === name.text
  );
}

/** A straight-line constructor that returns a fresh body or literal always replaces its super receiver. */
export function returnsReplacement(ctor: ConstructorDeclaration): boolean {
  const statements = ctor.body?.statements;
  const last = statements?.at(-1);
  if (
    statements === undefined ||
    last === undefined ||
    !isReturnStatement(last) ||
    last.expression === undefined
  )
    return false;
  if (
    statements
      .slice(0, -1)
      .some((statement) => !isExpressionStatement(statement) && !isVariableStatement(statement))
  )
    return false;
  const value = constantOrigin(last.expression);
  return (
    value !== undefined &&
    (isObjectLiteralExpression(value) ||
      isArrayLiteralExpression(value) ||
      (isNewExpression(value) &&
        BODY_TYPES.has(nativeCallableSource(value.expression).path?.join('.') ?? '')))
  );
}
