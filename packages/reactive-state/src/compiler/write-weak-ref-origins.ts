import {
  type Expression,
  type ConditionalExpression,
  type Identifier,
  type CallExpression,
  type NewExpression,
  isArrayLiteralExpression,
  isBinaryExpression,
  isCallExpression,
  isConditionalExpression,
  isElementAccessExpression,
  isIdentifier,
  isNewExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedSelectedValues } from './framed-forwarded-selections.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedQuietPrimitive, framedQuietSource } from './framed-native-evaluation.ts';
import { framedLogicalValues } from './framed-native-logical-values.ts';
import { originalNativeReads } from './framed-native-reads.ts';
import { framedCondition, framedNativeConstructor } from './framed-sources.ts';
import { membersOff } from './write-await-selections.ts';
import { knownKeys } from './write-binding-paths.ts';
import { originQuery, returnedContext } from './write-call-returns.ts';
import { readsGlobal } from './write-declarations.ts';
import type { HeldImport } from './write-import-origins.ts';

type Scene = Map<Node, Set<string>> & Parameters<typeof returnedContext>[0];
type Hold = (value: Expression, path: readonly string[], scene: Scene) => readonly HeldImport[];
const WEAK_REF = new Set(['WeakRef']);
const LOGICAL = new Set([
  SyntaxKind.AmpersandAmpersandToken,
  SyntaxKind.BarBarToken,
  SyntaxKind.QuestionQuestionToken,
]);
const LIMIT = 2048;

/** A source-known native dereference retains its original target, not the WeakRef wrapper. */
export function heldByWeakRef(
  value: Expression,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  const call = unwrapped(value);
  if (!isCallExpression(call)) return [];
  const method = unwrapped(call.expression);
  if (!isPropertyAccessExpression(method) && !isElementAccessExpression(method)) return [];
  if (frameMemberName(method) !== 'deref') return [];
  const argumentsRead = framedArgumentPrefix(call, call.arguments, Infinity);
  if (
    argumentsRead.unknown ||
    argumentsRead.alternatives !== undefined ||
    argumentsRead.values.some((item) => !framedQuietPrimitive(item))
  )
    return [];
  const marker = `weak-ref:${originQuery(path, scene)}`;
  if (scene.get(call)?.has(marker) === true) return [];
  const context = returnedContext(scene);
  context.set(call, new Set([...(context.get(call) ?? []), marker]));
  const sources = weakRefSources(method.expression, call);
  const reads = new Set(
    sources
      .filter((source) => quietWeakRefCreation(source))
      .flatMap((source) => [...originalNativeReads(source, call, false)]),
  );
  const quietRead = (name: Identifier): boolean => reads.has(name);
  return sources.flatMap((source) => {
    const target = weakRefTarget(source, call, quietRead);
    return target === undefined ? [] : held(target, path, context);
  });
}

/** Follow whole aliases and finite written data paths at the original dereference. */
function weakRefSources(receiver: Expression, call: CallExpression): readonly NewExpression[] {
  const pending = [receiver];
  const seen = new Set<Expression>();
  const found: NewExpression[] = [];
  while (pending.length > 0 && seen.size < LIMIT) {
    const current = pending.pop();
    if (current === undefined || seen.has(current)) continue;
    seen.add(current);
    const source = framedQuietSource(current, undefined, call.end);
    if (source === undefined) continue;
    if (isConditionalExpression(source)) {
      pending.push(...weakRefBranches(source));
      continue;
    }
    if (isBinaryExpression(source) && LOGICAL.has(source.operatorToken.kind)) {
      pending.push(...(framedLogicalValues(source) ?? []));
      continue;
    }
    if (isNewExpression(source)) {
      found.push(source);
      continue;
    }
    pending.push(...selectedWeakReceivers(source, call));
  }
  return found;
}

/** A known condition selects its original branch; otherwise both remain possible. */
function weakRefBranches(source: ConditionalExpression): readonly Expression[] {
  const condition = framedCondition(source.condition);
  if (condition === true) return [source.whenTrue];
  if (condition === false) return [source.whenFalse];
  return [source.whenTrue, source.whenFalse];
}

/** Select only a completely named literal data path from an unexposed holder. */
function selectedWeakReceivers(source: Expression, call: CallExpression): readonly Expression[] {
  const selection = membersOff(source, []);
  const keys = knownKeys(selection.keys);
  if (keys.length === 0 || keys.length !== selection.keys.length) return [];
  if (framedQuietSource(selection.of, undefined, call.end) === undefined) return [];
  return framedSelectedValues(selection.of, keys, call).flatMap((selected) =>
    selected.keys.length === 0 && literalDataValue(selected.value) ? [selected.value] : [],
  );
}

/** Only a quiet target identifier lets another candidate's constructor read remain inert. */
function quietWeakRefCreation(source: NewExpression): boolean {
  const prefix = framedArgumentPrefix(source, source.arguments ?? [], Infinity);
  const first = prefix.values[0];
  const target = first === undefined ? undefined : unwrapped(first);
  return (
    !prefix.unknown &&
    prefix.alternatives === undefined &&
    target !== undefined &&
    isIdentifier(target) &&
    !readsGlobal(target) &&
    prefix.values.slice(1).every((item) => framedQuietPrimitive(item))
  );
}

/** Only the native target and quiet ignored constructor arguments add a possible holder. */
function weakRefTarget(
  source: NewExpression,
  call: CallExpression,
  quietRead: (name: Identifier) => boolean,
): Expression | undefined {
  if (!framedNativeConstructor(source.expression, WEAK_REF)) return undefined;
  if (!unchangedNativeBind(source.expression, call, WEAK_REF, quietRead)) return undefined;
  const prefix = framedArgumentPrefix(source, source.arguments ?? [], Infinity);
  if (prefix.unknown || prefix.alternatives !== undefined) return undefined;
  if (prefix.values.slice(1).some((item) => !framedQuietPrimitive(item))) return undefined;
  return prefix.values[0];
}

/** A selected literal data slot is distinct from application-defined getter execution. */
function literalDataValue(value: Expression): boolean {
  const parent = value.parent;
  return (
    isPropertyAssignment(parent) ||
    isShorthandPropertyAssignment(parent) ||
    isArrayLiteralExpression(parent)
  );
}
