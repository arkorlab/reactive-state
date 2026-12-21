import {
  type Identifier,
  type Statement,
  isVariableStatement,
  isPropertyAccessExpression,
  isElementAccessExpression,
} from 'typescript/ast';

import { literalName, erasedOuter } from './bounded.ts';
import type { FileDeclaration } from './file-declarations.ts';
import { checkFileReads } from './file-reads.ts';
import {
  authorityVisitor,
  browserVisitor,
  Collected,
  type Reads,
  type SideState,
} from './reads.ts';
import { walk, type Space } from './scope.ts';
import { textOf, type Rewrite } from './splice.ts';
import { typeNames } from './type-names.ts';

interface FilePart {
  readonly statements: readonly Statement[];
  readonly imports: Reads;
}

export interface FileParts {
  readonly authority: FilePart;
  readonly browser: Reads;
  readonly client: (props: ReadonlySet<string>) => FilePart;
}

/** Keep reads in a helper out of the component's captures and updater positions.
 * Both walks still share the module and reference checks of the enclosing compile. */
export function fileParts(
  state: SideState,
  entries: ReadonlyMap<string, FileDeclaration>,
): FileParts {
  const { component } = state;
  checkFileReads(component, entries, state.modules.readings.shared.isWrittenAt);
  const local = { ...state, authority: new Collected(), browser: new Collected() };
  const topLevel = new Set(
    [...component.names]
      .filter(([, entry]) => {
        return (
          entry.kind === 'import' ||
          entry.kind === 'intrinsic' ||
          entry.kind === 'file' ||
          entry.kind === 'self'
        );
      })
      .map(([name]) => name),
  );
  const names = { topLevel, declared: component.declared, declaring: component.declaring };
  // Finish the type graph after projection, when the client knows exactly which props it names.
  function complete(
    values: ReadonlySet<string>,
    reads: Reads,
    roots: ReadonlySet<string>,
  ): FilePart {
    const kept = new Set(values);
    const types = new Set([...reads.types, ...roots]);
    for (const name of types) {
      const entry = entries.get(name);
      if (!entry || kept.has(name)) continue;
      if (entry.form !== 'type')
        state.fail(
          'A type query cannot bring a file value onto a side that does not read it.',
          entry.name,
        );
      kept.add(name);
      walk(
        entry.statement,
        names,
        {
          read: (id) => {
            types.add(id.text);
          },
        },
        state.fail,
      );
    }
    const statements: Statement[] = [];
    for (const [name, entry] of entries) if (kept.has(name)) statements.push(entry.statement);
    return { imports: { values: reads.values, types }, statements };
  }
  function collect(side: 'authority' | 'browser'): ReadonlySet<string> {
    const visitor = side === 'authority' ? authorityVisitor(local, false) : browserVisitor(local);
    const reads = state[side];
    const pending = new Set(reads.values.keys());
    for (const name of reads.types) local[side].types.add(name);
    const read = (id: Identifier, space: Space): void => {
      if (space === 'type') local[side].types.add(id.text);
      else if (entries.has(id.text)) pending.add(id.text);
      else visitor.read(id, space);
    };
    const visit = (entry: FileDeclaration): void => {
      walk(
        entry.statement,
        names,
        {
          ...visitor,
          read,
          global: (id) => {
            if (side === 'browser' && usesEnvironment(id))
              state.fail(
                'A file helper that reads the server environment cannot run in the browser.',
                id,
              );
            visitor.global?.(id);
          },
        },
        state.fail,
      );
    };
    for (const name of pending) {
      const entry = entries.get(name);
      if (!entry) continue;
      if (side === 'browser' && entry.form === 'async')
        state.fail('An async file helper runs only on the server.', entry.name);
      visit(entry);
    }
    return pending;
  }
  const authority = complete(collect('authority'), local.authority, typeNames(component.propsType));
  // The component's direct browser reads preceded discovery of server-only dependencies.
  // Check their package identities again with all of the server imports known.
  for (const [name, [first]] of state.browser.values) {
    const entry = component.names.get(name);
    if (first && entry?.kind === 'import' && entry.binding.module.target.kind === 'package') {
      browserVisitor(local).read(first, 'value');
    }
  }
  const browser = collect('browser');
  return {
    authority,
    browser: local.browser,
    client: (props) => complete(browser, local.browser, props),
  };
}

/** Terminate a copied const even when the following statement in its new module changes. */
export function fileLines(part: FilePart | undefined, rewrite?: Rewrite): readonly string[] {
  if (!part) return [];
  return part.statements.map((statement) => {
    const source = statement.getSourceFile();
    const text = rewrite ? textOf(statement, source, rewrite) : statement.getText(source);
    return isVariableStatement(statement) && !text.endsWith(';') ? `${text};` : text;
  });
}

function usesEnvironment(id: Identifier): boolean {
  if (id.text === 'process') return true;
  if (id.text !== 'globalThis') return false;
  const parent = erasedOuter(id).parent;
  if (isElementAccessExpression(parent)) return literalName(parent) === 'process';
  return isPropertyAccessExpression(parent) && parent.name.text === 'process';
}
