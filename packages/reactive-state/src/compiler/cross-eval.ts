import {
  isAwaitExpression,
  isCallExpression,
  isIdentifier,
  type Identifier,
  type Node,
  type SourceFile,
} from 'typescript/ast';

import { useOf } from './code-globals.ts';
import { runsPerCall } from './kept-code.ts';
import {
  declaringOf,
  importedAt,
  importsIn,
  readsGlobal,
  visibleDeclarationAt,
} from './write-declarations.ts';
import { callsRequire } from './write-module-loads.ts';
import { type HeldImport, heldByValue } from './write-origins.ts';

/** Whether `node` reads global eval for a direct, request-time call with its lexical environment. */
export function callsDirectEval(node: Node, lateInitialization = false): boolean {
  if (!isIdentifier(node) || node.text !== 'eval' || !readsGlobal(node)) return false;
  const { at, parent } = useOf(node);
  return (
    isCallExpression(parent) &&
    parent.expression === at &&
    parent.questionDotToken === undefined &&
    (lateInitialization || runsPerCall(parent))
  );
}

/** Each source file's literal module loads, read through the existing source-value traversal. */
const LOADED = new WeakMap<SourceFile, readonly HeldImport[]>();

interface HeldBinding {
  readonly at: Identifier;
  readonly owner: Node;
}

/** One source identifier for each lexical binding the existing origin traversal can follow. */
const BINDINGS = new WeakMap<SourceFile, readonly HeldBinding[]>();

/** The owning declaration stays stable across different occurrences of the same binding. */
function bindingOwner(declared: ReturnType<typeof declaringOf>): Node | undefined {
  return declared?.variable ?? declared?.alias ?? declared?.own ?? declared?.namespaces?.[0];
}

/** Binding names are indexed once; property names alone cannot introduce a lexical value. */
function bindingsIn(sourceFile: SourceFile): readonly HeldBinding[] {
  const cached = BINDINGS.get(sourceFile);
  if (cached !== undefined) return cached;
  const found: HeldBinding[] = [];
  const owners = new Map<Node, Set<string>>();
  const visit = (at: Node): void => {
    if (isIdentifier(at)) {
      const owner = bindingOwner(declaringOf(at));
      if (owner !== undefined) {
        const names = owners.get(owner) ?? new Set<string>();
        if (!names.has(at.text)) {
          found.push({ at, owner });
          names.add(at.text);
          owners.set(owner, names);
        }
      }
    }
    at.forEachChild(visit);
  };
  sourceFile.forEachChild(visit);
  BINDINGS.set(sourceFile, found);
  return found;
}

/** Imports loaded by source-visible require or awaited values, with ordinary calls still opaque. */
function loadedIn(sourceFile: SourceFile): readonly HeldImport[] {
  let loaded = LOADED.get(sourceFile);
  if (loaded === undefined) {
    const found: HeldImport[] = [];
    const visit = (node: Node): void => {
      if (callsRequire(node) || isAwaitExpression(node)) found.push(...heldByValue(node, []));
      node.forEachChild(visit);
    };
    sourceFile.forEachChild(visit);
    loaded = found;
    LOADED.set(sourceFile, loaded);
  }
  return loaded;
}

/** Runtime imports arbitrary direct eval may mutate, without interpreting the text it runs. */
export function evaluatedImportsAt(node: Node, lateInitialization = false): readonly HeldImport[] {
  if (!callsDirectEval(node, lateInitialization)) return [];
  const sourceFile = node.getSourceFile();
  const visible: HeldImport[] = [];
  for (const [name, imported] of importsIn(sourceFile)) {
    if (importedAt(node, name) === imported) visible.push({ imported, path: [] });
  }
  const aliases = bindingsIn(sourceFile).flatMap(({ at, owner }) =>
    bindingOwner(visibleDeclarationAt(node, at.text)) === owner ? heldByValue(at, []) : [],
  );
  return [...visible, ...aliases, ...loadedIn(sourceFile)];
}
