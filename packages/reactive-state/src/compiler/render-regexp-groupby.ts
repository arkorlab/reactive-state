import type { CallExpression, Expression } from 'typescript/ast';

import { selectedError } from './framed-array-selections.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { framedFixedGroup } from './framed-native-object-results.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import type { RegexpSelection } from './render-regexp-member-selection.ts';

const GROUP_BY: ReadonlySet<string> = new Set(['Object.groupBy']);
const LIMIT = 2048;
const MAX_INDEX = 4_294_967_294;

/** A native group selection retains possible original array elements and their paths. */
export function regexpGroupedSelections(
  call: CallExpression,
  keys: RegexpSelection['keys'],
): readonly RegexpSelection[] | undefined {
  if (!framedNativeConstructor(call.expression, GROUP_BY) || keys.length < 2) return [];
  if (keys.includes(undefined)) return undefined;
  const prefix = framedArgumentPrefix(call);
  const input = prefix.values[0];
  const callback = prefix.values[1];
  if (input === undefined || callback === undefined || prefix.unknown) return [];
  const group = framedFixedGroup(callback);
  if (group !== undefined && keys[0] !== group) return [];
  const key = keys[1];
  if (key === undefined || !/^(?:0|[1-9]\d*)$/u.test(key) || Number(key) > MAX_INDEX) return [];
  return selectedGroupInput(
    call,
    input,
    group === undefined ? undefined : Number(key),
    keys.slice(2),
  );
}

/** Existing indexed-element proof streams original nodes and stops on the bounded output limit. */
function selectedGroupInput(
  call: CallExpression,
  input: Expression,
  index: number | undefined,
  rest: RegexpSelection['keys'],
): readonly RegexpSelection[] | undefined {
  const found: RegexpSelection[] = [];
  const overflow = selectedError(
    input,
    index,
    {
      typed: () => false,
      error: (value, keys = []) => {
        if (found.length >= LIMIT) return true;
        found.push({ value, keys: [...keys, ...rest] });
        return false;
      },
    },
    call,
  );
  return overflow ? undefined : found;
}
