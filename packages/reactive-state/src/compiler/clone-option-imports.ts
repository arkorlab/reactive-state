import {
  type ExportDeclaration,
  type Expression,
  type Identifier,
  isExportDeclaration,
  isImportDeclaration,
  isNamedExports,
  isNamedImports,
  type Node,
} from 'typescript/ast';

import { exportedValue } from './exported-bindings.ts';
import type { Modules } from './modules.ts';

/** Every importer of this live object and every re-export must keep its transfer list unchanged. */
export function closedCloneOptionImports(
  modules: Modules,
  initial: Expression,
  onlyClones: (name: Identifier) => boolean,
): boolean {
  const imports = modules.runtimeImportSites();
  if (imports === undefined) return false;
  const pending = [initial.getSourceFile().fileName];
  const seen = new Set<string>();
  for (let file = pending.pop(); file !== undefined; file = pending.pop()) {
    if (seen.has(file)) continue;
    seen.add(file);
    const target = file;
    const selected = (name: string): boolean => exportedValue(modules, target, name) === initial;
    const sites = imports.get(file);
    if (sites === undefined) continue;
    for (const site of sites) {
      const kind = sourceUse(site, selected, onlyClones);
      if (kind === 'open') return false;
      if (kind === 'forwarded') pending.push(site.getSourceFile().fileName);
    }
  }
  return true;
}

type Use = 'other' | 'forwarded' | 'open';

/** A namespace or runtime load can expose the whole module. Named imports preserve their identity. */
function sourceUse(
  site: Node,
  selected: (name: string) => boolean,
  onlyClones: (name: Identifier) => boolean,
): Use {
  if (isExportDeclaration(site)) return exportUse(site, selected);
  if (!isImportDeclaration(site)) return 'open';
  const clause = site.importClause;
  if (clause === undefined) return 'other';
  const names: Identifier[] = [];
  if (clause.name !== undefined && selected('default')) names.push(clause.name);
  const named = clause.namedBindings;
  if (named !== undefined && !isNamedImports(named)) return 'open';
  if (named !== undefined)
    names.push(
      ...named.elements.flatMap((entry) =>
        !entry.isTypeOnly && selected((entry.propertyName ?? entry.name).text) ? [entry.name] : [],
      ),
    );
  if (names.some((name) => !onlyClones(name))) return 'open';
  return names.some((name) => exportsLocalName(name)) ? 'forwarded' : 'other';
}

/** Named re-exports forward only the selected live binding. A namespace exposes every export. */
function exportUse(site: ExportDeclaration, selected: (name: string) => boolean): Use {
  const clause = site.exportClause;
  if (clause === undefined) return 'forwarded';
  if (!isNamedExports(clause)) return 'open';
  return clause.elements.some(
    (entry) => !entry.isTypeOnly && selected((entry.propertyName ?? entry.name).text),
  )
    ? 'forwarded'
    : 'other';
}

/** A local export clause can give a checked import another public name. */
function exportsLocalName(name: Identifier): boolean {
  return name.getSourceFile().statements.some((statement) => {
    if (
      !isExportDeclaration(statement) ||
      statement.isTypeOnly ||
      statement.moduleSpecifier !== undefined
    )
      return false;
    const clause = statement.exportClause;
    return (
      clause !== undefined &&
      isNamedExports(clause) &&
      clause.elements.some(
        (entry) => !entry.isTypeOnly && (entry.propertyName ?? entry.name).text === name.text,
      )
    );
  });
}
