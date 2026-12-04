import { type Expression, isIdentifier, isVariableDeclaration } from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { constantOf } from './declared-names.ts';
import { declaringOf } from './write-declarations.ts';
import { keyName } from './write-member-names.ts';

/** The name a key `key` the code writes or a `const` holds spells; none of another. */
export function keySpelled(key: Expression): string | undefined {
  const at = unwrapped(key);
  const variable = isIdentifier(at) ? declaringOf(at)?.variable : undefined;
  const held =
    variable !== undefined &&
    isVariableDeclaration(variable) &&
    isIdentifier(variable.name) &&
    constantOf(variable)
      ? variable.initializer
      : undefined;
  return keyName(held ?? at);
}
