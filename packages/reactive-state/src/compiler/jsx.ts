import {
  type Expression,
  isIdentifier,
  isJsxAttribute,
  isJsxElement,
  isJsxExpression,
  isJsxFragment,
  isJsxNamespacedName,
  isJsxSelfClosingElement,
  isJsxSpreadAttribute,
  isJsxText,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isStringLiteral,
  type JsxAttributeName,
  type JsxAttributeLike,
  type JsxAttributes,
  type JsxChild,
  type JsxElement,
  type JsxFragment,
  type JsxSelfClosingElement,
  type JsxTagNameExpression,
  type Node,
  type SourceFile,
} from 'typescript/ast';

import { jsxAttributeString, jsxTextChild } from './entities.ts';
import type { Fail } from './errors.ts';
import { indentAt, literal, propertyName, reindented } from './splice.ts';

/**
 * JSX the authority renders, as its program writes it: `$.h(type, props, ...children)`, React's
 * classic transform — the props an object, `key` among them, each attribute's string decoded, a
 * boolean attribute `true`, a spread spread; the children each an argument, the JSX text between
 * them as React's transform makes it a string; a fragment `$.fragment`. What renders it builds data
 * of it, not React's elements.
 */

export type Jsx = JsxElement | JsxFragment | JsxSelfClosingElement;

/** The host elements whose literal markup can surround a client part on the server. */
const HOSTS = new Set([
  'article',
  'aside',
  'b',
  'div',
  'em',
  'footer',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'i',
  'label',
  'li',
  'main',
  'nav',
  'ol',
  'p',
  'section',
  'small',
  'span',
  'strong',
  'ul',
]);

export function isStructuralHost(name: string): boolean {
  return HOSTS.has(name);
}

const LITERAL_ATTRIBUTES = new Set([
  'className',
  'dir',
  'hidden',
  'htmlFor',
  'id',
  'lang',
  'role',
  'title',
]);

/** A markup attribute whose value needs no binding or special React behavior. */
export function literalAttribute(attribute: JsxAttributeLike): boolean {
  if (!isJsxAttribute(attribute) || !isIdentifier(attribute.name)) return false;
  const { initializer, name } = attribute;
  return (
    (initializer === undefined || isStringLiteral(initializer)) &&
    (LITERAL_ATTRIBUTES.has(name.text) ||
      name.text.startsWith('data-') ||
      name.text.startsWith('aria-'))
  );
}

/** The tag name when a cut may preserve all of its attributes verbatim. */
export function literalTagName(element: JsxElement | JsxSelfClosingElement): string | undefined {
  const tag = isJsxElement(element) ? element.openingElement : element;
  return isIdentifier(tag.tagName) &&
    tag.typeArguments === undefined &&
    tag.attributes.properties.every((attribute) => literalAttribute(attribute))
    ? tag.tagName.text
    : undefined;
}

/** Whether `node` is JSX: an element, or a fragment. */
export function isJsx(node: Node): node is Jsx {
  return isJsxElement(node) || isJsxSelfClosingElement(node) || isJsxFragment(node);
}

/**
 * Where `child`, of an element or a fragment, starts: where what stands before it ends, so that the
 * white space a text starts with is the text's. A client that renders a run of children writes them
 * from there (`siblings`), and the view that renders the client in their place, all before it.
 */
export function childStart(child: JsxChild): number {
  return child.pos;
}

/** JSX whitespace and comments may disappear from the rendered child sequence. */
export function isRenderedChild(child: JsxChild): boolean {
  if (isJsxText(child)) return jsxTextChild(child.text) !== undefined;
  return (
    !isJsxExpression(child) || child.expression !== undefined || child.dotDotDotToken !== undefined
  );
}

/** What JSX is rendered with. */
export interface Rendering {
  readonly sourceFile: SourceFile;
  readonly fail: Fail;
  /** The text of an expression within JSX, its own JSX rendered too. */
  readonly expression: (node: Expression) => string;
  /** How the element type a tag names is written: `"main"`, `TodoRow`. */
  readonly type: (tag: JsxTagNameExpression) => string;
}

/** The widest a call is written on one line, past which its children go one to a line. */
const WIDTH = 100;

/** A piece of text written into a call, with the indent its lines after the first were written from. */
interface Piece {
  readonly text: string;
  readonly from: string;
}

/**
 * `$.h(…)` of `node`, its lines after the first indented from the indent of the line `node` starts
 * on, as the text around it is.
 */
export function rendered(node: Jsx, rendering: Rendering): string {
  const { sourceFile } = rendering;
  const indent = indentAt(sourceFile.text, node.getStart(sourceFile));
  if (isJsxFragment(node)) {
    return call(indent, [plain('$.fragment'), plain('null')], childrenOf(node.children, rendering));
  }
  const opening = isJsxElement(node) ? node.openingElement : node;
  const children = isJsxElement(node) ? childrenOf(node.children, rendering) : [];
  return call(
    indent,
    [plain(rendering.type(opening.tagName)), propsOf(opening.attributes, rendering)],
    children,
  );
}

function plain(text: string): Piece {
  return { from: '', text };
}

function pieceOf(node: Node, text: string, rendering: Rendering): Piece {
  return { from: indentAt(rendering.sourceFile.text, node.getStart(rendering.sourceFile)), text };
}

/**
 * `$.h(type, props, …children)`: on one line where it is short, or has no child, and otherwise with
 * its children one to a line.
 */
function call(indent: string, head: readonly [Piece, Piece], children: readonly Piece[]): string {
  const flat = `$.h(${[...head, ...children].map((piece) => piece.text).join(', ')})`;
  if (children.length === 0 || (!flat.includes('\n') && indent.length + flat.length <= WIDTH)) {
    return flat;
  }
  const inner = `${indent}  `;
  return [
    `$.h(${head.map((piece) => reindented(piece.text, piece.from, indent)).join(', ')},`,
    ...children.map((child) => `${inner}${reindented(child.text, child.from, inner)},`),
    `${indent})`,
  ].join('\n');
}

const EMPTY_EXPRESSION = 'An attribute is given a value: `{}` holds none.';

/**
 * Why an attribute `__proto__` given a value is refused: React's transforms write it into an object
 * literal, where it sets the props' prototype, and React's `jsx` hands the component what they
 * inherit — the authority reads their own fields alone. Given text, or nothing, it sets none, and is
 * dropped alike on both sides.
 */
const INHERITED =
  "An attribute `__proto__` given a value — in braces, or an element — sets what the props inherit rather than a prop: React hands the component what that value holds, and what the authority renders reads the props' own fields alone. Name the attribute otherwise.";

/**
 * Why a spread of an object written with `__proto__: …` is refused: Next.js's SWC writes the object's
 * fields into the props' literal, where `__proto__` sets their prototype, and the authority spreads
 * the object, which copies none of it. A computed or shorthand `__proto__` is an own field, which
 * both copy, and SWC writes a spread in parentheses as a spread.
 */
const INHERITED_SPREAD =
  "A spread of an object written with `__proto__: …` sets what the props inherit in the browser, where Next.js's SWC writes the object's fields into the props, and nothing in what the authority renders, whose spread copies none of it. Write the key computed, `['__proto__']`, or give the value another name.";

/** Whether `expression` is an object written with `__proto__: …`, which sets its prototype. */
function setsPrototype(expression: Expression): boolean {
  return (
    isObjectLiteralExpression(expression) &&
    expression.properties.some((property) => {
      return (
        isPropertyAssignment(property) &&
        (isIdentifier(property.name) || isStringLiteral(property.name)) &&
        property.name.text === '__proto__'
      );
    })
  );
}

/** The props of an element: `null` where it has no attribute, as React's transform writes it. */
function propsOf(attributes: JsxAttributes, rendering: Rendering): Piece {
  const { fail, sourceFile } = rendering;
  if (attributes.properties.length === 0) {
    return plain('null');
  }
  const parts = attributes.properties.map((attribute) => {
    if (isJsxSpreadAttribute(attribute)) {
      if (setsPrototype(attribute.expression)) fail(INHERITED_SPREAD, attribute);
      return `...${rendering.expression(attribute.expression)}`;
    }
    const name = attributeName(attribute.name);
    if (name === 'children') {
      fail(
        'What the authority renders is given its children between its tags, not as an attribute: `<p>{text}</p>`.',
        attribute,
      );
    }
    const { initializer } = attribute;
    if (name === '__proto__' && initializer !== undefined && !isStringLiteral(initializer)) {
      fail(INHERITED, attribute);
    }
    let value: string;
    if (initializer === undefined) {
      value = 'true';
    } else if (isStringLiteral(initializer)) {
      value = literal(jsxAttributeString(initializer.text));
    } else if (isJsxExpression(initializer)) {
      value = rendering.expression(initializer.expression ?? fail(EMPTY_EXPRESSION, initializer));
    } else {
      value = rendered(initializer, rendering);
    }
    return `${propertyName(name)}: ${value}`;
  });
  return {
    from: indentAt(sourceFile.text, attributes.getStart(sourceFile)),
    text: `{ ${parts.join(', ')} }`,
  };
}

function attributeName(name: JsxAttributeName): string {
  return isJsxNamespacedName(name) ? `${name.namespace.text}:${name.name.text}` : name.text;
}

/** The children of an element or a fragment, as React's transform passes them. */
function childrenOf(children: readonly JsxChild[], rendering: Rendering): readonly Piece[] {
  const pieces: Piece[] = [];
  for (const child of children) {
    if (isJsxText(child)) {
      const text = jsxTextChild(child.text);
      if (text !== undefined) {
        pieces.push(plain(literal(text)));
      }
      continue;
    }
    if (isJsxExpression(child)) {
      if (child.dotDotDotToken !== undefined) {
        rendering.fail(
          'JSX spreads no children: React has none of it, so neither does what the authority renders. Give the list as one child — `{items}` — whose items have keys.',
          child,
        );
      }
      if (child.expression !== undefined) {
        pieces.push(pieceOf(child.expression, rendering.expression(child.expression), rendering));
      }
      continue;
    }
    pieces.push(pieceOf(child, rendered(child, rendering), rendering));
  }
  return pieces;
}

/** Whether React takes a tag of this name for the browser's own: it starts with a lowercase letter, or holds a dash. */
export function isIntrinsicTag(name: string): boolean {
  return /^[a-z]/u.test(name) || name.includes('-');
}

/** How an element's type is written in the authority's program, from its tag. */
export function typeOfTag(tag: JsxTagNameExpression, fail: Fail): string {
  if (isJsxNamespacedName(tag)) {
    return literal(`${tag.namespace.text}:${tag.name.text}`);
  }
  if (isIdentifier(tag)) {
    return isIntrinsicTag(tag.text) ? literal(tag.text) : tag.text;
  }
  return fail(
    "An element the authority renders is a tag of the browser's, or a component imported by name: `<Link>`, not `<ui.Link>` — the authority renders it by reference, by its export's name.",
    tag,
  );
}
