import {
  isIdentifier,
  isElementAccessExpression,
  isStringLiteral,
  isNewExpression,
  isPropertyAccessExpression,
  isVariableDeclaration,
  type Expression,
  type PropertyAccessExpression,
  type ElementAccessExpression,
  type Node,
  type SourceFile,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { nextSelection, selectionKey, type Selection } from './cross-native-callables.ts';
import { framedBoundErrorArguments } from './framed-bound-errors.ts';
import type { Modules } from './modules.ts';
import { untrackedAt } from './untracked-reads.ts';

const EVENTS: ReadonlySet<string> = new Set(['Event']);
const FOLLOW_LIMIT = 32;
interface Reading {
  readonly parse: (file: string) => SourceFile;
  readonly targetOf: (specifier: string, from: string) => string | undefined;
}
/** Imported whole native bound instances retain a possible clock read despite opaque exposure. */
function importedEventClock(node: Node, reading: Reading): string | undefined {
  if (
    (!isPropertyAccessExpression(node) && !isElementAccessExpression(node)) ||
    !isIdentifier(node.expression) ||
    !timestampKey(node)
  )
    return undefined;
  const observer = node.expression;
  const source = importedConstruction(observer, reading);
  if (
    source === undefined ||
    !isNewExpression(source) ||
    !isVariableDeclaration(source.parent) ||
    !isIdentifier(source.parent.name)
  )
    return undefined;
  return framedBoundErrorArguments(source, EVENTS) === undefined
    ? undefined
    : 'possible imported Event.timeStamp';
}

/** Only a written literal key adds no computed-key evaluation side effects. */
function timestampKey(node: PropertyAccessExpression | ElementAccessExpression): boolean {
  if (isPropertyAccessExpression(node)) return node.name.text === 'timeStamp';
  return isStringLiteral(node.argumentExpression) && node.argumentExpression.text === 'timeStamp';
}

/** Existing local reads and contextual imported reads share the same module resolution. */
export function contextualUntrackedAt(node: Node, modules: Modules): string | undefined {
  return (
    untrackedAt(node) ??
    importedEventClock(node, {
      parse: (file) => modules.parse(file, false).sourceFile,
      targetOf: (specifier, from) => modules.targetOf(specifier, from).file,
    })
  );
}

/** A construction selected through explicit imports keeps its original lexical scope. */
function importedConstruction(expression: Expression, reading: Reading): Expression | undefined {
  let selected: Selection = { value: expression, keys: [] };
  let imported = false;
  const seen = new Set<Node | string>();
  while (seen.size < FOLLOW_LIMIT) {
    const key = selectionKey(selected);
    if (seen.has(key)) return undefined;
    seen.add(key);
    if (!('value' in selected)) imported = true;
    else if (imported && selected.keys.length === 0 && isNewExpression(unwrapped(selected.value)))
      return unwrapped(selected.value);
    const next = nextSelection(selected, reading);
    if (next === undefined) return undefined;
    selected = next;
  }
  return undefined;
}
