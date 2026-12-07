import {
  type ClassDeclaration,
  type ClassExpression,
  isCallExpression,
  isClassStaticBlockDeclaration,
  isConstructorDeclaration,
  isElementAccessExpression,
  isFunctionDeclaration,
  isFunctionExpression,
  isGetAccessorDeclaration,
  isMethodDeclaration,
  isPropertyAccessExpression,
  isPropertyDeclaration,
  isSetAccessorDeclaration,
  isTaggedTemplateExpression,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { frameMemberName } from './framed-bindings.ts';
import { chainWritten } from './member-writes.ts';
import { listedParameters } from './write-handed-formals.ts';
import { outerOf } from './write-handed-syntax.ts';

/**
 * What a class's own code reaches of its base by `super` (`write-handed-native-open.ts`), by an
 * allow-list: a call of `super` itself constructs with the base, and an instance member's read of
 * a member of the base's prototype by a name the compile reads runs what the language gives that
 * prototype on the instance; any other use may reach the base's prototype or statics, and change
 * them.
 */

/**
 * Whether a class's own code reaches its base by `super` other than as this proves quiet
 * (`superQuiet`): a member's parameters and body, a field's initializer, a static block, each with
 * the `super` of a static member or of an instance one; a read by a name of `prototypeText`, the
 * keys that may reach a prototype, is never quiet.
 */
export function superReachesBase(
  node: ClassDeclaration | ClassExpression,
  prototypeText: ReadonlySet<string>,
): boolean {
  return node.members.some((member) => {
    const inStatic = isClassStaticBlockDeclaration(member) || staticMember(member);
    return ownSuperCode(member).some((code) => superWithin(code, { inStatic, prototypeText }));
  });
}

/** How a scan reads a `super`: of a static member or an instance one, and the keys never quiet. */
interface SuperReach {
  readonly inStatic: boolean;
  readonly prototypeText: ReadonlySet<string>;
}

/** Whether a class member is a static one, whose `super` is the base itself. */
function staticMember(member: Node & { readonly modifiers?: readonly Node[] }): boolean {
  return member.modifiers?.some((each) => each.kind === SyntaxKind.StaticKeyword) === true;
}

/**
 * The code of a member, a class's or an object literal's, that reads the member's own `super`: a
 * method's, an accessor's or a constructor's parameters and body, a field's initializer, a static
 * block; a nested function's, which has none — not a computed key or a decorator, which read the
 * `super` around it.
 */
function ownSuperCode(member: Node): readonly Node[] {
  if (isClassStaticBlockDeclaration(member)) return [member.body];
  if (isPropertyDeclaration(member))
    return member.initializer === undefined ? [] : [member.initializer];
  if (
    isMethodDeclaration(member) ||
    isGetAccessorDeclaration(member) ||
    isSetAccessorDeclaration(member) ||
    isConstructorDeclaration(member) ||
    isFunctionDeclaration(member) ||
    isFunctionExpression(member)
  )
    return [...listedParameters(member), ...(member.body === undefined ? [] : [member.body])];
  return [];
}

/**
 * Whether code reaches the `super` of the member it is in other than as this proves quiet
 * (`superQuiet`): an arrow function keeps that `super`, and a nested class's base and computed
 * keys, and an object literal's, read it; a nested function has none, and the own code of a nested
 * class member or object literal method (`ownSuperCode`) reads its own.
 */
function superWithin(code: Node, reach: SuperReach): boolean {
  if (code.kind === SyntaxKind.SuperKeyword) return !superQuiet(code, reach);
  const own = new Set(ownSuperCode(code));
  return (
    code.forEachChild((child) =>
      !own.has(child) && superWithin(child, reach) ? true : undefined,
    ) === true
  );
}

/**
 * Whether a `super` reaches nothing of its base's prototype or statics: a call of `super` itself,
 * which constructs with the base; in an instance member, a member of the base's prototype read by
 * a name the compile reads — none of `reach.prototypeText` — neither written nor taken by a
 * pattern: what the language gives that prototype, which the scan this serves proves unchanged,
 * runs on the instance, called or a getter, and writes nothing of the prototype. In a static member
 * `super` is the base itself, whose every member may be its `prototype` or change it.
 */
function superQuiet(node: Node, reach: SuperReach): boolean {
  const { parent } = node;
  if (isCallExpression(parent) && parent.expression === node) return true;
  if (reach.inStatic) return false;
  if (!isPropertyAccessExpression(parent) && !isElementAccessExpression(parent)) return false;
  const name = frameMemberName(parent);
  if (name === undefined || reach.prototypeText.has(name)) return false;
  return !chainWritten(parent) && !callsNestedReceiver(outerOf(parent));
}

/** A call on a member of a base-shared value runs with that shared receiver. */
function callsNestedReceiver(read: Node): boolean {
  let at = read;
  let { parent } = at;
  while (
    (isPropertyAccessExpression(parent) || isElementAccessExpression(parent)) &&
    parent.expression === at
  ) {
    at = outerOf(parent);
    ({ parent } = at);
  }
  return (
    at !== read &&
    ((isCallExpression(parent) && parent.expression === at) ||
      (isTaggedTemplateExpression(parent) && parent.tag === at))
  );
}
