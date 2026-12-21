import { describe, expect, it } from 'vitest';

import { compilerApplications, stateFixture } from './support/compiler-applications.ts';

/** A discarded class definition in an initializer the authority must evaluate. */
const fixture = stateFixture('eager-classes', 'EagerClasses', 'ok');

/** Class definition executes static work and computed names while deferring instance work. */
describe('eager class definition exceptions', () => {
  const { apps, compile } = compilerApplications();

  it.each([
    "(class { constructor() { throw new Error('later'); } })",
    "(class { value = decodeURIComponent('%'); })",
    "(class { method() { throw new Error('later'); } })",
    "(class { static method() { decodeURIComponent('%'); } })",
    "(class { static value = () => { throw new Error('later'); }; })",
    "(class { static { try { throw new Error('caught'); } catch {} } })",
    "(class { static { try { decodeURIComponent('%'); } catch {} } })",
    "(class { static { if (false) { throw new Error('skipped'); } } })",
    "(class { static { if (false) { decodeURIComponent('%'); } } })",
    "(class { ['value'] = decodeURIComponent('%'); })",
    "(class { static get value() { throw new Error('later'); } })",
  ])('keeps deferred work and handled or skipped static exceptions: %s', async (expression) => {
    const app = await fixture(expression);
    apps.push(app);

    expect(compile(app).refusals).toStrictEqual([]);
  });
});
