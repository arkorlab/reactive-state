import {
  createScanner,
  isTemplateExpression,
  type ParameterDeclaration,
  type TaggedTemplateExpression,
  TokenFlags,
} from 'typescript/ast';

import { type Answering, isAnswering } from './answers.ts';
import {
  metadataArguments,
  metadataParameters,
  type MetadataSource,
  type PresentParameterArray,
  presentParameterArray,
  recordParameterArrays,
} from './input-bindings.ts';
import { metadataCallee } from './input-callees.ts';

const tagStrings = new WeakMap<TaggedTemplateExpression, PresentParameterArray>();

/** A cooked entry can be undefined after an invalid escape, while its raw text is always present. */
function templateStrings(tag: TaggedTemplateExpression): PresentParameterArray {
  const cached = tagStrings.get(tag);
  if (cached !== undefined) return cached;
  const { template } = tag;
  let flags: readonly TokenFlags[];
  if (isTemplateExpression(template)) {
    flags = [
      template.head.templateFlags,
      ...template.templateSpans.map((span) => span.literal.templateFlags),
    ];
  } else {
    // The native AST omits template flags for a sole literal. Scan that token in its original spelling.
    const scanner = createScanner(true, undefined, template.getText());
    scanner.scan();
    flags = [scanner.getTokenFlags()];
  }
  const raw = flags.map(() => template);
  const entries = flags.map((flag) =>
    // eslint-disable-next-line no-bitwise -- TypeScript records cooked escape validity in token flags.
    (flag & TokenFlags.ContainsInvalidEscape) === 0 ? template : undefined,
  );
  const array = { entries, raw };
  tagStrings.set(tag, array);
  return array;
}

/** A source tag receives a native strings array before the actual substitution values. */
export function metadataTag(
  tag: TaggedTemplateExpression,
  outer: MetadataSource['bindings'],
): { readonly fn: Answering; readonly bindings: MetadataSource['bindings'] } | undefined {
  const fn = metadataCallee(tag.tag);
  if (fn === undefined || !isAnswering(fn)) {
    return undefined;
  }
  return { bindings: metadataTagBindings(tag, fn, outer), fn };
}

/** Bind the native strings array and substitutions for one possible source tag. */
export function metadataTagBindings(
  tag: TaggedTemplateExpression,
  fn: { readonly parameters: readonly ParameterDeclaration[] },
  outer: MetadataSource['bindings'],
): MetadataSource['bindings'] {
  const substitutions = isTemplateExpression(tag.template)
    ? tag.template.templateSpans.map((span) => span.expression)
    : [];
  const given = [tag.template, ...substitutions];
  const bindings = new Map(metadataArguments(fn, given, outer));
  const arrays = new Map<ParameterDeclaration, PresentParameterArray>();
  for (const [key] of outer) {
    const existing = presentParameterArray(outer, key);
    if (existing !== undefined) {
      arrays.set(key, existing);
    }
  }
  for (const [index, parameter] of metadataParameters(fn).entries()) {
    if (parameter.dotDotDotToken !== undefined) {
      // A fresh rest array may contain retained substitutions, so member writes stay unproven.
      bindings.delete(parameter);
      arrays.set(parameter, { entries: given.slice(index) });
    } else if (index === 0) {
      // The native strings array is always present and retains no input, so its default never executes.
      bindings.set(parameter, undefined);
      arrays.set(parameter, templateStrings(tag));
    }
  }
  recordParameterArrays(bindings, arrays);
  return bindings;
}
