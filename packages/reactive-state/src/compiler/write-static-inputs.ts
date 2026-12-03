import type { Node } from 'typescript/ast';

import { ANY_FIELD } from './framed-pattern-members.ts';
import { selectedValues } from './framed-selected-sources.ts';
import { helperFieldValues, type InstanceHelper } from './write-instance-helper-inputs.ts';
import type { MemberGiven } from './write-members.ts';

/** Select the stored member from a descriptor or pattern in the invocation that supplied it. */
export function staticWriteInputs(
  write: MemberGiven,
  frame?: InstanceHelper,
  call?: Node,
): readonly MemberGiven[] {
  const keys = write.keys.map((key) => key ?? ANY_FIELD);
  return helperFieldValues(write.value, frame).flatMap(({ value, omitted }) => {
    if (omitted === true) return [];
    if (keys.length === 0 || write.rest === true) return [{ ...write, value }];
    const at = value === write.value ? (write.definedAt ?? write.writtenAt) : call;
    return selectedValues(value, keys, at).flatMap((selected) => {
      if (frame === undefined || selected.value === value) {
        return [{ ...write, value: selected.value, keys: selected.keys }];
      }
      return helperFieldValues(selected.value, frame).flatMap((input) =>
        input.omitted === true ? [] : [{ ...write, value: input.value, keys: selected.keys }],
      );
    });
  });
}
