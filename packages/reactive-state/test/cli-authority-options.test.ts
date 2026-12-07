import { describe, expect, it } from 'vitest';

import { optionsOf, startOf } from '../src/cli/authority-start.ts';
import { database } from '../src/server/schema.ts';
import { readSiteShape } from '../src/site-paths.ts';

const ARGS = ['build', 'components'];
const ENV = { REACTIVE_ENGINE_TOKEN: 'token', REACTIVE_ENGINE_PORT: '0' };

describe('authority process options', () => {
  it.each([
    { args: ['--memory'], directory: undefined },
    { args: [], directory: '.data/authority' },
    { args: ['--state-dir', 'local'], directory: 'local' },
  ])('selects the storage requested by $args', async ({ args, directory }) => {
    const application = { programs: [], database: database({}), stateDir: 'registry' };
    const options = await optionsOf(application, startOf([...ARGS, ...args], ENV));

    expect(options.stateDir).toBe(directory);
    expect(Object.hasOwn(options, 'stateDir')).toBe(directory !== undefined);
    expect(application.stateDir).toBe('registry');
  });

  it.each(['65536', '-1', '1.2', '', ' ', '1e2', undefined])(
    'refuses port %s at startup',
    (port) => {
      expect(() => startOf(ARGS, { ...ENV, REACTIVE_ENGINE_PORT: port })).toThrow(
        'REACTIVE_ENGINE_PORT',
      );
    },
  );

  it.each(['0', '65535'])('accepts port %s', (port) => {
    expect(startOf(ARGS, { ...ENV, REACTIVE_ENGINE_PORT: port }).port).toBe(Number(port));
  });
});

describe('site shapes received by the authority', () => {
  it.each([
    { basePath: 'docs', trailingSlash: false },
    { basePath: '/docs/', trailingSlash: true },
    { basePath: '/', trailingSlash: true },
    { basePath: '/'.padEnd(513, 'a'), trailingSlash: false },
    { basePath: '', trailingSlash: true, skipTrailingSlashRedirect: 1 },
  ])('refuses malformed shape %#', (shape) => {
    expect(readSiteShape(shape)).toBeUndefined();
  });

  it('retains valid slash options', () => {
    const shape = { basePath: '/docs', trailingSlash: false, skipTrailingSlashRedirect: true };

    expect(readSiteShape(shape)).toStrictEqual(shape);
  });
});
