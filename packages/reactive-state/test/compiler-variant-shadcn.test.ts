import { realpathSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { Compiled } from '../src/compiler/index.ts';
import type { KnownModule } from '../src/compiler/known-exports.ts';
import { type Application, output, variantApplication } from './fixtures/application.ts';
import { HELD_BACK } from './support/known-held-back.ts';
import { BOARD_ROUTE, HUB_ROUTE, routeJudgement, TEAM_HUB_ROUTE } from './support/routes.ts';

/**
 * The project fixture's variant `shadcn`, the fixture on shadcn/ui's stack (the variant's own README
 * says what reads what), and its overlay `shadcn-v4`, the style a new application is given, each
 * compiled by the list of the exports the compiler has read (`known-exports.ts`), of the packages as
 * this repository installs them: every route, whether its document is shared and whether it keeps a
 * shell, and every component that reads the stack, with each reason word for word. Of the variant
 * nothing is refused for the stack: shadcn/ui's `Button`, of `cva(…)` and `React.forwardRef(…)` held
 * at its module's top level, is what makers answer, no state. What is refused is refused of the
 * fixture as it is. Of the overlay what reads its `Button` is refused for `Slot` of `radix-ui`, which
 * was read and is held back (`support/known-held-back.ts`).
 */

/** The list as the compile reads it here: as it is, and one test's entry beside it. */
const LIST = vi.hoisted(() => new Map<string, KnownModule>());

vi.mock(import('../src/compiler/known-exports.ts'), async (importOriginal) => {
  const { KNOWN_EXPORTS } = await importOriginal();
  for (const [specifier, entry] of KNOWN_EXPORTS) {
    LIST.set(specifier, entry);
  }
  return { KNOWN_EXPORTS: LIST };
});

/** What the list says of the packages the variant imports: each it names but `cn`, of its overlay. */
const IMPORTED = [...LIST].filter(([specifier]) => specifier !== 'cn');

/** What a manifest says of one route, as the suite pins it. */
interface Judged {
  readonly shared: boolean;
  readonly private?: string | undefined;
  readonly shell?: unknown;
  readonly unshelled?: string;
}

interface Manifest {
  readonly routes: readonly (Judged & { readonly route: string })[];
  readonly components: Readonly<
    Record<string, { readonly shareable: boolean; readonly unshared?: string }>
  >;
}

/** What one compile says of each route, and of each component that reads the stack. */
interface Said {
  readonly routes: Readonly<Record<string, Judged>>;
  /** Why each is no shared child; `shareable` of one that is. */
  readonly components: Readonly<Record<string, string>>;
}

/** The components that import the stack, or render what does. */
const READING = [
  'components/board-link',
  'components/public-board',
  'components/public-board-layout',
  'components/public-board-stats',
] as const;

const CHILDREN = 'is handed nodes (`children`), which its parent renders for its own session';

/** The routes neither style shares, and for no reason of the stack's. */
const OTHERS = {
  '/projects/[projectId]': {
    private:
      "`components/project` is given props beside its route's params (`filter`, `selectedId`)",
    shared: false,
  },
  '/projects/[projectId]/publication': {
    private: "`components/publication-settings` reads the session's identity (`requireUser`)",
    shared: false,
    unshelled:
      '`components/publication-settings` holds a state, which each session’s frame carries',
  },
} as const;

/** What the compile says of the variant. */
const SAID: Said = {
  components: {
    'components/board-link': 'shareable',
    'components/public-board': `\`components/public-board-layout\` ${CHILDREN}`,
    'components/public-board-layout': `\`components/public-board-layout\` ${CHILDREN}`,
    'components/public-board-stats': 'shareable',
  },
  routes: {
    '/boards/[projectId]': { shared: BOARD_ROUTE.shared },
    '/hubs/[projectId]': {
      private: HUB_ROUTE.private,
      shared: false,
      shell: HUB_ROUTE.shell,
    },
    '/teams/[projectId]/hub': {
      private: TEAM_HUB_ROUTE.private,
      shared: false,
      shell: TEAM_HUB_ROUTE.shell,
    },
    ...OTHERS,
  },
};

/** What `compiled`, of `app`, says (`Said`). */
function saidOf(compiled: Compiled, app: Application): Said {
  const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as Manifest;
  return {
    components: Object.fromEntries(
      READING.map((name) => [name, manifest.components[name]?.unshared ?? 'shareable']),
    ),
    routes: Object.fromEntries(
      manifest.routes.map(({ private: reason, route, shared, shell, unshelled }) => {
        const said = {
          shared,
          ...(reason !== undefined && { private: reason }),
          ...(shell !== undefined && { shell }),
          ...(unshelled !== undefined && { unshelled }),
        };
        return [route, said];
      }),
    ),
  };
}

/** The packages whose `package.json` a compile read, by their names and versions. */
function packagesRead(compiled: Compiled): ReadonlySet<string> {
  const manifests = [...compiled.reads].filter(([file]) => path.basename(file) === 'package.json');
  return new Set(
    manifests.map(([, text]) => {
      const { name, version } = JSON.parse(text) as { name: string; version: string };
      return `${name}@${version}`;
    }),
  );
}

describe('the fixture’s variant on shadcn/ui’s stack', () => {
  const { apps, compile } = routeJudgement();

  it('shares the board, its stats and the link to it, and keeps both hubs’ shells', async () => {
    const app = await variantApplication(['shadcn']);
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);
    expect(saidOf(compiled, app)).toStrictEqual(SAID);
    // Each by the version installed, which its entry takes, with those each loads.
    expect(packagesRead(compiled)).toStrictEqual(
      new Set(
        IMPORTED.flatMap(([, { dependencies = {}, package: name, version }]) =>
          Object.entries({ [name]: version, ...dependencies }).map((each) => each.join('@')),
        ),
      ),
    );
  });

  it.each(IMPORTED.map(([specifier]) => specifier))(
    'has `%s` installed for the fixture as for this package',
    (specifier) => {
      const installed = (from: string): string =>
        realpathSync(path.resolve(import.meta.dirname, from, 'node_modules', specifier));

      expect(installed('../../../fixtures/next-project-todo')).toBe(installed('..'));
    },
  );
});

/** Why what reads shadcn/ui's `Button` of `radix-ui` is refused, held back from the list. */
const SLOT =
  'reads `Slot` of `radix-ui` (in `components/ui/button.tsx`), a library whose code the compile does not read';

describe('the overlay `shadcn-v4` on it, of the style a new application of shadcn/ui is given', () => {
  const { apps, compile } = routeJudgement();

  /** What a compile says of the variant with its overlay over it, and the packages it read. */
  async function compiled(): Promise<{ readonly said: Said; readonly read: ReadonlySet<string> }> {
    const app = await variantApplication(['shadcn', 'shadcn-v4']);
    apps.push(app);
    const result = compile(app);

    expect(result.refusals).toStrictEqual([]);

    return { read: packagesRead(result), said: saidOf(result, app) };
  }

  it('shares what the variant does, `cn` of `cn` among it, but what reads `Slot` of `radix-ui`, held back', async () => {
    const { read, said } = await compiled();

    expect(said).toStrictEqual({
      components: {
        ...SAID.components,
        'components/board-link': `\`components/board-link\` ${SLOT}`,
      },
      routes: {
        ...SAID.routes,
        '/hubs/[projectId]': {
          private: HUB_ROUTE.private,
          shared: false,
          unshelled: `\`app/hubs/[projectId]/layout.tsx\` ${SLOT}`,
        },
      },
    });
    // `clsx` as `class-variance-authority`'s dependency alone: nothing here imports it, nor
    // `tailwind-merge`, and the list does not name `radix-ui`.
    expect(
      [...read].filter((each) => /^(?:cn|radix-ui|clsx|tailwind-merge)@/u.test(each)),
    ).toStrictEqual(['clsx@2.1.1', 'cn@0.5.2']);
  });

  it('shares the rest too, were `Slot` of `radix-ui` listed', async () => {
    for (const [specifier, entry] of HELD_BACK) {
      LIST.set(specifier, entry);
    }
    onTestFinished(() => {
      for (const specifier of HELD_BACK.keys()) {
        LIST.delete(specifier);
      }
    });

    const { said } = await compiled();

    expect(said).toStrictEqual(SAID);
  });

  it.each(['cn', 'radix-ui'])(
    'has `%s` installed for the fixture as for this package',
    (specifier) => {
      const installed = (from: string): string =>
        realpathSync(path.resolve(import.meta.dirname, from, 'node_modules', specifier));

      expect(installed('../../../fixtures/next-project-todo')).toBe(installed('..'));
    },
  );
});
