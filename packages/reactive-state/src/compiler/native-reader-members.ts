import {
  type CallExpression,
  type ClassElement,
  type ClassLikeDeclaration,
  type Expression,
  type Node,
  type PropertyDeclaration,
  type MethodDeclaration,
  type GetAccessorDeclaration,
  type SetAccessorDeclaration,
  isBinaryExpression,
  isCallExpression,
  isConstructorDeclaration,
  isElementAccessExpression,
  isGetAccessorDeclaration,
  isMethodDeclaration,
  isObjectLiteralExpression,
  isPrivateIdentifier,
  isPropertyAccessExpression,
  isPropertyDeclaration,
  isSetAccessorDeclaration,
  isSpreadAssignment,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { typeOnlyField } from './class-member-entries.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedPossibleSubclassChain } from './framed-constructors.ts';
import { constantOrigin } from './framed-sources.ts';
import { isAssignmentOperator } from './framed-template-argument-spreads.ts';
import { BODY_TYPES } from './native-body-consumers.ts';
import { nativeCallableSource } from './native-out-writes.ts';
import { memberName } from './write-member-names.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';

const CONSTRUCTS = new Set(['Reflect.construct']);
const TARGET_SLOTS = 3;

/** Reflect.construct installs the new target's prototype while evaluating the original target's fields. */
export function bodyPrototypeClasses(
  creation: Expression,
  classes: readonly ClassLikeDeclaration[],
): readonly ClassLikeDeclaration[] {
  if (!isCallExpression(creation)) return classes;
  const target = nativePrefixArguments(creation, CONSTRUCTS, TARGET_SLOTS)?.[2];
  return target === undefined
    ? classes
    : (framedPossibleSubclassChain(target, BODY_TYPES)?.classes ?? []);
}

type Installed = 'unknown' | Node;
/** The selected runtime entry on a body owner, first on the instance and then along the prototype. */
export function installedBodyMember(
  fields: readonly ClassLikeDeclaration[],
  prototypes: readonly ClassLikeDeclaration[],
  key: string,
): Installed | undefined {
  return ownMember(fields, key, true) ?? ownMember(prototypes, key, false);
}

function ownMember(
  classes: readonly ClassLikeDeclaration[],
  key: string,
  fields: boolean,
): Installed | undefined {
  for (const declared of classes) {
    const selected = declaredMember(declared, key, fields);
    if (selected !== undefined) return selected;
  }
  return undefined;
}

/** A later declaration replaces an earlier one, except when a setter pairs with its getter. */
function declaredMember(
  declared: ClassLikeDeclaration,
  key: string,
  fields: boolean,
): Installed | undefined {
  let selected: Installed | undefined;
  for (const member of declared.members) {
    if (!runtimeMember(member) || isPropertyDeclaration(member) !== fields) continue;
    const name = memberName(member.name);
    if (name === undefined) selected = 'unknown';
    else if (name === key && !preservesGetter(selected, member)) selected = member;
  }
  return selected;
}

function preservesGetter(selected: Installed | undefined, member: ClassElement): boolean {
  return (
    selected !== undefined &&
    selected !== 'unknown' &&
    isGetAccessorDeclaration(selected) &&
    isSetAccessorDeclaration(member)
  );
}

export function runtimeMember(
  member: ClassElement,
): member is
  | PropertyDeclaration
  | MethodDeclaration
  | GetAccessorDeclaration
  | SetAccessorDeclaration {
  if (
    !isPropertyDeclaration(member) &&
    !isMethodDeclaration(member) &&
    !isGetAccessorDeclaration(member) &&
    !isSetAccessorDeclaration(member)
  )
    return false;
  return (
    !typeOnlyField(member) &&
    !isPrivateIdentifier(member.name) &&
    member.modifiers?.some((m) => m.kind === SyntaxKind.StaticKeyword) !== true &&
    (!isMethodDeclaration(member) || member.body !== undefined)
  );
}

/** Whether a constructor of the classes assigns the member `key`, or one the code does not name, of its instance, directly or through `Object.assign`. */
export function constructorInstalls(
  classes: readonly ClassLikeDeclaration[],
  key: string,
): boolean {
  const pending: Node[] = classes.flatMap((declared) =>
    declared.members.filter((member) => isConstructorDeclaration(member) && member.body),
  );
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isBinaryExpression(node) && isAssignmentOperator(node.operatorToken.kind)) {
      const left = unwrapped(node.left);
      if (
        (isPropertyAccessExpression(left) || isElementAccessExpression(left)) &&
        unwrapped(left.expression).kind === SyntaxKind.ThisKeyword
      ) {
        const name = frameMemberName(left);
        if (name === undefined || name === key) return true;
      }
    }
    if (isCallExpression(node) && assignsToThis(node, key)) return true;
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return false;
}

/** `Object.assign(this, …)` copies each own member of its sources: those a literal, or a constant that holds one, names, and any a spread or another value may carry. */
function assignsToThis(call: CallExpression, key: string): boolean {
  const [target, ...sources] = call.arguments;
  if (
    target === undefined ||
    unwrapped(target).kind !== SyntaxKind.ThisKeyword ||
    nativeCallableSource(call.expression).path?.join('.') !== 'Object.assign'
  )
    return false;
  return sources.some((source) => {
    const literal = constantOrigin(source) ?? unwrapped(source);
    return (
      !isObjectLiteralExpression(literal) ||
      literal.properties.some((property) => {
        const name = isSpreadAssignment(property) ? undefined : memberName(property.name);
        return name === undefined || name === key;
      })
    );
  });
}
