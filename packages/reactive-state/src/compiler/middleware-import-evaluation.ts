import { SyntaxKind } from 'typescript/ast';

import type { ImportBinding } from './imports.ts';
import type { MiddlewareParts, Part } from './middleware-parts.ts';
import type { MiddlewareNames } from './middleware-reads.ts';

/** Runtime module evaluation no extracted middleware part may silently discard. */

function identityOf(binding: ImportBinding): string {
  return binding.module.target.file ?? binding.module.specifier;
}

/** A selected binding evaluates unless its entire import declaration is explicitly erased. */
export function middlewareEvaluatedImports(
  part: Part | undefined,
  names: MiddlewareNames,
  contextTypes: ReadonlySet<string> | undefined,
): readonly ImportBinding[] {
  if (part === undefined) return [];
  const typedContext = names.context !== undefined && part.context.length > 0;
  return [...names.imports].flatMap(([name, binding]) => {
    return binding.module.declaration.importClause?.phaseModifier !== SyntaxKind.TypeKeyword &&
      (part.values.has(name) ||
        part.types.has(name) ||
        (typedContext && contextTypes?.has(name) === true))
      ? [binding]
      : [];
  });
}

/** The modules whose evaluation the emitted parts retain, including their written context types. */
function evaluatedModules(
  parts: MiddlewareParts,
  names: MiddlewareNames,
  contextTypes: ReadonlySet<string> | undefined,
): ReadonlySet<string> {
  const evaluated = new Set<string>();
  const selected = [
    { part: parts.guard, types: contextTypes },
    { part: parts.before, types: contextTypes },
    { part: parts.after, types: undefined },
  ];
  for (const { part, types } of selected) {
    for (const binding of middlewareEvaluatedImports(part, names, types)) {
      evaluated.add(identityOf(binding));
    }
  }
  return evaluated;
}

/** Source dependencies initialized by emitted parts, separate from the uncalled middleware body. */
export function middlewareInitializationFiles(
  parts: MiddlewareParts,
  names: MiddlewareNames,
  contextTypes: ReadonlySet<string> | undefined,
): readonly string[] {
  const evaluated = evaluatedModules(parts, names, contextTypes);
  const files = new Set<string>();
  for (const binding of names.imports.values()) {
    const { file } = binding.module.target;
    if (file !== undefined && evaluated.has(identityOf(binding))) files.add(file);
  }
  return [...files];
}

/** Each source runtime module must retain evaluation on a side the split actually selects. */
export function checkImportEvaluation(
  parts: MiddlewareParts,
  names: MiddlewareNames,
  contextTypes: ReadonlySet<string> | undefined,
): void {
  const evaluated = evaluatedModules(parts, names, contextTypes);
  for (const binding of names.imports.values()) {
    if (
      binding.module.declaration.importClause?.phaseModifier !== SyntaxKind.TypeKeyword &&
      !evaluated.has(identityOf(binding))
    ) {
      names.fail(
        `The runtime import of \`${binding.module.specifier}\` runs in the source middleware, but no extracted part retains its evaluation. Read an imported binding in the part that must run it, or use an explicit \`import type\` for an erased dependency.`,
        binding.name,
      );
    }
  }
}
