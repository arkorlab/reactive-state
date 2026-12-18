import {
  type CallExpression,
  type ElementAccessExpression,
  type Expression,
  type Identifier,
  type PropertyAccessExpression,
  isArrowFunction,
  isCallExpression,
  isConditionalExpression,
  isElementAccessExpression,
  isIdentifier,
  isJsxClosingElement,
  isJsxExpression,
  isJsxOpeningElement,
  isJsxSelfClosingElement,
  isNumericLiteral,
  isObjectBindingPattern,
  isPropertyAccessExpression,
  isStringLiteral,
  isVariableDeclaration,
} from 'typescript/ast';

import type { Component } from './analyze.ts';
import { erasedOuter, unwrapped } from './bounded.ts';
import { type FileDeclaration, type Shape, isHookName } from './file-declarations.ts';
import type { ImportBinding } from './imports.ts';
import { freeReads } from './scope.ts';
import { writeOf } from './write-targets.ts';

/** Check the use where it is written. Never follow a call, an alias or a callback recipient. */
export function checkFileReads(
  component: Component,
  entries: ReadonlyMap<string, FileDeclaration>,
  written: (name: Identifier) => boolean,
): void {
  const check = (id: Identifier): void => {
    const entry = entries.get(id.text);
    if (!entry) return;
    if (entry.form === 'type') component.fail('A type has no value at run time.', id);
    if (!entry.shape) {
      if (!called(id))
        component.fail(
          'Call a file function directly or use it as a JSX tag. Wrap a callback in an inline arrow.',
          id,
        );
      return;
    }
    if (written(id) || !readOnly(id, [entry.shape], written))
      component.fail(
        'Read a file constant by a literal key, map an array with an inline arrow or render an icon in JSX. Create mutable values inside a function.',
        id,
      );
  };
  for (const id of freeReads(component.declaration)) check(id);
  for (const entry of entries.values()) {
    // Each initializer was checked as a literal tree of earlier data at declaration time.
    if (entry.form === 'constant' || entry.form === 'type') continue;
    for (const id of entry.reads) {
      const target = component.names.get(id.text);
      if (
        target?.kind === 'intrinsic' ||
        (target?.kind === 'import' && readsHook(id, target.binding))
      ) {
        component.fail('Keep hook reads in the component or a separate hook module.', id);
      }
      check(id);
    }
  }
}

function called(id: Identifier): boolean {
  const value = erasedOuter(id);
  const use = value.parent;
  if (isCallExpression(use)) return use.expression === value;
  return (
    (isJsxSelfClosingElement(use) || isJsxOpeningElement(use) || isJsxClosingElement(use)) &&
    use.tagName === value
  );
}

function readsHook(id: Identifier, binding: ImportBinding): boolean {
  if (isHookName(binding.exported)) return true;
  if (binding.module.specifier !== 'react' || binding.form === 'named') return false;
  const parent = erasedOuter(id).parent;
  if (isPropertyAccessExpression(parent) || isElementAccessExpression(parent))
    return isHookName(accessName(parent) ?? '');
  if (!isVariableDeclaration(parent) || !isObjectBindingPattern(parent.name)) return false;
  return parent.name.elements.some((element) => {
    const name = element.propertyName ?? element.name;
    return (
      name !== undefined && (isIdentifier(name) || isStringLiteral(name)) && isHookName(name.text)
    );
  });
}

function accessName(use: ElementAccessExpression | PropertyAccessExpression): string | undefined {
  if (isPropertyAccessExpression(use)) return use.name.text;
  const key = unwrapped(use.argumentExpression);
  return isNumericLiteral(key) || isStringLiteral(key) ? key.text : undefined;
}

function rendered(value: Expression): boolean {
  let current = value;
  while (isConditionalExpression(current.parent) && current.parent.condition !== current)
    current = erasedOuter(current.parent);
  return isJsxExpression(current.parent);
}

function field(shape: Shape, key: string): Shape | undefined {
  if ('fields' in shape) return shape.fields.get(key);
  if ('items' in shape && /^(?:0|[1-9]\d*)$/u.test(key)) return shape.items[Number(key)];
  return undefined;
}

/** Every step descends into data written whole in the file. A map visits every
 * possible item. A primitive can leave the file freely, a shared object cannot.
 * Neither is read where the code writes it (`writeOf`): `written` answers of the
 * constant alone, and not of a name a mapper gives an item of it. */
function readOnly(
  expression: Expression,
  shapes: readonly Shape[],
  written: (id: Identifier) => boolean,
): boolean {
  const value = erasedOuter(expression);
  if (writeOf(value) !== undefined) return false;
  if (shapes.every((shape) => 'leaf' in shape))
    return shapes.every((shape) => shape.leaf === 'primitive') || rendered(value);
  const use = value.parent;
  if (
    !(isElementAccessExpression(use) || isPropertyAccessExpression(use)) ||
    use.expression !== value
  )
    return false;
  const key = accessName(use);
  if (key === undefined) return false;
  if (shapes.every((shape) => 'items' in shape)) {
    if (key === 'length') return writeOf(use) === undefined;
    if (key === 'map') {
      const call = use.parent;
      return (
        isCallExpression(call) &&
        call.expression === use &&
        mapped(call, [...new Set(shapes.flatMap((shape) => shape.items))], written)
      );
    }
  }
  const fields = shapes.map((shape) => field(shape, key));
  return fields.every((part) => part !== undefined) && readOnly(use, fields, written);
}

/** Bind the item or its named fields inside one inline mapper. No binding for
 * the third argument, which would give the callback the shared array itself. */
function mapped(
  call: CallExpression,
  items: readonly Shape[],
  written: (id: Identifier) => boolean,
): boolean {
  const [callback] = call.arguments;
  if (
    !callback ||
    !isArrowFunction(callback) ||
    callback.parameters.length > 2 ||
    callback.parameters.some((p) => p.dotDotDotToken !== undefined || p.initializer !== undefined)
  )
    return false;
  const [first] = callback.parameters;
  if (!first) return true;
  const reads = freeReads(callback.body);
  const safe = (name: string, values: readonly Shape[]): boolean =>
    reads.every((id) => id.text !== name || (!written(id) && readOnly(id, values, written)));
  if (isIdentifier(first.name)) return safe(first.name.text, items);
  if (!isObjectBindingPattern(first.name)) return false;
  return first.name.elements.every((binding) => {
    const property = binding.propertyName ?? binding.name;
    if (
      !property ||
      binding.dotDotDotToken ||
      binding.initializer ||
      !binding.name ||
      !isIdentifier(property) ||
      !isIdentifier(binding.name)
    )
      return false;
    const values = items.map((item) => field(item, property.text));
    return values.every((part) => part !== undefined) && safe(binding.name.text, values);
  });
}
