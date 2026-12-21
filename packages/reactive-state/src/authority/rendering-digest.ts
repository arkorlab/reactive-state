import { createHash } from 'node:crypto';

/**
 * A shell's rendering's digest in the order it renders in (`shell-render.ts`), which a change of
 * order alone changes, as the browser applies it (`style`): its own data written as JSON writes it,
 * each object's keys in their order, `undefined` left out — and a shared child's tree by what its
 * own digest, of its rendering in order (`shared-children.ts`), says of it, beside which child and
 * generation it is: written no more. A shared child is one only where a node of the rendering
 * stands (`Rendered`): the rendering itself, an element's children, a client part's slots, a site's
 * content and each of its items'. What a prop, a state, a site's inputs or an item holds is data,
 * written whole however it is shaped — a client part's JSON as much as an element's props, whose
 * nodes the host renders of them besides.
 */

/** How a value is written to `out` (see above). */
type Writer = (value: unknown, out: string[]) => void;

/** How each member of a record is written, by its key: none, where it is left out. */
type Fields = (key: string) => Writer | undefined;

/** Whether `record` is a shared child as a rendering holds one (`RenderedShared`). */
function sharedChild(record: Readonly<Record<string, unknown>>): boolean {
  return (
    record['kind'] === 'shared' &&
    typeof record['child'] === 'string' &&
    typeof record['digest'] === 'string' &&
    typeof record['generation'] === 'number'
  );
}

/** `list`, an array, written to `out`: each element by `each`, `undefined` as JSON writes it. */
function writtenList(list: readonly unknown[], out: string[], each: Writer): void {
  out.push('[');
  for (let index = 0; index < list.length; index += 1) {
    // Validated own data: inherited traversal and indices are no values.
    const item: unknown = Object.getOwnPropertyDescriptor(list, String(index))?.value;
    out.push(index === 0 ? '' : ',');
    each(item, out);
  }
  out.push(']');
}

/** `record`, an object, written to `out`: its keys in their order, each as `fields` says. */
function writtenRecord(
  record: Readonly<Record<string, unknown>>,
  out: string[],
  fields: Fields,
): void {
  let first = true;
  out.push('{');
  for (const key of Object.keys(record)) {
    const item: unknown = Object.getOwnPropertyDescriptor(record, key)?.value;
    const writer = fields(key);
    if (item !== undefined && writer !== undefined) {
      out.push(first ? '' : ',', JSON.stringify(key), ':');
      first = false;
      writer(item, out);
    }
  }
  out.push('}');
}

/** `value`, data, written whole to `out`. */
function writtenData(value: unknown, out: string[]): void {
  if (typeof value !== 'object' || value === null) {
    // `undefined` in an array, as JSON writes it.
    out.push(value === undefined ? 'null' : JSON.stringify(value));
  } else if (Array.isArray(value)) {
    writtenList(value, out, writtenData);
  } else {
    writtenRecord(value as Readonly<Record<string, unknown>>, out, () => writtenData);
  }
}

/** `value` written to `out` as `fields` says of a record — and whole where it is no record. */
function writtenFields(value: unknown, out: string[], fields: Fields): void {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    writtenRecord(value as Readonly<Record<string, unknown>>, out, fields);
  } else {
    writtenData(value, out);
  }
}

/** Every member of a record written whole. */
const WHOLE: Fields = () => writtenData;

/** A record each of whose values `each` writes: a client part's slots, its sites. */
function eachValue(each: Writer): Writer {
  return (value, out) => {
    writtenFields(value, out, () => each);
  };
}

/** An item of a list site (`RenderedItem`): its content a node, its key and item data. */
function writtenItem(value: unknown, out: string[]): void {
  writtenFields(value, out, (key) => (key === 'content' ? writtenNode : writtenData));
}

/** A site (`RenderedSite`): its content and its items' nodes, its inputs and refusal data. */
function writtenSite(value: unknown, out: string[]): void {
  writtenFields(value, out, (key) => {
    if (key === 'content') {
      return writtenNode;
    }
    return key === 'items' ? writtenItems : writtenData;
  });
}

/** A list site's items (`RenderedItem`), each written as one; whole where they are no list. */
function writtenItems(value: unknown, out: string[]): void {
  if (Array.isArray(value)) {
    writtenList(value, out, writtenItem);
  } else {
    writtenData(value, out);
  }
}

/** A client part (`ClientPart`): its slots nodes, its sites; its props, states and instance data. */
function writtenPart(value: unknown, out: string[]): void {
  writtenFields(value, out, (key) => {
    if (key === 'slots') {
      return eachValue(writtenNode);
    }
    return key === 'sites' ? eachValue(writtenSite) : writtenData;
  });
}

/** How a node's members are written, by its kind (`Rendered`): of a shared child, none of its tree. */
function nodeFields(record: Readonly<Record<string, unknown>>): Fields {
  switch (record['kind']) {
    case 'element':
    case 'fragment':
    case 'module': {
      return (key) => (key === 'children' ? writtenNode : writtenData);
    }
    case 'client': {
      return (key) => (key === 'part' ? writtenPart : writtenData);
    }
    case 'shared': {
      return sharedChild(record) ? (key) => (key === 'tree' ? undefined : writtenData) : WHOLE;
    }
    default: {
      return WHOLE;
    }
  }
}

/** `value`, a node or a list of them (`Rendered`), written to `out` (see above). */
function writtenNode(value: unknown, out: string[]): void {
  if (typeof value !== 'object' || value === null) {
    writtenData(value, out);
  } else if (Array.isArray(value)) {
    writtenList(value, out, writtenNode);
  } else {
    const record = value as Readonly<Record<string, unknown>>;
    writtenRecord(record, out, nodeFields(record));
  }
}

/** The SHA-256 of `rendering` as it is written in the order it renders in (see above), in hex. */
export function renderingDigest(rendering: unknown): string {
  const out: string[] = [];
  writtenNode(rendering, out);
  return createHash('sha256').update(out.join('')).digest('hex');
}
