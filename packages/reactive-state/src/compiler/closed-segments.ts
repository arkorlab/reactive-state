import path from 'node:path';

import {
  type Identifier,
  isFunctionDeclaration,
  isIdentifier,
  isVariableDeclaration,
  type Node,
  type SourceFile,
} from 'typescript/ast';

import { topDeclarationOf, topLevelOf } from './closed-kept-names.ts';
import { exportedNames } from './closed-writes-holders.ts';
import { firstIn } from './first-runs.ts';
import { useOf } from './uses.ts';

/**
 * What a file of a route's segment exports for Next.js to read, as the closed rule of what a module
 * keeps between calls reads it (`closed-kept-declared.ts`): the `metadata` and the options of a
 * layout, of a page, and of the pages Next.js renders of an address it has none of and of a reader
 * it refuses; and the functions whose answer it reads of those and of a segment's images,
 * `generateMetadata`. Next.js hands neither to any code of the application's, so a value held there
 * is held by no one else, where no code of the module reads the name, nor exports it by another; and
 * what such a function answers, by the code alone that reads its name (`closed-part-answers.ts`), in
 * its module or in another's (`closed-parts.ts`).
 */

const SEGMENT =
  /^(?:apple-icon|forbidden|global-not-found|icon|layout|not-found|opengraph-image|page|twitter-image|unauthorized)\.[cm]?[jt]sx?$/u;

/** What a segment's file exports of an object or a list for Next.js to read. */
const EXPORTS: ReadonlySet<string> = new Set([
  'instant',
  'metadata',
  'preferredRegion',
  'viewport',
]);

/** The functions a segment's file exports whose answer Next.js reads. */
const ANSWERING: ReadonlySet<string> = new Set([
  'generateImageMetadata',
  'generateMetadata',
  'generateStaticParams',
  'generateViewport',
]);

/** Whether `file` is one of a segment's whose exports Next.js reads. */
function isSegment(file: string): boolean {
  return SEGMENT.test(path.basename(file));
}

/** Whether `name`, of `file`'s top level, is an object a segment exports for Next.js to read. */
export function isSegmentExport(file: string, name: string): boolean {
  return EXPORTS.has(name) && isSegment(file);
}

/**
 * Whether any code of `sourceFile` reads `name`, of its top level, but its declaration — or exports
 * it by another name, by which another module may take it, `export { metadata as site }`.
 */
export function isReadIn(sourceFile: SourceFile, name: string): boolean {
  const declared = topLevelOf(sourceFile).get(name);
  const isRead = (node: Node): boolean => {
    return (
      isIdentifier(node) &&
      node !== declared &&
      node.text === name &&
      topDeclarationOf(node) === declared
    );
  };
  return (
    exportedNames(sourceFile, name).some((each) => each !== name) ||
    firstIn(
      [sourceFile],
      (node) => (isRead(node) ? name : undefined),
      () => false,
    ) !== undefined
  );
}

/** The name `fn`, a function, is declared by, or a variable that holds it is. */
function nameOf(fn: Node): Identifier | undefined {
  if (isFunctionDeclaration(fn)) {
    return fn.name;
  }
  const { parent } = useOf(fn);
  return isVariableDeclaration(parent) && isIdentifier(parent.name) ? parent.name : undefined;
}

/** Whether `name` declares, in a segment's file, a function whose answer Next.js reads. */
export function isAnswering(name: Node): boolean {
  if (!isIdentifier(name) || !ANSWERING.has(name.text)) {
    return false;
  }
  const sourceFile = name.getSourceFile();
  return isSegment(sourceFile.fileName) && topLevelOf(sourceFile).get(name.text) === name;
}

/** The name a segment's file declares `fn` by, where Next.js reads what it answers. */
export function answeringName(fn: Node): Identifier | undefined {
  const name = nameOf(fn);
  return name !== undefined && isAnswering(name) ? name : undefined;
}
