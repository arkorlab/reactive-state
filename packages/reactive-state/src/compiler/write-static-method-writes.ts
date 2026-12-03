import {
  type CallExpression,
  type ClassLikeDeclaration,
  isClassDeclaration,
  isClassExpression,
  isElementAccessExpression,
  isMethodDeclaration,
  isPropertyAccessExpression,
  isSourceFile,
  type MethodDeclaration,
  type Node,
  type SourceFile,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { candidatesOf } from './class-candidates.ts';
import { keyOf } from './class-member-entries.ts';
import { framedPossibleBranch } from './framed-branches.ts';
import { framedMemberNames } from './framed-keys.ts';
import { immediateBody } from './immediate-body.ts';
import { writtenInputs } from './write-constructor-inputs.ts';
import { staticOrPrototypeMethods } from './write-deletion-calls.ts';
import { helperAt, helperFieldValues } from './write-instance-helper-inputs.ts';
import { type MemberGiven, staticMethodWrites } from './write-members.ts';
import { observedCallSites } from './write-observed-call-sites.ts';
import { type DeletionOrder, statementSequencePoint } from './write-property-deletions.ts';
import { staticOwner } from './write-statics.ts';

type Key = string | undefined;

export interface CalledStaticWrite {
  readonly write: MemberGiven;
  readonly sites: readonly { readonly node: Node; readonly order: DeletionOrder }[];
}

type ClassWrites = Map<Key, CalledStaticWrite[]>;
type FileWrites = ReadonlyMap<ClassLikeDeclaration, ClassWrites>;
const CALLS = new WeakMap<SourceFile, FileWrites>();

/** A static method's writes belong to the class that supplied its receiver. */
export function calledStaticWrites(
  owner: ClassLikeDeclaration,
): ReadonlyMap<Key, readonly CalledStaticWrite[]> | undefined {
  const file = owner.getSourceFile();
  const indexed = CALLS.get(file) ?? collectWrites(file);
  CALLS.set(file, indexed);
  return indexed.get(owner);
}

function collectWrites(file: SourceFile): FileWrites {
  const { calls, methods } = staticMethodWrites(file);
  const found = new Map<ClassLikeDeclaration, ClassWrites>();
  if (methods.size === 0) return found;
  const active = new Map<MethodDeclaration, readonly MemberGiven[]>();
  const names = new Set<string>();
  for (const [method, writes] of methods) {
    const name = keyOf(method.name);
    if (name === undefined || method.body === undefined || method.asteriskToken !== undefined)
      continue;
    const prefix = new Set(immediateBody(method.body, 'possible'));
    const reached = writes.filter((write) => inPrefix(write, prefix));
    if (reached.length === 0) continue;
    names.add(name);
    active.set(method, reached);
  }
  if (active.size === 0) return found;
  for (const call of calls) indexCall(call, names, active, found);
  return found;
}

function inPrefix(
  { value, writtenAt, definedAt }: MemberGiven,
  prefix: ReadonlySet<Node>,
): boolean {
  for (let at = writtenAt ?? definedAt ?? value; !isSourceFile(at); at = at.parent)
    if (prefix.has(at)) return true;
  return false;
}

function indexCall(
  call: CallExpression,
  names: ReadonlySet<string>,
  active: ReadonlyMap<MethodDeclaration, readonly MemberGiven[]>,
  found: Map<ClassLikeDeclaration, ClassWrites>,
): void {
  const target = unwrapped(call.expression);
  if (!isPropertyAccessExpression(target) && !isElementAccessExpression(target)) return;
  const keys = framedMemberNames(target)?.filter((key) => names.has(key));
  if (keys === undefined || keys.length === 0 || !framedPossibleBranch(call)) return;
  const receiver = unwrapped(target.expression);
  const lexical = receiver.kind === SyntaxKind.ThisKeyword ? staticOwner(receiver) : undefined;
  const candidates = lexical === undefined ? candidatesOf(receiver).values : [lexical];
  for (const owner of candidates) {
    if (!isClassDeclaration(owner) && !isClassExpression(owner)) continue;
    const callees = staticOrPrototypeMethods(owner, keys, 'static');
    const writes = callees.flatMap((fn) => instantiatedWrites(fn, call, active));
    if (writes.length === 0) continue;
    const sites = observedCallSites(call, owner).map((node) => {
      const order = statementSequencePoint(node) ?? null;
      return { node, order };
    });
    if (sites.length === 0) continue;
    const fields = found.get(owner) ?? new Map<Key, CalledStaticWrite[]>();
    for (const write of writes) {
      const key = write.path[0];
      const values = fields.get(key) ?? [];
      values.push({ write, sites });
      fields.set(key, values);
    }
    found.set(owner, fields);
  }
}

/** A direct method formal takes the input from this invocation, with the shared default proof. */
function instantiatedWrites(
  fn: Node,
  call: CallExpression,
  active: ReadonlyMap<MethodDeclaration, readonly MemberGiven[]>,
): readonly MemberGiven[] {
  if (!isMethodDeclaration(fn)) return [];
  const writes = active.get(fn) ?? [];
  if (fn.parameters.length === 0 || writes.length === 0) return writes;
  const invocation = { inputs: writtenInputs(call), foreignThis: false };
  const [frame] = helperAt(fn, call, new Set(), { caller: undefined, invocation });
  return writes.flatMap((write) => {
    return helperFieldValues(write.value, frame).flatMap(({ value, omitted }) =>
      omitted === true ? [] : [{ ...write, value }],
    );
  });
}
