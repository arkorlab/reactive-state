import path from 'node:path';

import {
  API,
  DiagnosticCategory,
  JsxEmit,
  type RetainedSourceFile,
  ScriptKind,
} from 'typescript/sync';

import { ReactiveCompileError } from './errors.ts';
import { defaultTypeSession, type TypeSession } from './type-checker.ts';

/**
 * TypeScript 7's compiler, through the API 7.1 publishes: `typescript/sync` starts the native
 * compiler as a child process and speaks to it over pipes, and `typescript/ast` reads the syntax
 * trees it hands back. One `API` serves any number of compiles; it holds a process until it is
 * disposed, so whoever opens one disposes of it (`using`).
 */
export function openTypeScript(cwd: string = process.cwd()): API {
  return new API({ cwd });
}

/** A diagnostic's category is a number on the wire; `DiagnosticCategory` is the enum it names. */
const ERROR: number = DiagnosticCategory.Error;

/** How a module's file is parsed, by its extension. */
const KINDS: ReadonlyMap<string, ScriptKind> = new Map([
  ['.cjs', ScriptKind.JS],
  ['.cts', ScriptKind.TS],
  ['.js', ScriptKind.JS],
  ['.jsx', ScriptKind.JSX],
  ['.mjs', ScriptKind.JS],
  ['.mts', ScriptKind.TS],
  ['.ts', ScriptKind.TS],
  ['.tsx', ScriptKind.TSX],
]);

/** Whether a file is one the compile can parse: TypeScript or JavaScript, with or without JSX. */
export function isScript(file: string): boolean {
  return KINDS.has(path.extname(file));
}

/**
 * Parses a module of the application's: `fileName` names it, and its extension says how it is
 * parsed. The source file is held by the compiler process until the lease returned is disposed.
 * Its text is recorded with `session`, a compile's, else the `API`'s own, whose program the checker
 * reads the module's declared types in (`framedChecked`).
 */
export function parseModule(
  api: API,
  fileName: string,
  source: string,
  session: TypeSession = defaultTypeSession(api),
): RetainedSourceFile {
  const parsed = parseModuleSyntax(api, fileName, source);
  session.add(parsed.sourceFile, fileName, source);
  return parsed;
}

/** A syntax-only scan does not add unrelated files to the compiler's checker program. */
export function parseModuleSyntax(api: API, fileName: string, source: string): RetainedSourceFile {
  const kind = KINDS.get(path.extname(fileName)) ?? ScriptKind.TSX;
  return api.createSourceFile(fileName, source, { scriptKind: kind });
}

/**
 * Refuses invalid syntax in a component, custom hook, or module of server operations with
 * TypeScript's own diagnostic. `transpileModule` reports what the parser found. `name` is how
 * the diagnostic names the module. For modules the compile only classifies, the application's
 * own build reports the errors.
 */
export function checkSyntax(api: API, fileName: string, source: string, name: string): void {
  const parsed = api.transpileModule(source, {
    compilerOptions: { jsx: JsxEmit.Preserve },
    fileName,
    reportDiagnostics: true,
  });
  const error = parsed.diagnostics?.find((diagnostic) => diagnostic.category === ERROR);
  if (error !== undefined) {
    throw new ReactiveCompileError(error.text, {
      fileName: name,
      position: error.startPosition ?? { character: 0, line: 0 },
    });
  }
}
