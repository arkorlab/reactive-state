import {
  type Expression,
  type FunctionDeclaration,
  type ImportDeclaration,
  isAsExpression,
  isElementAccessExpression,
  isExportAssignment,
  isFunctionDeclaration,
  isIdentifier,
  isIfStatement,
  isImportDeclaration,
  isJsxAttribute,
  isJsxElement,
  isJsxExpression,
  isJsxSelfClosingElement,
  isNamedImports,
  isObjectBindingPattern,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isReturnStatement,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isStringLiteral,
  isVariableStatement,
  type JsxAttributeLike,
  type JsxAttributes,
  type Node,
  type ObjectLiteralElementLike,
  type ObjectLiteralExpression,
  type PropertyAccessExpression,
  type SourceFile,
  type Statement,
  type VariableStatement,
} from 'typescript/ast';
import type { API } from 'typescript/sync';

import type { Given } from './boundary-description.ts';
import {
  compact,
  nameOf,
  nodesUnder,
  parsedOutput,
  readsUnder,
  RUNTIME,
  unknownConstruct,
} from './boundary-syntax.ts';

/**
 * A component's server view (`<id>.view.tsx`, `emit-view.ts`), read as what it renders itself — its
 * elements, the props it shows as text, its slots — and each client it renders, with what it hands
 * it. Its markup holds no other value: a name the forms below do not take throws.
 */

/** A client the view renders, and what it hands it. */
interface ViewClient {
  /** The name the client module exports the unit by: `default` of the default. */
  readonly exported: string;
  readonly given: Given;
  /** Each attribute that hands a prop of the component one by one, with the prop's name. */
  readonly attributes: ReadonlyMap<string, string>;
}

/** What a view renders. */
export interface ReadView {
  readonly elements: readonly string[];
  readonly props: readonly string[];
  readonly slots: readonly string[];
  readonly clients: readonly ViewClient[];
}

/** What the view's body is read with. */
interface ViewReading {
  readonly file: string;
  readonly sourceFile: SourceFile;
  /** The props the part carries, which a view hands whole but for those it shows itself. */
  readonly partProps: readonly string[];
  /** Each client the view imports, by its local name, with the name it is exported by. */
  readonly clients: ReadonlyMap<string, string>;
  part: string | undefined;
  /** The names the view takes props it shows itself into, with the props' names. */
  readonly texts: Map<string, string>;
  /** The name of the rest of the props the view hands on, of those it does not show. */
  rest: string | undefined;
  readonly consumed: Set<Node>;
  readonly found: { elements: string[]; props: string[]; slots: string[]; clients: ViewClient[] };
}

/** The slot checks the view opens with (`emit-view.ts`), white space left out. */
const SLOT_CHECK = /^if\(!Object\.hasOwn\(part\.slots,"[^"]*"\)\)\{thrownewError\(.*\);\}$/u;

/** The export of a view that resolves an application's own client first, white space left out. */
const REGISTERED = 'exportdefault(Object.is(Registered,Client)?View:Registered)astypeofView;';

/** Whether `statement`, of `specifier`, imports the framework's part type alone. */
function importsPartType(statement: ImportDeclaration, specifier: string): boolean {
  const clause = statement.importClause;
  const bindings = clause?.namedBindings;
  return (
    bindings !== undefined &&
    specifier === RUNTIME &&
    clause?.name === undefined &&
    isNamedImports(bindings) &&
    bindings.elements.every((each) => each.name.text === 'ClientPartProps')
  );
}

/** Whether `statement` imports what the application registers of the client (`Registered`). */
function importsRegistered(statement: ImportDeclaration, specifier: string): boolean {
  const clause = statement.importClause;
  return (
    clause?.namedBindings === undefined &&
    clause?.name !== undefined &&
    specifier.endsWith('.client')
  );
}

/** What `statement` imports: the client module's units, or the framework's part type. */
function viewImport(statement: ImportDeclaration, file: string, clients: Map<string, string>) {
  const specifier = nameOf(statement.moduleSpecifier) ?? '';
  if (importsPartType(statement, specifier) || importsRegistered(statement, specifier)) return;
  const clause = statement.importClause;
  const bindings = clause?.namedBindings;
  if (!specifier.endsWith('.client.tsx') || (bindings !== undefined && !isNamedImports(bindings))) {
    unknownConstruct(file, statement, 'an import of a view');
  }
  if (clause?.name !== undefined) clients.set(clause.name.text, 'default');
  if (bindings === undefined) return;
  for (const element of bindings.elements) {
    clients.set(element.name.text, nameOf(element.propertyName) ?? element.name.text);
  }
}

/** Whether `node` reads the part's member `map`: `part.props`, `part.slots`, `part.states`. */
function isPartMap(
  node: Node,
  map: string,
  reading: ViewReading,
): node is PropertyAccessExpression {
  return (
    isPropertyAccessExpression(node) &&
    isIdentifier(node.expression) &&
    node.expression.text === reading.part &&
    node.name.text === map
  );
}

/** The prop a client is handed one by one: `part.props["k"] as T`. */
function handedProp(value: Expression, reading: ViewReading): string | undefined {
  const access = isAsExpression(value) ? value.expression : undefined;
  if (access === undefined || !isElementAccessExpression(access)) return undefined;
  const { argumentExpression, expression } = access;
  if (!isPartMap(expression, 'props', reading) || !isStringLiteral(argumentExpression)) {
    return undefined;
  }
  return argumentExpression.text;
}

/** Whether `property` empties the part's map `map`: `props: {}`. */
function isEmptied(property: ObjectLiteralElementLike, map: string): boolean {
  return (
    isPropertyAssignment(property) &&
    nameOf(property.name) === map &&
    isObjectLiteralExpression(property.initializer) &&
    property.initializer.properties.length === 0
  );
}

/** What `{ ...part, props: {}, slots: {} }` hands, or `{ ...part, props }` of the rest. */
function spreadPart(object: ObjectLiteralExpression, reading: ViewReading): Given {
  let props: Given['props'] = 'all';
  let slots = true;
  let spread = false;
  const shown = new Set(reading.texts.values());
  for (const property of object.properties) {
    if (isSpreadAssignment(property) && isIdentifier(property.expression)) {
      spread = property.expression.text === reading.part;
    } else if (isEmptied(property, 'props')) props = [];
    else if (isEmptied(property, 'slots')) slots = false;
    else if (
      reading.rest === 'props' &&
      isShorthandPropertyAssignment(property) &&
      nameOf(property.name) === 'props'
    ) {
      props = reading.partProps.filter((prop) => !shown.has(prop));
    } else {
      return unknownConstruct(reading.file, property, 'a member of a part handed');
    }
  }
  return spread ? { props, slots, states: true } : unknownConstruct(reading.file, object, 'a part');
}

/** What one attribute of a client hands it: of the part, or one prop by an attribute's key. */
interface Handing {
  readonly given: Partial<Given>;
  readonly key?: string;
}

/** What `attribute`, of a client, hands it. */
function handing(attribute: JsxAttributeLike, reading: ViewReading): Handing {
  const value =
    isJsxAttribute(attribute) &&
    attribute.initializer !== undefined &&
    isJsxExpression(attribute.initializer)
      ? attribute.initializer.expression
      : undefined;
  if (value === undefined || !isJsxAttribute(attribute)) {
    return unknownConstruct(reading.file, attribute, 'an attribute of a client');
  }
  if (isIdentifier(value) && value.text === reading.part) {
    return { given: { props: 'all', slots: true, states: true } };
  }
  if (isObjectLiteralExpression(value)) return { given: spreadPart(value, reading) };
  if (isPartMap(value, 'props', reading)) return { given: { props: 'all' } };
  if (isPartMap(value, 'states', reading)) return { given: { states: true } };
  const prop = handedProp(value, reading);
  return prop === undefined
    ? unknownConstruct(reading.file, attribute, 'an attribute of a client')
    : { given: { props: [prop] }, key: nameOf(attribute.name) ?? '' };
}

/** What the view hands a client, of its attributes. */
function givenTo(attributes: JsxAttributes, exported: string, reading: ViewReading): ViewClient {
  let whole = false;
  let states = false;
  let slots = false;
  const named: string[] = [];
  const handed = new Map<string, string>();
  for (const attribute of attributes.properties) {
    const { given, key } = handing(attribute, reading);
    const props = given.props ?? [];
    if (props === 'all') whole = true;
    else named.push(...props);
    states ||= given.states === true;
    slots ||= given.slots === true;
    const [prop] = props;
    if (key !== undefined && prop !== undefined) handed.set(key, prop);
  }
  for (const node of nodesUnder(attributes)) reading.consumed.add(node);
  return { attributes: handed, exported, given: { props: whole ? 'all' : named, slots, states } };
}

/** An element the view renders: a client, or one of its own. */
function rendered(tagName: Node, attributes: JsxAttributes, reading: ViewReading): void {
  const tag = compact(tagName, reading.sourceFile);
  const exported = reading.clients.get(tag);
  if (exported === undefined) reading.found.elements.push(tag);
  else reading.found.clients.push(givenTo(attributes, exported, reading));
}

/** A read of the part the view makes itself: `part.slots["s0"]`, `part.props["id"]`, a text. */
function ownRead(node: Node, reading: ViewReading): void {
  if (reading.consumed.has(node)) return;
  if (isIdentifier(node) && reading.texts.has(node.text)) {
    reading.found.props.push(reading.texts.get(node.text) ?? '');
    reading.consumed.add(node);
    return;
  }
  if (!isElementAccessExpression(node) || !isStringLiteral(node.argumentExpression)) return;
  const { argumentExpression, expression } = node;
  for (const map of ['props', 'slots'] as const) {
    if (isPartMap(expression, map, reading)) {
      reading.found[map].push(argumentExpression.text);
      reading.consumed.add(expression.expression);
    }
  }
}

/** `const { ["k"]: text0, ...props } = part.props;`: the props the view shows, the rest it hands. */
function textProps(statement: VariableStatement, reading: ViewReading): void {
  const [declaration, ...more] = statement.declarationList.declarations;
  const pattern = declaration?.name;
  if (
    declaration === undefined ||
    pattern === undefined ||
    declaration.initializer === undefined ||
    more.length > 0 ||
    !isObjectBindingPattern(pattern) ||
    !isPartMap(declaration.initializer, 'props', reading)
  ) {
    return unknownConstruct(reading.file, statement, 'a declaration of a view');
  }
  for (const element of pattern.elements) {
    const local = element.name !== undefined && isIdentifier(element.name) ? element.name.text : '';
    if (element.dotDotDotToken === undefined) {
      reading.texts.set(local, nameOf(element.propertyName) ?? local);
    } else reading.rest = local;
  }
}

/** Whether `statement` checks that the authority rendered a slot (`emit-view.ts`). */
function isSlotCheck(statement: Statement, sourceFile: SourceFile): boolean {
  return isIfStatement(statement) && SLOT_CHECK.test(compact(statement, sourceFile));
}

/** One statement of the view's body: a slot check, the props it shows, or what it returns. */
function viewStatement(statement: Statement, reading: ViewReading): void {
  if (isSlotCheck(statement, reading.sourceFile)) return;
  if (isVariableStatement(statement)) {
    textProps(statement, reading);
    return;
  }
  if (!isReturnStatement(statement) || statement.expression === undefined) {
    unknownConstruct(reading.file, statement, 'a statement of a view');
  }
  const nodes = nodesUnder(statement.expression);
  for (const node of nodes) {
    if (isJsxElement(node))
      rendered(node.openingElement.tagName, node.openingElement.attributes, reading);
    else if (isJsxSelfClosingElement(node)) rendered(node.tagName, node.attributes, reading);
    else ownRead(node, reading);
  }
  for (const identifier of readsUnder(statement.expression)) {
    if (!reading.consumed.has(identifier)) {
      unknownConstruct(reading.file, identifier.parent, `a use of \`${identifier.text}\``);
    }
  }
}

/** What `view`, the view's function, renders. */
function viewBody(view: FunctionDeclaration, reading: ViewReading): ReadView {
  const [parameter, ...more] = view.parameters;
  const type = parameter?.type === undefined ? '' : compact(parameter.type, reading.sourceFile);
  const name = parameter === undefined ? '' : compact(parameter.name, reading.sourceFile);
  const statements = view.body?.statements;
  if (
    statements === undefined ||
    type !== 'ClientPartProps' ||
    (name !== '{part}' && name !== '_props') ||
    more.length > 0
  ) {
    return unknownConstruct(reading.file, view, 'a view of another parameter');
  }
  reading.part = name === '{part}' ? 'part' : undefined;
  for (const statement of statements) viewStatement(statement, reading);
  return reading.found;
}

/** What the view at `file`, of `text`, renders, of a part carrying `partProps`. */
export function readView(
  api: API,
  file: string,
  text: string,
  partProps: readonly string[],
): ReadView {
  return parsedOutput(api, file, text, (sourceFile) => {
    const clients = new Map<string, string>();
    let view: FunctionDeclaration | undefined;
    for (const statement of sourceFile.statements) {
      if (isImportDeclaration(statement)) viewImport(statement, file, clients);
      else if (isFunctionDeclaration(statement) && statement.name?.text === 'View')
        view = statement;
      else if (!isExportAssignment(statement) || compact(statement, sourceFile) !== REGISTERED) {
        unknownConstruct(file, statement, 'a statement of a view');
      }
    }
    if (view === undefined) throw new Error(`${file}: the view declares no function View.`);
    return viewBody(view, {
      clients,
      consumed: new Set(),
      file,
      found: { clients: [], elements: [], props: [], slots: [] },
      part: undefined,
      partProps,
      rest: undefined,
      sourceFile,
      texts: new Map(),
    });
  });
}
