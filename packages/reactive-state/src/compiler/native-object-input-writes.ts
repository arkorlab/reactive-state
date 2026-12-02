import {
  type Node,
  type SourceFile,
  isAssignmentOperator,
  isBinaryExpression,
  isDeleteExpression,
  isElementAccessExpression,
  isPostfixUnaryExpression,
  isPrefixUnaryExpression,
  isPropertyAccessExpression,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { declaredName } from './cross-declarations.ts';
import { frameMemberName } from './framed-bindings.ts';
import { isScript } from './typescript.ts';

/** Existing imported-write selections, including startup effects, protect a primitive-box proof. */

export interface ObjectInputWrite {
  readonly holder: string;
  readonly name: string;
  readonly path: readonly (string | undefined)[];
}

interface Reading {
  readonly parse: (file: string) => SourceFile;
}

interface Input {
  readonly local?: true;
  readonly holder: string;
  readonly name: string;
  readonly path: readonly string[];
}

type Collect = () => readonly ObjectInputWrite[];
type Paths = ReadonlyMap<string, readonly (readonly (string | undefined)[])[]>;
type Index = ReadonlyMap<string, Paths>;
const PENDING = new WeakMap<Reading, Collect>();
const WRITES = new WeakMap<Reading, Index | null>();
const ALIASES = new WeakMap<Reading, Map<string, string>>();

/** Registers the compile-local write collector so primitive-box proofs build it on first query. */
export function prepareObjectInputWrites(reading: Reading, collect: Collect): void {
  WRITES.delete(reading);
  ALIASES.set(reading, new Map());
  PENDING.set(reading, collect);
}

/** Builds the complete write index once, suppressing recursive boxing proofs while collecting. */
function indexOf(reading: Reading): Index | null | undefined {
  if (WRITES.has(reading)) return WRITES.get(reading);
  const collect = PENDING.get(reading);
  if (collect === undefined) return undefined;
  PENDING.delete(reading);
  WRITES.set(reading, null);
  const grouped = new Map<string, Map<string, Map<string, readonly (string | undefined)[]>>>();
  for (const write of collect()) {
    const names =
      grouped.get(write.holder) ?? new Map<string, Map<string, readonly (string | undefined)[]>>();
    const selections = new Set([bindingName(write.holder, write.name, reading), write.name]);
    for (const name of selections) {
      const paths = names.get(name) ?? new Map<string, readonly (string | undefined)[]>();
      paths.set(JSON.stringify(write.path), write.path);
      names.set(name, paths);
    }
    grouped.set(write.holder, names);
  }
  const index = new Map<string, Paths>();
  for (const [holder, names] of grouped)
    index.set(holder, new Map([...names].map(([name, paths]) => [name, [...paths.values()]])));
  WRITES.set(reading, index);
  return index;
}

/** A result observed during collection is never cached as a completed primitive-box proof. */
export function objectInputIndexReady(reading: Reading): boolean {
  const index = indexOf(reading);
  return index !== undefined && index !== null;
}

/** A strict descendant write cannot replace a primitive input; an input or ancestor write can. */
export function objectInputStable(input: Input, reading: Reading): boolean {
  const index = indexOf(reading);
  if (index === undefined || index === null) return false;
  const names = index.get(input.holder);
  if (names === undefined) return true;
  const selected =
    input.local === true ? input.name : bindingName(input.holder, input.name, reading);
  const direct = names.get(selected) ?? [];
  if (direct.some((path) => overlaps(path, input.path))) return false;
  return !(names.get('*') ?? []).some((path) => {
    const [name, ...rest] = path;
    return (
      (name === undefined || bindingName(input.holder, name, reading) === selected) &&
      overlaps(rest, input.path)
    );
  });
}

/** Export aliases and lexical local names retain one source binding, cached within this reading. */
function bindingName(holder: string, name: string, reading: Reading): string {
  if (name === '*' || !isScript(holder)) return name;
  const key = JSON.stringify([holder, name]);
  const cache = ALIASES.get(reading) ?? new Map<string, string>();
  ALIASES.set(reading, cache);
  const found = cache.get(key);
  if (found !== undefined) return found;
  const selected = declaredName(reading.parse(holder), name)?.text ?? name;
  cache.set(key, selected);
  return selected;
}

/** Unknown written keys overlap any matching input prefix, while deeper members retain their boundary. */
function overlaps(written: readonly (string | undefined)[], input: readonly string[]): boolean {
  return (
    written.length <= input.length &&
    written.every((key, index) => key === undefined || key === input[index])
  );
}

/** Assignment, update and deletion retain their written final member beside the existing receiver path. */
export function objectInputWrittenKey(node: Node): string | undefined {
  const written = writtenOperand(node);
  if (written === undefined) return undefined;
  const target = unwrapped(written);
  return isPropertyAccessExpression(target) || isElementAccessExpression(target)
    ? frameMemberName(target)
    : undefined;
}

/** Only operators that change their operand can replace an input member. */
function writtenOperand(node: Node) {
  if (isBinaryExpression(node))
    return isAssignmentOperator(node.operatorToken.kind) ? node.left : undefined;
  if (isDeleteExpression(node)) return node.expression;
  return (isPrefixUnaryExpression(node) || isPostfixUnaryExpression(node)) &&
    (node.operator === SyntaxKind.PlusPlusToken || node.operator === SyntaxKind.MinusMinusToken)
    ? node.operand
    : undefined;
}
