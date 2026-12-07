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
interface Registration {
  readonly aliases: Map<string, string>;
  collect?: Collect;
  index: Index | null;
}

const REGISTRATIONS = new WeakMap<Reading, Registration>();

/** Registers the compile-local write collector so primitive-box proofs build it on first query. */
export function prepareObjectInputWrites(reading: Reading, collect: Collect): void {
  REGISTRATIONS.set(reading, { collect, index: null, aliases: new Map() });
}

/** Builds the complete write index once, suppressing recursive boxing proofs while collecting. */
function indexOf(reading: Reading): Index | null | undefined {
  const registration = REGISTRATIONS.get(reading);
  const collect = registration?.collect;
  if (registration === undefined || collect === undefined) return registration?.index;
  delete registration.collect;
  try {
    registration.index = indexWrites(reading, collect());
  } catch (error) {
    registration.collect = collect;
    throw error;
  }
  return REGISTRATIONS.get(reading) === registration ? registration.index : null;
}

function indexWrites(reading: Reading, writes: readonly ObjectInputWrite[]): Index {
  const grouped = new Map<string, Map<string, Map<string, readonly (string | undefined)[]>>>();
  for (const write of writes) {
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
  const cache = REGISTRATIONS.get(reading)?.aliases;
  const found = cache?.get(key);
  if (found !== undefined) return found;
  const selected = declaredName(reading.parse(holder), name)?.text ?? name;
  cache?.set(key, selected);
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
