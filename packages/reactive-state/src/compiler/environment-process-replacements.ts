import { type CallExpression, type Expression, isCallExpression, type Node } from 'typescript/ast';

import type { WriteReading } from './cross-write-types.ts';
import { environmentArgumentFrames } from './environment-argument-frames.ts';
import { environmentProcessSource } from './environment-process-source.ts';
import { framedArgumentPrefix, framedKeyNames } from './framed-keys.ts';
import { framedNativeArguments } from './framed-native-arguments.ts';
import { framedObjectSources } from './framed-object-members.ts';
import { nativeCallableSource } from './native-out-writes.ts';

const REFLECT_SET = 'Reflect.set';
const KEYED: ReadonlySet<string> = new Set([
  'Object.defineProperty',
  'Reflect.defineProperty',
  REFLECT_SET,
]);
const MAPPED: ReadonlySet<string> = new Set(['Object.assign', 'Object.defineProperties']);
const SET_SLOTS = 4;

/** A native mutation of the process object's env property replaces the shared environment. */
export function replacesProcessEnvironment(node: Node, resolver?: WriteReading): boolean {
  if (!isCallExpression(node)) return false;
  return keyedReplacement(node, resolver) || mappedReplacement(node, resolver);
}

/** Native keyed writes retain their evaluated target and property-key argument positions. */
function keyedReplacement(call: CallExpression, resolver?: WriteReading): boolean {
  const native = framedNativeArguments(call, KEYED);
  if (native === undefined || native.constructed || native.args === undefined) return false;
  const receiver = nativeCallableSource(native.target).path?.join('.') === REFLECT_SET;
  const frames = environmentArgumentFrames(native.args, receiver, resolver);
  return (
    frames === undefined || frames.some((args) => keyedFrame(call, native.target, args, resolver))
  );
}

/** Each original argument frame retains a separately selected process target or receiver. */
function keyedFrame(
  call: CallExpression,
  source: Expression,
  args: readonly Expression[],
  resolver?: WriteReading,
): boolean {
  const prefix = framedArgumentPrefix(call, args, SET_SLOTS);
  const target = prefix.values[0];
  const uncertain = prefix.unknown || (prefix.alternatives?.length ?? 0) > 0;
  const receiver = prefix.values[3];
  const mayTarget = target === undefined ? uncertain : nativeProcess(target, resolver);
  const mayReceive =
    nativeCallableSource(source).path?.join('.') === REFLECT_SET &&
    (receiver === undefined ? uncertain : nativeProcess(receiver, resolver));
  if (!mayTarget && !mayReceive) return false;
  const key = prefix.values[1];
  if (key === undefined) return uncertain;
  const names = framedKeyNames(key);
  return names === undefined || names.includes('env');
}

/** Assign and descriptor maps can write env only when a written source may contain that key. */
function mappedReplacement(call: CallExpression, resolver?: WriteReading): boolean {
  const native = framedNativeArguments(call, MAPPED);
  if (native === undefined || native.constructed || native.args === undefined) return false;
  const prefix = framedArgumentPrefix(call, native.args, Infinity);
  const target = prefix.values[0];
  const uncertain = prefix.unknown || (prefix.alternatives?.length ?? 0) > 0;
  if (target === undefined) return uncertain;
  if (!nativeProcess(target, resolver)) return false;
  if (uncertain) return true;
  return prefix.values.slice(1).some((source) => mayContainEnvironment(source));
}

/** An opaque mapping stays possible; a source-known absent own field stays quiet. */
function mayContainEnvironment(value: Expression): boolean {
  const sources = framedObjectSources(value, ['env']);
  return sources === undefined || sources.length > 0;
}

/** Global namespace aliases are resolved by the existing native source identity proof. */
function nativeProcess(value: Expression, resolver?: WriteReading): boolean {
  return environmentProcessSource(value, 'process', resolver) === 'process';
}
