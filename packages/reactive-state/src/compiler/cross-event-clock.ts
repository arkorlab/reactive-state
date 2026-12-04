import {
  type Expression,
  isNewExpression,
  type NewExpression,
  type Node,
  type SourceFile,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { nextSelection, selectionKey, type Selection } from './cross-native-callables.ts';
import { framedNativeErrorCreation } from './framed-receivers.ts';
import type { Modules } from './modules.ts';
import { EVENT_CLASSES, eventTimestampReceiver } from './timed-events.ts';
import { untrackedAt } from './untracked-reads.ts';

const FOLLOW_LIMIT = 32;
interface Reading {
  readonly parse: (file: string) => SourceFile;
  readonly targetOf: (specifier: string, from: string) => string | undefined;
}
/** A native event constructed in the imported module retains its creation timestamp. */
function importedEventClock(node: Node, reading: Reading): string | undefined {
  const receiver = eventTimestampReceiver(node);
  if (receiver === undefined) return undefined;
  const source = importedConstruction(receiver, reading);
  if (source === undefined) return undefined;
  return framedNativeErrorCreation(source, EVENT_CLASSES)
    ? 'possible imported Event.timeStamp'
    : undefined;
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
function importedConstruction(expression: Expression, reading: Reading): NewExpression | undefined {
  let selected: Selection = { value: expression, keys: [] };
  let imported = false;
  const seen = new Set<Node | string>();
  while (seen.size < FOLLOW_LIMIT) {
    const key = selectionKey(selected);
    if (seen.has(key)) return undefined;
    seen.add(key);
    if (!('value' in selected)) imported = true;
    else if (imported && selected.keys.length === 0) {
      const value = unwrapped(selected.value);
      if (isNewExpression(value)) return value;
    }
    const next = nextSelection(selected, reading);
    if (next === undefined) return undefined;
    selected = next;
  }
  return undefined;
}
