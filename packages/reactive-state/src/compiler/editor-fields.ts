/** The two bound controls of an editor can subscribe together below its local disclosure. */
import {
  isBinaryExpression,
  isConditionalExpression,
  isIdentifier,
  isJsxAttribute,
  isJsxElement,
  isJsxExpression,
  isJsxSelfClosingElement,
  isJsxText,
  isStringLiteral,
  type JsxChild,
  type JsxElement,
  type JsxExpression,
  SyntaxKind,
  type VariableStatement,
} from 'typescript/ast';

import type { Component } from './analyze.ts';
import { expressionOf, importedControl, literalAttribute } from './controlled-fields.ts';
import { stateButton } from './independent-controls.ts';
import type { TextProp } from './jsx-text-props.ts';
import { isRenderedChild, literalTagName } from './jsx.ts';
import { canBindField } from './server-inputs.ts';
import type { Sides } from './sides.ts';
import type { StateDeclaration } from './statements.ts';

export interface EditorFields {
  readonly kind: 'fields';
  readonly root: JsxElement;
  readonly local: VariableStatement;
  readonly toggle: JsxElement;
  readonly detail: JsxExpression;
}

/** Each control reads its own value and forwards its own setter directly to an imported widget. */
function field(
  child: JsxChild | undefined,
  state: StateDeclaration,
  component: Component,
  valueProp: 'value' | 'checked',
): boolean {
  if (
    child === undefined ||
    !isJsxSelfClosingElement(child) ||
    child.typeArguments !== undefined ||
    !importedControl(child, component)
  )
    return false;
  const dynamic = child.attributes.properties.filter((attr) => !literalAttribute(attr));
  const reads = (name: string, binding: string | undefined): boolean => {
    return dynamic.some((attr) => {
      if (!isJsxAttribute(attr) || !isIdentifier(attr.name) || attr.name.text !== name)
        return false;
      const value = expressionOf(attr);
      return value !== undefined && isIdentifier(value) && value.text === binding;
    });
  };
  return (
    dynamic.length === 2 &&
    reads(valueProp, state.value.text) &&
    reads(valueProp === 'value' ? 'onChange' : 'onCheckedChange', state.setter?.text)
  );
}

/** Only the checkbox determines the label, which is displayed directly in one paragraph. */
function showsStatus(
  child: JsxChild | undefined,
  statement: VariableStatement,
  checked: StateDeclaration,
): boolean {
  const [decl] = statement.declarationList.declarations;
  if (
    decl === undefined ||
    child === undefined ||
    statement.declarationList.declarations.length !== 1 ||
    !isIdentifier(decl.name) ||
    decl.type !== undefined ||
    decl.initializer === undefined ||
    !isConditionalExpression(decl.initializer) ||
    !isJsxElement(child) ||
    literalTagName(child) !== 'p'
  )
    return false;
  const { condition, whenTrue, whenFalse } = decl.initializer;
  const visible = child.children.filter((node) => isRenderedChild(node));
  const [label] = visible;
  return (
    isIdentifier(condition) &&
    condition.text === checked.value.text &&
    isStringLiteral(whenTrue) &&
    isStringLiteral(whenFalse) &&
    visible.length === 1 &&
    label !== undefined &&
    isJsxExpression(label) &&
    label.dotDotDotToken === undefined &&
    label.expression !== undefined &&
    isIdentifier(label.expression) &&
    label.expression.text === decl.name.text
  );
}

/** The skipped parent JSX only toggles the flag and displays literal text and a required string prop. */
function detailPanel(detail: JsxExpression, flag: string, prop: TextProp): boolean {
  const guard = detail.expression;
  if (
    guard === undefined ||
    detail.dotDotDotToken !== undefined ||
    !isBinaryExpression(guard) ||
    guard.operatorToken.kind !== SyntaxKind.AmpersandAmpersandToken ||
    !isIdentifier(guard.left) ||
    guard.left.text !== flag ||
    !isJsxElement(guard.right) ||
    literalTagName(guard.right) !== 'p'
  )
    return false;
  const content = guard.right.children.filter(
    (child) => !isJsxText(child) && isRenderedChild(child),
  );
  return (
    content.length > 0 &&
    content.every((child) => {
      return (
        isJsxExpression(child) &&
        child.dotDotDotToken === undefined &&
        child.expression !== undefined &&
        isIdentifier(child.expression) &&
        prop.reads.includes(child.expression)
      );
    })
  );
}

/** No live form value can remain on a button whose JSX will be reused on a field-only update. */
function disclosureButton(button: JsxElement, flag: StateDeclaration): boolean {
  return (
    flag.setter !== undefined &&
    button.children.every((child) => isJsxText(child)) &&
    button.openingElement.attributes.properties.every((attr) => {
      return (
        literalAttribute(attr) ||
        (isJsxAttribute(attr) &&
          isIdentifier(attr.name) &&
          (attr.name.text === 'onClick' ||
            (attr.name.text === 'type' &&
              attr.initializer !== undefined &&
              isStringLiteral(attr.initializer) &&
              attr.initializer.text === 'button')))
      );
    }) &&
    stateButton(
      button,
      { statement: flag.statement, value: flag.value.text, setter: flag.setter.text },
      true,
    )
  );
}

function boundFields(input: StateDeclaration, check: StateDeclaration, sides: Sides): boolean {
  const [first, second] = sides.evaluated;
  return (
    sides.evaluated.length === 2 &&
    first?.state === input &&
    canBindField(first) &&
    second?.state === check &&
    canBindField(second)
  );
}

/** The two field hooks precede both the literal local hook and the pure status declaration. */
function editorBindings(
  component: Component,
  sides: Sides,
):
  | {
      readonly input: StateDeclaration;
      readonly check: StateDeclaration;
      readonly flag: StateDeclaration;
      readonly status: VariableStatement;
    }
  | undefined {
  const [input, check, flag, ...extra] = component.states;
  const [status] = component.constants;
  if (
    status === undefined ||
    extra.length > 0 ||
    input?.kind !== 'state' ||
    check?.kind !== 'state' ||
    flag?.kind !== 'state' ||
    !sides.local.has(flag) ||
    !isIdentifier(flag.call.expression) ||
    (flag.input.kind !== SyntaxKind.FalseKeyword && flag.input.kind !== SyntaxKind.TrueKeyword) ||
    component.constants.length !== 1 ||
    status.pos < flag.statement.end ||
    component.states.some((state) => state.call.typeArguments !== undefined)
  )
    return undefined;
  if (!boundFields(input, check, sides)) return undefined;
  return { input, check, flag, status };
}

/** A literal host keeps one private child, which restores all five source sibling positions. */
export function editorFields(
  root: JsxElement,
  component: Component,
  sides: Sides,
  text: readonly TextProp[],
): EditorFields | undefined {
  const [prop] = text;
  if (
    literalTagName(root) !== 'section' ||
    sides.slots.length > 0 ||
    sides.sites.length > 0 ||
    text.length !== 1 ||
    prop?.viewOnly !== true ||
    /@ts-(?:expect-error|ignore)/u.test(component.declaration.getFullText())
  )
    return undefined;
  const states = editorBindings(component, sides);
  if (states === undefined) return undefined;
  const { input, check, flag, status } = states;
  const [first, second, paragraph, toggle, detail, ...extra] = root.children.filter((child) =>
    isRenderedChild(child),
  );
  if (
    toggle === undefined ||
    detail === undefined ||
    extra.length > 0 ||
    !field(first, input, component, 'value') ||
    !field(second, check, component, 'checked') ||
    !showsStatus(paragraph, status, check) ||
    !isJsxElement(toggle) ||
    !disclosureButton(toggle, flag) ||
    !isJsxExpression(detail) ||
    !detailPanel(detail, flag.value.text, prop)
  )
    return undefined;
  return { kind: 'fields', root, local: flag.statement, toggle, detail };
}
