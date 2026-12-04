import { readFileSync } from 'node:fs';

import type { SourceFile } from 'typescript/ast';
import type { API } from 'typescript/sync';

import { GENERATED } from './app-route.ts';
import type { ParsedModule } from './modules.ts';
import { DECLARATION_FILE } from './type-checker.ts';
import { parseModuleSyntax } from './typescript.ts';

/** A syntax-only import scan keeps unrelated files outside the build inputs and checker program.
 * Generated and declaration files have no application runtime sites. An unread file leaves them unknown.
 */
export function runtimeImportSource(
  api: API,
  stack: DisposableStack,
  file: string,
  known: ParsedModule | undefined,
): SourceFile | null | undefined {
  if (DECLARATION_FILE.test(file)) return null;
  if (known !== undefined) return known.text.startsWith(GENERATED) ? null : known.sourceFile;
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
  if (text.startsWith(GENERATED)) return null;
  return stack.use(parseModuleSyntax(api, file, text)).sourceFile;
}
