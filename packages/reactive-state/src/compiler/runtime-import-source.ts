import { readFileSync } from 'node:fs';

import type { SourceFile } from 'typescript/ast';
import type { API } from 'typescript/sync';

import { GENERATED } from './app-route.ts';
import type { ParsedModule } from './modules.ts';
import { DECLARATION_FILE } from './type-checker.ts';
import { parseModuleSyntax } from './typescript.ts';

/** Syntax checked for imported clone options stays separate from emitted build inputs.
 * A cached build must still validate sources outside its initial directory walk.
 */
export class RuntimeImportSources {
  readonly #validation = new Map<string, string>();
  readonly #api: API;
  readonly #stack: DisposableStack;
  #covered: ReadonlySet<string> | undefined;
  readonly roots: readonly string[] | undefined;

  constructor(api: API, stack: DisposableStack, scripts: readonly string[] | undefined) {
    this.#api = api;
    this.#stack = stack;
    this.roots = scripts;
  }

  /** Add import-only files beyond the build's own source walk to the checker's validation inputs. */
  *validationReads(
    checkerReads: ReadonlyMap<string, string>,
  ): IterableIterator<readonly [string, string]> {
    yield* checkerReads;
    yield* this.#validation;
  }

  /** Generated and declaration files have no application runtime sites. An unread file leaves them unknown. */
  read(file: string, known: ParsedModule | undefined): SourceFile | null | undefined {
    if (DECLARATION_FILE.test(file)) return null;
    let text: string;
    try {
      text = known?.text ?? readFileSync(file, 'utf8');
    } catch {
      return undefined;
    }
    this.#covered ??= new Set(this.roots);
    if (!this.#covered.has(file)) this.#validation.set(file, text);
    if (text.startsWith(GENERATED)) return null;
    return (
      known?.sourceFile ?? this.#stack.use(parseModuleSyntax(this.#api, file, text)).sourceFile
    );
  }
}
