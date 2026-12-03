import {
  isClassStaticBlockDeclaration,
  isConditionalExpression,
  isIfStatement,
  isSourceFile,
  type Node,
} from 'typescript/ast';

import { isAnswering } from './answers.ts';
import { framedCondition } from './framed-sources.ts';

/** The arm a written constant condition rules out; unknown conditions retain both arms. */
export function unselectedBranch(node: Node): Node | undefined {
  if (isIfStatement(node)) {
    const condition = framedCondition(node.expression);
    if (condition === undefined) return undefined;
    return condition ? node.elseStatement : node.thenStatement;
  }
  if (isConditionalExpression(node)) {
    const condition = framedCondition(node.condition);
    if (condition === undefined) return undefined;
    return condition ? node.whenFalse : node.whenTrue;
  }
  return undefined;
}

/** A source-proven unselected if or conditional arm cannot supply a receiver. */
export function framedPossibleBranch(node: Node): boolean {
  for (let parent = node.parent, within = node; ; within = parent, parent = parent.parent) {
    if (isSourceFile(parent) || isAnswering(parent) || isClassStaticBlockDeclaration(parent))
      return true;
    if (within === unselectedBranch(parent)) return false;
  }
}

/** Two arms of the same source choice cannot both run on one pass. */
export function framedOpposingBranches(write: Node, read: Node, owner: Node): boolean {
  for (let part = write; part !== owner; part = part.parent) {
    const other = opposingArm(part);
    if (other !== undefined && other.pos <= read.pos && read.end <= other.end) return true;
  }
  return false;
}

function opposingArm(part: Node): Node | undefined {
  const { parent } = part;
  if (isIfStatement(parent)) {
    if (Object.is(part, parent.thenStatement)) return parent.elseStatement;
    if (Object.is(part, parent.elseStatement)) return parent.thenStatement;
  }
  if (isConditionalExpression(parent)) {
    if (Object.is(part, parent.whenTrue)) return parent.whenFalse;
    if (Object.is(part, parent.whenFalse)) return parent.whenTrue;
  }
  return undefined;
}
