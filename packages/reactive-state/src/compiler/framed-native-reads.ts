import {
  type CallExpression,
  type Expression,
  type Identifier,
  type Node,
  isElementAccessExpression,
  isIdentifier,
  isNewExpression,
  isPropertyAccessExpression,
  isVariableDeclaration,
  isVariableDeclarationList,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { frameBindingOf } from './framed-bindings.ts';
import { framedQuietSource } from './framed-native-evaluation.ts';

/** Only the exact native initializer reads selected by this receiver and callable are quiet. */
export function originalNativeReads(
  receiver: Expression,
  call: CallExpression,
  borrowed: boolean,
): Set<Identifier> {
  const found = new Set<Identifier>();
  const source = framedQuietSource(receiver, undefined, call.end);
  if (source !== undefined && isNewExpression(source)) nativeAliasReads(source.expression, found);
  if (!borrowed) return found;
  const callee = unwrapped(call.expression);
  let target: Expression | undefined;
  if (globalPathOf(callee)?.join('.') === 'Reflect.apply') target = call.arguments[0];
  else if (isPropertyAccessExpression(callee) || isElementAccessExpression(callee))
    target = callee.expression;
  if (target !== undefined) nativeAliasReads(target, found);
  return found;
}

/** Follow whole const aliases without treating any unrelated read as a native proof. */
function nativeAliasReads(expression: Expression, found: Set<Identifier>): void {
  let value = unwrapped(expression);
  const seen = new Set<Node>();
  while (!seen.has(value)) {
    seen.add(value);
    if (isPropertyAccessExpression(value) || isElementAccessExpression(value)) {
      value = unwrapped(value.expression);
      continue;
    }
    if (!isIdentifier(value)) return;
    found.add(value);
    const selection = frameBindingOf(value);
    const binding = selection?.binding;
    if (
      binding === undefined ||
      selection === undefined ||
      selection.keys.length > 0 ||
      !isVariableDeclaration(binding) ||
      !isVariableDeclarationList(binding.parent) ||
      !/^const\b/u.test(binding.parent.getText(binding.getSourceFile())) ||
      binding.initializer === undefined
    )
      return;
    value = unwrapped(binding.initializer);
  }
}
