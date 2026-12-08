import {
  type Expression,
  type GetAccessorDeclaration,
  isArrayLiteralExpression,
  isAsExpression,
  isBinaryExpression,
  isElementAccessExpression,
  isForInStatement,
  isForOfStatement,
  isGetAccessorDeclaration,
  isIdentifier,
  isMethodDeclaration,
  isNonNullExpression,
  isObjectLiteralExpression,
  isParenthesizedExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isSatisfiesExpression,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isSpreadElement,
  isTypeAssertion,
  type MethodDeclaration,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { isPrototypeEntry, nullPrototype } from './exported-prototypes.ts';
import { frameMemberName } from './framed-bindings.ts';
import { basesOf, type Constructible, constructiblesOf } from './instance-fields.ts';
import { memberName } from './write-member-names.ts';

/**
 * What the code of the module that declares a class or a function gives the prototype its instances
 * take, through the names given the constructor too: a member, `Keeper.prototype.read = function ()
 * {…}`, and the members of an object written in the code that it gives the prototype whole,
 * `Keeper.prototype = { read() {…} }`. A comparison of the prototype, or a read of a member of it,
 * gives it nothing; where the module reads it otherwise — hands it to a call, gives it a name,
 * copies or defines onto it, takes a member of it as a pattern's target — what the instances inherit
 * may be anything the reader does not follow (`opaque`). Another module's code is not read.
 */

/** A member the code gives a prototype. */
export interface PrototypePatch {
  /** The key it is given at; none of one the code computes. */
  readonly key: string | undefined;
  /** What it is given: a value, or a method or a getter of an object given the prototype whole. */
  readonly value: Expression | MethodDeclaration | GetAccessorDeclaration;
}

/** What a module gives a prototype, and whether it reads it in a way that may give it anything else. */
interface Patches {
  readonly patches: readonly PrototypePatch[];
  readonly opaque: boolean;
}

/** The operators that give the target on their left what stands on their right. */
const GIVING: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandEqualsToken,
  SyntaxKind.BarBarEqualsToken,
  SyntaxKind.EqualsToken,
  SyntaxKind.QuestionQuestionEqualsToken,
]);

/** The operators that compare their operands, keeping neither. */
const COMPARING: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.EqualsEqualsEqualsToken,
  SyntaxKind.EqualsEqualsToken,
  SyntaxKind.ExclamationEqualsEqualsToken,
  SyntaxKind.ExclamationEqualsToken,
]);

/** Each constructible's patches, read once. */
const PATCHES = new WeakMap<Constructible, Patches>();

/** `node` with the parentheses and casts written around it: what holds it as itself. */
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

/** Whether `node` is a target a pattern assigns: within the left of `=`, or a loop's head. */
function patternTarget(node: Node): boolean {
  let at = outermost(node);
  while (
    isPropertyAssignment(at.parent) ||
    isShorthandPropertyAssignment(at.parent) ||
    isSpreadAssignment(at.parent) ||
    isSpreadElement(at.parent) ||
    isObjectLiteralExpression(at.parent) ||
    isArrayLiteralExpression(at.parent)
  )
    at = outermost(at.parent);
  const { parent } = at;
  if (isForOfStatement(parent) || isForInStatement(parent)) return parent.initializer === at;
  return (
    isBinaryExpression(parent) &&
    parent.left === at &&
    parent.operatorToken.kind === SyntaxKind.EqualsToken
  );
}

/** The members of an object written in the code that it gives a prototype whole; none past a spread. */
function literalPatches(value: Expression): readonly PrototypePatch[] | undefined {
  const literal = unwrapped(value);
  if (!isObjectLiteralExpression(literal)) return undefined;
  const patches: PrototypePatch[] = [];
  for (const member of literal.properties) {
    const prototype: boolean = isPrototypeEntry(member);
    if (prototype) {
      if (!nullPrototype(literal)) return undefined;
      continue;
    }
    if (isSpreadAssignment(member)) return undefined;
    if (isPropertyAssignment(member))
      patches.push({ key: memberName(member.name), value: member.initializer });
    else if (isShorthandPropertyAssignment(member) && isIdentifier(member.name))
      patches.push({ key: member.name.text, value: member.name });
    else if (
      (isMethodDeclaration(member) || isGetAccessorDeclaration(member)) &&
      member.body !== undefined
    )
      patches.push({ key: memberName(member.name), value: member });
  }
  return patches;
}

/** What the use of the prototype `access` gives it; none where the reader cannot tell. */
function usePatches(access: Node): readonly PrototypePatch[] | undefined {
  const use = outermost(access);
  const { parent } = use;
  if (
    (isPropertyAccessExpression(parent) || isElementAccessExpression(parent)) &&
    parent.expression === use
  ) {
    const member = outermost(parent);
    const giving = member.parent;
    if (
      isBinaryExpression(giving) &&
      giving.left === member &&
      GIVING.has(giving.operatorToken.kind)
    )
      return patternTarget(giving)
        ? undefined
        : [{ key: frameMemberName(parent), value: giving.right }];
    // A read of a member gives the prototype nothing; a pattern's target may give it anything.
    return patternTarget(parent) ? undefined : [];
  }
  if (!isBinaryExpression(parent)) return undefined;
  if (COMPARING.has(parent.operatorToken.kind)) return [];
  return parent.left === use &&
    parent.operatorToken.kind === SyntaxKind.EqualsToken &&
    !patternTarget(parent)
    ? literalPatches(parent.right)
    : undefined;
}

/**
 * What the module that declares `declared` gives the prototype its instances take, and whether it
 * reads the prototype in a way that may give it anything else (`opaque`).
 */
export function prototypePatches(declared: Constructible): Patches {
  const known = PATCHES.get(declared);
  if (known !== undefined) return known;
  const patches: PrototypePatch[] = [];
  let opaque = false;
  const visit = (node: Node): void => {
    if (
      (isPropertyAccessExpression(node) || isElementAccessExpression(node)) &&
      frameMemberName(node) === 'prototype' &&
      constructiblesOf(node.expression).includes(declared)
    ) {
      const found = usePatches(node);
      if (found === undefined) opaque = true;
      else patches.push(...found);
    }
    node.forEachChild(visit);
  };
  visit(declared.getSourceFile());
  const read: Patches = { patches, opaque };
  PATCHES.set(declared, read);
  return read;
}

/** The classes that contribute to an alternate `new.target`'s prototype, without running them. */
export function alternatePrototypeOwners(value: Expression | undefined): {
  readonly owners: readonly Constructible[];
  readonly opaque: boolean;
} {
  const pending = value === undefined ? [] : [...constructiblesOf(value)];
  const owners = new Set<Constructible>();
  let opaque = false;
  for (let owner = pending.pop(); owner !== undefined; owner = pending.pop()) {
    if (owners.has(owner)) continue;
    owners.add(owner);
    const bases = basesOf(owner);
    if (bases === undefined) continue;
    pending.push(...bases.classes);
    opaque ||= bases.other;
  }
  return { owners: [...owners], opaque };
}
