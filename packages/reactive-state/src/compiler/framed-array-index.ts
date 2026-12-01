import { type Expression, type Identifier, SyntaxKind } from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { frameBindingOf } from './framed-bindings.ts';
import { constantValue } from './numbers.ts';

/** Native at converts an omitted argument or primitive constant to its truncated numeric index. */
export function selectedArrayIndex(argument: Expression | undefined): number | undefined {
  if (argument === undefined) return 0;
  const value = unwrapped(argument);
  if (
    value.kind === SyntaxKind.NullKeyword ||
    value.kind === SyntaxKind.FalseKeyword ||
    globalPathOf(value)?.join('.') === 'undefined'
  )
    return 0;
  if (value.kind === SyntaxKind.TrueKeyword) return 1;
  const constant = constantValue(value, constantArrayInitializer);
  return constant === undefined ? undefined : Math.trunc(Number(constant)) || 0;
}

/** Only unchanged whole const names supply an exact numeric selector. */
export function constantArrayInitializer(name: Identifier): Expression | undefined {
  const selected = frameBindingOf(name);
  if (selected === undefined || selected.keys.length > 0) return undefined;
  const { binding } = selected;
  const list = binding.parent;
  return /^const\s/u.test(list.getText(binding.getSourceFile())) ? binding.initializer : undefined;
}
