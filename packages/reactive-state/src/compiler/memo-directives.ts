import {
  isExpressionStatement,
  isStringLiteral,
  type SourceFile,
  type Statement,
} from 'typescript/ast';

/**
 * The React Compiler's directives a `.reactive.tsx` component may give — `'use memo'` and
 * `'use no memo'`, in the directive prologue of its file or of its component's body — which the
 * compile carries to the Client Components it writes of the component, where the React Compiler of
 * the application's bundler reads them (Next.js's `reactCompiler`, vinext's `react.compiler`):
 *
 * - `'use no memo'`, at the top of the client's module, after its `'use client'`: the React
 *   Compiler compiles nothing of a module that opts out there, as of a function that does;
 * - `'use memo'`, at the top of each component function the client's module declares — its own,
 *   its controls', its regions', its private children's — as the React Compiler reads an opt-in of
 *   a function's body alone, and compiles a function that has one, whatever it is, in every mode:
 *   no other function of the module is given one.
 *
 * Of both, `'use no memo'` applies, as the React Compiler reads them: it takes precedence over any
 * opt-in. A server part, a view and a root are no Client Component's, which the React Compiler
 * compiles none of: none is given either. Any other string at the top of the file is code beside
 * the component, refused as before (`analyzeComponent`); one at the top of the body is code of the
 * server part, as before.
 */

/** A directive of the React Compiler's that a component may give. */
export type MemoDirective = 'use memo' | 'use no memo';

/** The React Compiler's opt-in, which it reads of a function's body alone. */
const OPT_IN = 'use memo' satisfies MemoDirective;

/** Its opt-out, which takes precedence over any opt-in, of a module or of a function. */
const OPT_OUT = 'use no memo' satisfies MemoDirective;

/** Whether `text`, a directive as it is written, is one of the React Compiler's a component gives. */
function isMemoDirective(text: string): text is MemoDirective {
  return text === OPT_IN || text === OPT_OUT;
}

/** What a directive prologue holds of the React Compiler's directives. */
export interface MemoDirectives {
  /** Each statement of the prologue that is one of them. */
  readonly statements: ReadonlySet<Statement>;
  /** The one that applies of them: `'use no memo'` over `'use memo'`; none of none. */
  readonly directive: MemoDirective | undefined;
}

/**
 * The text of `statement` where it is a directive, as it is written between its quotes; none where
 * it is no string statement, which ends a directive prologue.
 */
export function directiveText(statement: Statement, sourceFile: SourceFile): string | undefined {
  if (!isExpressionStatement(statement) || !isStringLiteral(statement.expression)) {
    return undefined;
  }
  // As written: the React Compiler compares a directive's raw value, which no escape changes.
  return statement.expression.getText(sourceFile).slice(1, -1);
}

/** The React Compiler's directives in the directive prologue of `statements`. */
export function memoDirectivesOf(
  statements: readonly Statement[],
  sourceFile: SourceFile,
): MemoDirectives {
  const found = new Set<Statement>();
  let directive: MemoDirective | undefined;
  for (const statement of statements) {
    const text = directiveText(statement, sourceFile);
    if (text === undefined) {
      break;
    }
    if (isMemoDirective(text)) {
      found.add(statement);
      directive = directive === OPT_OUT ? directive : text;
    }
  }
  return { directive, statements: found };
}

/** The directive that applies of the file's and the body's: `'use no memo'` over `'use memo'`. */
export function appliedMemo(
  file: MemoDirective | undefined,
  body: MemoDirective | undefined,
): MemoDirective | undefined {
  return file === OPT_OUT ? file : (body ?? file);
}

/** What a client's module is written of, of the component: the directive that applies, if any. */
interface Memoized {
  readonly memo?: MemoDirective | undefined;
}

/** The lines a client's module opens with after its `'use client'`: `'use no memo'`, of an opt-out. */
export function memoModuleLines({ memo }: Memoized): readonly string[] {
  return memo === OPT_OUT ? [`'${OPT_OUT}';`] : [];
}

/**
 * The lines each component function of a client's module opens its body with, at `indent`:
 * `'use memo'`, of an opt-in.
 */
export function memoFunctionLines({ memo }: Memoized, indent: string): readonly string[] {
  return memo === OPT_IN ? [`${indent}'${OPT_IN}';`] : [];
}
