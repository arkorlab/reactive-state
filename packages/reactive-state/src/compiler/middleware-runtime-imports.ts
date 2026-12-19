import {
  type Expression,
  isCallExpression,
  isIdentifier,
  isNoSubstitutionTemplateLiteral,
  isPropertyAccessExpression,
  isStringLiteral,
  type Node,
  type SourceFile,
} from 'typescript/ast';

import { callsRequire, unnamedLoadIn } from './load-specifiers.ts';
import type { ModuleSummary } from './module-summary.ts';

/** Static module evaluation follows ordinary runtime imports and reexports, including empty clauses. */

/**
 * What a module names where it loads one under a name it computes (`import(name)`, `require(name)`),
 * which no walk reads a file of: every part that reaches one is read as reaching the same.
 */
export const COMPUTED_IMPORT = 'import(…)';

/**
 * Whether `callee` is named `require` or `module.require`, whatever the file declares of them — in a helper a `require` loads relative to the file in every ordinary case:
 * CommonJS's own, a bundler's, and the `const require = createRequire(import.meta.url)` of ES
 * modules. One made with another base, or a function or a parameter the file names `require`, is read
 * the same, which may refuse a split that loads other modules: the refusing side, for forms nothing
 * writes.
 */
function isRequire(callee: Expression): boolean {
  return (
    (isIdentifier(callee) && callee.text === 'require') ||
    (isPropertyAccessExpression(callee) &&
      isIdentifier(callee.expression) &&
      callee.expression.text === 'module' &&
      callee.name.text === 'require')
  );
}

/**
 * What a file loads by a call of `require`, wherever it is written, by that name (`isRequire`) or as
 * the global, past what wraps it (`callsRequire`): the module a literal specifier
 * or a template with no substitution names; `COMPUTED_IMPORT` for any other, which names a module no
 * walk can read.
 */
function requiredBy(sourceFile: SourceFile): readonly string[] {
  const specifiers: string[] = [];
  const visit = (node: Node): void => {
    if (isCallExpression(node) && (isRequire(node.expression) || callsRequire(node))) {
      const [specifier] = node.arguments;
      specifiers.push(
        specifier !== undefined &&
          (isStringLiteral(specifier) || isNoSubstitutionTemplateLiteral(specifier))
          ? specifier.text
          : COMPUTED_IMPORT,
      );
    }
    node.forEachChild(visit);
  };
  visit(sourceFile);
  return specifiers;
}

/**
 * The modules a file evaluates as it runs, of its `summary` as `Reach` reads them: ordinary imports
 * and reexports, empty clauses and inline type-only names among them, `import x = require()` and a
 * literal `import()`; a `require` as `Reach` reads it (`required`: where the file declares none of
 * its own, under the names it is bound to); and every call of `require` as it is written
 * (`requiredBy`), whatever the file declares of it. Explicit `import type` and
 * `export type` edges are erased. A specifier the file computes (`import(name)`, `require(name)`), or
 * a pattern it loads by (`import.meta.glob`), names a module no walk can read: it is `COMPUTED_IMPORT`, the same wherever it is written, so two
 * parts that reach one are refused.
 */
export function runtimeModuleSpecifiers(
  sourceFile: SourceFile,
  summary: ModuleSummary,
): readonly string[] {
  return [
    ...[...summary.imports, ...summary.loads].map((each) => each.specifier),
    ...summary.required,
    ...requiredBy(sourceFile),
    ...(unnamedLoadIn(sourceFile) === undefined ? [] : [COMPUTED_IMPORT]),
  ];
}
