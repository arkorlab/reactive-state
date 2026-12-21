import type { NextAdapter } from 'next';
import { describe, expect, it, vi } from 'vitest';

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
 * turns it on — the adapter of the final config, whichever wrapper set it, the platform's adapter
 * (`modifyConfig`, which the adapter calls after its own) included — and say why; taint of an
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

/** What `adapter` makes of `config`, in `phase`, of Next.js run in `/app`. */
async function modified(
  config: Record<string, unknown>,
  phase: string,
  adapter: NextAdapter = createReactiveAdapter(),
): Promise<unknown> {
  const context = { nextVersion: '16.5.0', phase, projectDir: '/app' };
  return adapter.modifyConfig?.(config as never, context as never);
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

/** A platform's adapter, whose `modifyConfig` is `modifyConfig`. */
function platformOf(modifyConfig: NonNullable<NextAdapter['modifyConfig']>): NextAdapter {
  return { modifyConfig, name: 'platform' };
}

describe('the adapter, of an application that runs no authority, around the platform’s adapter', () => {
  const PRODUCTION = 'phase-production-server';

  it('refuses the config the platform’s adapter turns taint on in, and names it', async () => {
    const adapter = createReactiveAdapter(
      platformOf((config) => {
        return {
          ...config,
          experimental: { ...config.experimental, taint: true },
        };
      }),
    );

    await expect(modified(configOf({}), PRODUCTION, adapter)).rejects.toThrow(
      `The config the platform's adapter, platform, returns ${REFUSAL}`,
    );
  });

  it('refuses the config the platform’s adapter turns taint on in, where it returns none', async () => {
    const adapter = createReactiveAdapter(
      platformOf((config) => {
        config.experimental = { ...config.experimental, taint: true };
        return undefined as never;
      }),
    );

    await expect(
      modified(configOf({ cachedNavigations: true }), PRODUCTION, adapter),
    ).rejects.toThrow(`The config the platform's adapter, platform, returns ${REFUSAL}`);
  });

  it('refuses the config the platform’s adapter returns afresh, taint on', async () => {
    const adapter = createReactiveAdapter(
      platformOf(
        () => ({ configFileName: 'platform.config.js', experimental: { taint: true } }) as never,
      ),
    );

    await expect(modified(configOf({ taint: false }), PRODUCTION, adapter)).rejects.toThrow(
      `The config the platform's adapter, platform, returns ${REFUSAL}`,
    );
  });

  it('still refuses the application’s own taint first, before the platform’s adapter runs', async () => {
    const modifyConfig = vi.fn<NonNullable<NextAdapter['modifyConfig']>>((config) => config);
    const adapter = createReactiveAdapter(platformOf(modifyConfig));

    await expect(modified(configOf({ taint: true }), PRODUCTION, adapter)).rejects.toThrow(
      `next.config.ts ${REFUSAL}`,
    );
    expect(modifyConfig).not.toHaveBeenCalled();
  });

  it.for([
    ['taint off', { taint: false }],
    ['taint unset', { cachedNavigations: true }],
    ['no experimental options', undefined],
  ] as const)('takes the config the platform’s adapter returns of %s', async ([, experimental]) => {
    const adapter = createReactiveAdapter(
      platformOf((config) => ({ ...config, assetPrefix: '/platform', experimental }) as never),
    );

    await expect(modified(configOf({}), PRODUCTION, adapter)).resolves.toMatchObject({
      assetPrefix: '/platform',
      transpilePackages: ['@arkorlab/reactive-state'],
    });
  });
});
