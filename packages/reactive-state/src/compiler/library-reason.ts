import { isBuilder } from './builders.ts';
import type { InstalledRefusal, KnownRefusal, LibraryRead } from './reach-facts.ts';

/**
 * How a reason words a library the code imports (`Facts.library`): what it reads of it — names,
 * the default export, the whole, a load, an effect alone, types alone — of which module, in which of
 * the application's modules where the party's own is another, why the compile cannot judge it, and
 * what to do where there is something to: a sentence of one line, as a kept reason is
 * (`kept-reason.ts`). Of a module the list of known exports names (`known-exports.ts`), why the
 * list does not take the read: an export it has no reading of, the module read whole, an effect,
 * or what is installed where the code loads the package, or where its imports resolve to. A path that resolves to no file is said as such, no library;
 * and a builder of Drizzle's, which is a library to what Next.js renders alone (`asRendered`), as
 * one of those. What a route, a guard, a shared child and a shell say alike, and what a build
 * prints of each route it renders for each request.
 */

/** Why a library read is refused: its code is none the compile reads. */
const UNREAD = 'a library whose code the compile does not read';

/** What to do of a library a `'use client'` module reads, where the browser alone runs the read. */
const IN_THE_BROWSER =
  'where only the browser runs it, load it by `import()` in the handler or the effect';

/** What to do of a builder of Drizzle's where Next.js renders it. */
const IN_THE_AUTHORITY = "read it in a reactive component's server part, which the authority runs";

/** A specifier of a path, not a package's: what resolves to no file of the application's. */
const PATH = /^(?:\.{1,2}(?:\/|$)|\/)/u;

/** `names`, each quoted, as a list a sentence says: `` `a` ``, `` `a` and `b` ``, `` `a`, `b` and `c` ``. */
function listed(names: readonly string[]): string {
  const quoted = names.map((name) => `\`${name}\``);
  const last = quoted.pop();
  return quoted.length === 0 ? (last ?? '') : `${quoted.join(', ')} and ${last ?? ''}`;
}

/** What an import of `names` reads of its module: the whole, the default export, names. */
function readOf(names: readonly string[]): string {
  if (names.includes('*')) {
    return 'the whole';
  }
  const named = names.filter((name) => name !== 'default');
  if (named.length === names.length) {
    return listed(named);
  }
  return named.length === 0 ? 'the default export' : `the default export and ${listed(named)}`;
}

/**
 * Where the party reads it, of `own`, the party's own file where it is known: none where the
 * party's own code imports it; else the application's module that does, or exports it again.
 */
function whereOf(read: LibraryRead, own: string | undefined): string {
  const { form, importer } = read;
  const elsewhere = own !== undefined && importer !== undefined && importer.file !== own;
  if (form === 'again') {
    return elsewhere ? ` (exported again by \`${importer.module}\`)` : ' (exported again)';
  }
  return elsewhere ? ` (in \`${importer.module}\`)` : '';
}

/**
 * What an import or a re-export of types alone, inline, does, `version` said after its module and
 * `where` after that: it loads the module all the same.
 */
function typesSubject({ form, specifier }: LibraryRead, version: string, where: string): string {
  return form === 'again'
    ? `reaches types alone of \`${specifier}\`${version}${where} by \`export { type … }\`, which loads it all the same`
    : `imports types alone of \`${specifier}\`${version}${where} by \`import { type … }\`, which loads it all the same`;
}

/** What to write in place of an import or a re-export of `types` alone, inline. */
function typesAdvice({ form }: LibraryRead, types: readonly string[]): string {
  return `write \`${form === 'again' ? 'export' : 'import'} type { ${types.join(', ')} }\``;
}

/**
 * What a read of a module the list of known exports names does, `version` said after its module and
 * `where` last: brings types alone of it, imports it for its effect alone, loads it, or reads names
 * of it.
 */
function subjectOf(read: LibraryRead, version: string, where: string): string {
  const { form, names, specifier, types } = read;
  if (types !== undefined) {
    return typesSubject(read, version, where);
  }
  if (names.length === 0) {
    return `imports \`${specifier}\`${version} for its effect alone${where}`;
  }
  return form === 'loaded'
    ? `loads \`${specifier}\`${version} by \`import()\`${where}`
    : `reads ${readOf(names)} of \`${specifier}\`${version}${where}`;
}

/** The versions the list takes of one it read, `3.7.3`: `3.7.3 to 3.7.x`. */
function rangeOf(read: string): string {
  const [major = '', minor = ''] = read.split('.', 2);
  return `${read} to ${major}.${minor}.x`;
}

/**
 * What to do of a module of the list read whole, whose exports are read one by one: import each, or
 * export each again, by its name — of those the list names, where it names them (`exports`).
 */
function byName(read: LibraryRead, exports: readonly string[] = []): string {
  if (read.form !== 'again') {
    return 'import each by its name';
  }
  return exports.length === 0
    ? 'export each by its name'
    : `write \`export { ${exports.join(', ')} } from '${read.specifier}'\``;
}

/**
 * Why what is installed where the code of `read` loads its package is none the list read
 * (`InstalledRefusal`): `where` said after what it reads, and after where the compile's output
 * loads it, where that is not where its source's imports resolve to; and then, of a package that
 * one loads, which.
 */
function installedSaying(read: LibraryRead, known: InstalledRefusal, where: string): string {
  const place = `${known.output === true ? " where the compile's output loads it" : ''}${where}`;
  const { dependency } = known;
  // What is refused: the package read, or the one it loads, with its version where that is why.
  const version = known.why === 'version' ? ` ${known.installed}` : '';
  const loading = read.types === undefined ? 'which loads' : 'and with it';
  const said =
    dependency === undefined
      ? subjectOf(read, version, place)
      : `${subjectOf(read, '', place)}, ${loading} \`${dependency}\`${version}`;
  if (known.why === 'version') {
    return `${said}, a version the compile has not read (${rangeOf(known.read)})`;
  }
  if (known.why === 'linked') {
    return `${said}, a package linked from \`${known.from}\`, whose code the compile cannot tell by its version`;
  }
  if (known.why === 'unversioned') {
    return `${said}, a library whose installed version the compile cannot read`;
  }
  return known.installed === undefined
    ? `${said}, a package whose \`package.json\` gives no name`
    : `${said}, by which the package \`${known.installed}\` is installed, one the compile has no reading of`;
}

/**
 * Why a read of a module the list of known exports names is refused (`known`), and what to do of it
 * where there is something to: `where` said after what it reads.
 */
function knownSaying(read: LibraryRead, known: KnownRefusal, where: string): string {
  if (known.why === 'effect') {
    return `${subjectOf(read, '', where)}, which the compile has no reading of`;
  }
  if (known.why === 'whole') {
    return `${subjectOf(read, '', where)}, a library whose exports the compile reads one by one: ${byName(read, known.exports)}`;
  }
  let said: string;
  if (known.why === 'export') {
    const which = known.names.length === 1 ? 'an export' : 'exports';
    said = `reads ${readOf(known.names)} of \`${read.specifier}\`${where}, ${which} the compile has no reading of`;
  } else {
    said = installedSaying(read, known, where);
  }
  if (read.types !== undefined) {
    return `${said}: ${typesAdvice(read, read.types)}`;
  }
  return read.importer?.client === true && read.names.length > 0
    ? `${said}: ${IN_THE_BROWSER}`
    : said;
}

/**
 * Why a party is no one rendering for every visitor that reads `read` of a library, and what to do
 * of it: `own` its own file where it is known, which a module of the application's that imports the
 * library is said beside where it is another.
 */
export function librarySaying(read: LibraryRead, own?: string): string {
  const { form, importer, names, specifier, types } = read;
  const where = whereOf(read, own);
  if (read.known !== undefined) {
    return knownSaying(read, read.known, where);
  }
  if (PATH.test(specifier)) {
    return `reaches \`${specifier}\`${where}, a module the compile resolves to no file, and so cannot read`;
  }
  // Types alone and an effect alone read no name: said alike of any library, a builder of
  // Drizzle's among them, before what a builder's names are said to be.
  if (types !== undefined) {
    return `${typesSubject(read, '', where)}, ${UNREAD}: ${typesAdvice(read, types)}`;
  }
  if (names.length === 0) {
    return `imports \`${specifier}\` for its effect alone${where}, ${UNREAD}`;
  }
  if (isBuilder(specifier)) {
    return `reads ${readOf(names)} of \`${specifier}\`${where}, one of Drizzle's builders, as Next.js renders it, which holds no database: ${IN_THE_AUTHORITY}`;
  }
  const said =
    form === 'loaded'
      ? `loads \`${specifier}\` by \`import()\`${where}, ${UNREAD}`
      : `reads ${readOf(names)} of \`${specifier}\`${where}, ${UNREAD}`;
  return importer?.client === true ? `${said}: ${IN_THE_BROWSER}` : said;
}

/**
 * The same, of a read of a module the list of known exports names that the list does not take
 * (`LibraryRead.known`): none of any other library's, nor of none.
 */
export function listedSaying(read: LibraryRead | undefined, own?: string): string | undefined {
  return read?.known === undefined ? undefined : librarySaying(read, own);
}
