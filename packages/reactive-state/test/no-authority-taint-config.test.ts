import { describe, expect, it } from 'vitest';

import { createReactiveAdapter } from '../src/next/adapter.ts';
import {
  loaderOptions,
  REACTIVE_SOURCES,
  reactiveRule,
  withReactiveState,
} from '../src/next/config.ts';

/**
 * Next.js's taint (`experimental.taint`) of an application that runs no authority
 * (`authority: false`): React refuses a tainted object by its identity, and a root of such an
 * application hands its Client Components the props and the states of each component as copies, as
 * JSON carries them, which have none. So `withReactiveState` and the adapter refuse the config that
 * turns it on — the adapter of the final config, whichever wrapper set it — and say why; taint of an
 * application with the authority, and an application that runs none with taint off, are as before.
 */

/** What a refusal says of itself, after whose config it is. */
const REFUSAL =
  'sets `experimental.taint`, and an application that runs no authority (`authority: false`) hands its Client Components the props and the states of each component as copies, as JSON carries them: React refuses a tainted object (`experimental_taintObjectReference`) by its identity, which a copy has none of, so what was tainted would reach the browser. Leave `experimental.taint` off of this application, and keep what must not reach the browser out of what the server part of a component hands its client.';

describe('withReactiveState, of an application that runs no authority', () => {
  it('refuses a config that turns taint on, and says why', () => {
    expect(() =>
      withReactiveState({ experimental: { taint: true } }, { authority: false, root: '/app' }),
    ).toThrow(`The config withReactiveState is given ${REFUSAL}`);
  });

  it.for([
    ['taint off', { experimental: { taint: false } }],
    ['taint unset', { experimental: { cachedNavigations: true } }],
    ['no experimental options', {}],
  ] as const)('takes a config of %s', ([, config]) => {
    const made = withReactiveState(config, { authority: false, root: '/app' });

    expect(made.turbopack?.rules).toHaveProperty([REACTIVE_SOURCES]);
  });

  it('takes a config that turns taint on of an application with the authority', () => {
    const made = withReactiveState({ experimental: { taint: true } }, { root: '/app' });

    expect(made.experimental).toStrictEqual({ taint: true });
    expect(made.turbopack?.rules).toHaveProperty([REACTIVE_SOURCES]);
  });
});

/** The config of an application that runs no authority, whose `experimental` is `experimental`. */
function configOf(experimental: unknown): Record<string, unknown> {
  return {
    configFileName: 'next.config.ts',
    experimental,
    turbopack: {
      rules: {
        [REACTIVE_SOURCES]: reactiveRule(loaderOptions({ authority: false, root: '/app' })),
      },
    },
  };
}

/** What the adapter makes of `config`, in `phase`, of Next.js run in `/app`. */
async function modified(config: Record<string, unknown>, phase: string): Promise<unknown> {
  const context = { nextVersion: '16.5.0', phase, projectDir: '/app' };
  return createReactiveAdapter().modifyConfig?.(config as never, context as never);
}

describe('the adapter, of an application that runs no authority', () => {
  it.for(['phase-production-build', 'phase-development-server', 'phase-production-server'])(
    'refuses the final config that turns taint on, in %s',
    async (phase) => {
      await expect(modified(configOf({ taint: true }), phase)).rejects.toThrow(
        `next.config.ts ${REFUSAL}`,
      );
    },
  );

  it.for([{ taint: false }, {}, undefined])('takes a config of taint %j', async (experimental) => {
    await expect(
      modified(configOf(experimental), 'phase-production-server'),
    ).resolves.toMatchObject({ transpilePackages: ['@arkorlab/reactive-state'] });
  });
});
