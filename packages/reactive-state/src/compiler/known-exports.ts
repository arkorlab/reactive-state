/**
 * The closed list of the exports of packages the compiler's authors have read, at the version they
 * read: a read of a listed
 * module is no library read where each name it reads is listed and the installed version is a patch
 * of the minor read (`known-reads.ts`). Anything else stays the library read it was: an unlisted
 * package, export or version.
 *
 * Nothing checks at run time what a listed export does. What keeps the list true is the suite that
 * reads each package as this repository installs it (`test/known-exports-installed.test.tsx`), and
 * an entry is added, or its version moved, only with a reading of the code (`AGENTS.md`, "The list of
 * known exports").
 */

/**
 * What a listed export is, which the closed rules of what a module holds take at its word
 * (`closed-makers.ts`). Of each kind, the modules an import of it loads write no global and read
 * nothing that nothing tracks as they load, so that an import that only loads them, of types alone,
 * reads nothing:
 *
 * - `reads`, a function that only reads what it is handed, calls none of it, and answers none of
 *   it: text (`clsx`);
 * - `maker`, one whose answer a module may hold at its top level as no state (`cva`): a function
 *   that holds what the maker was handed where no code reaches it, writes none of it, and keeps
 *   nothing of a call;
 * - `component`, a component that renders what it is given (an icon, `Slot`), read as any
 *   component is: what an element gives it is read, and what a call hands it is handed on.
 */
export type KnownKind = 'component' | 'maker' | 'reads';

/** One module of a package, as an import names it, and what of it the compile has read. */
export interface KnownModule {
  /** The package whose `package.json` gives the version installed: `lucide-react`. */
  readonly package: string;
  /** The version read, `major.minor.patch`: the patches of its minor from it on are taken. */
  readonly version: string;
  /**
   * Each package the code read loads besides, by the version read, whose patches are taken alike:
   * every one, but React, which an application's own version of renders it.
   */
  readonly dependencies?: Readonly<Record<string, string>>;
  /** Each export read, by its name — `default` among them where it was read — and what it is. */
  readonly exports: Readonly<Record<string, KnownKind>>;
  /**
   * Every other export by a name, of one kind, but those `but` names — a package's icons, some
   * thousand of them, and not the few exports that are none — never the default export.
   */
  readonly otherwise?: { readonly kind: KnownKind; readonly but: readonly string[] };
  /** Whether an import for its effect alone, `import 'client-only'`, reads nothing. */
  readonly inert?: true;
}

/**
 * The list, by the module as an import names it: a subpath is another module, so that
 * `lucide-react/dynamic` is none of it. `radix-ui`, whose `Slot` is `@radix-ui/react-slot`'s, was
 * read and is held back (`test/support/known-held-back.ts`).
 */
export const KNOWN_EXPORTS: ReadonlyMap<string, KnownModule> = new Map<string, KnownModule>([
  [
    '@radix-ui/react-slot',
    {
      dependencies: { '@radix-ui/react-compose-refs': '1.1.7', '@radix-ui/utils': '0.0.5' },
      exports: { Slot: 'component' },
      package: '@radix-ui/react-slot',
      version: '1.5.3',
    },
  ],
  [
    'class-variance-authority',
    {
      dependencies: { clsx: '2.1.1' },
      exports: { cva: 'maker', cx: 'reads' },
      package: 'class-variance-authority',
      version: '0.7.1',
    },
  ],
  ['client-only', { exports: {}, inert: true, package: 'client-only', version: '0.0.1' }],
  ['clsx', { exports: { clsx: 'reads', default: 'reads' }, package: 'clsx', version: '2.1.1' }],
  [
    'cn',
    {
      // Not `createEngine`, whose answer keeps a memo of its own answers, as `cn` does.
      exports: { clsx: 'reads', cn: 'reads', twJoin: 'reads', twMerge: 'reads' },
      package: 'cn',
      version: '0.5.2',
    },
  ],
  [
    'lucide-react',
    {
      exports: {},
      // What the package exports that is no icon: its maker of one and what it renders one by, the
      // whole of its icons, and the context an application gives them.
      otherwise: {
        but: ['Icon', 'LucideProvider', 'createLucideIcon', 'icons', 'useLucideContext'],
        kind: 'component',
      },
      package: 'lucide-react',
      version: '1.91.0',
    },
  ],
  [
    'tailwind-merge',
    {
      exports: { twJoin: 'reads', twMerge: 'reads' },
      package: 'tailwind-merge',
      version: '3.7.3',
    },
  ],
]);
