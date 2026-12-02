import {
  type Expression,
  type Identifier,
  isIdentifier,
  isOmittedExpression,
  isVoidExpression,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { frameBindingOf } from './framed-bindings.ts';
import { constantValue } from './numbers.ts';

/** Native at converts an omitted argument or primitive constant to its truncated numeric index. */
export function selectedArrayIndex(argument: Expression | undefined): number | undefined {
  return arrayIntegerBound(argument, 0);
}

/** The native integer conversion, with a per-slot default for an omitted or undefined input. */
export function arrayIntegerBound(
  argument: Expression | undefined,
  fallback: number | undefined,
): number | undefined {
  if (argument === undefined || isOmittedExpression(argument)) return fallback;
  const value = writtenArrayBound(argument);
  if (isVoidExpression(value) || globalPathOf(value)?.join('.') === 'undefined') return fallback;
  if (value.kind === SyntaxKind.NullKeyword || value.kind === SyntaxKind.FalseKeyword) return 0;
  if (value.kind === SyntaxKind.TrueKeyword) return 1;
  const constant = constantValue(value, constantArrayInitializer);
  return constant === undefined ? undefined : Math.trunc(Number(constant)) || 0;
}

/** A const alias may end at a primitive that the numeric constant reader does not accept. */
function writtenArrayBound(argument: Expression): Expression {
  let value = unwrapped(argument);
  const seen = new Set<Identifier>();
  while (isIdentifier(value) && !seen.has(value)) {
    seen.add(value);
    const initializer = constantArrayInitializer(value);
    if (initializer === undefined) break;
    value = unwrapped(initializer);
  }
  return value;
}

/** Only unchanged whole const names supply an exact numeric selector. */
export function constantArrayInitializer(name: Identifier): Expression | undefined {
  const selected = frameBindingOf(name);
  if (selected === undefined || selected.keys.length > 0) return undefined;
  const { binding } = selected;
  const list = binding.parent;
  return /^const\s/u.test(list.getText(binding.getSourceFile())) ? binding.initializer : undefined;
}
