import {
  type CallExpression,
  type Expression,
  isCallExpression,
  isTaggedTemplateExpression,
  type Node,
  type TaggedTemplateExpression,
} from 'typescript/ast';

/** Explicit source invocation, with the same method receiver for calls and template tags. */
export type Invocation = CallExpression | TaggedTemplateExpression;

export function isInvocation(node: Node): node is Invocation {
  return isCallExpression(node) || isTaggedTemplateExpression(node);
}

/** The invoked value; call arguments and template substitutions keep their separate syntax. */
export function calleeOf(invocation: Invocation): Expression {
  return isCallExpression(invocation) ? invocation.expression : invocation.tag;
}
