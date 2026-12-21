import { describe, expect, it } from 'vitest';

import { siteOf } from '../../src/cloudflare/env.ts';

/**
 * The site the object asks for the pages a shared view's artifacts are made of: the one its
 * environment names, through the project's access protection where it has a bypass, and none —
 * saying why — of no site, token or URL.
 */

describe('the site an object asks for pages', () => {
  it('goes to the site it is given', () => {
    expect(
      siteOf({ REACTIVE_ENGINE_TOKEN: 't', REACTIVE_SITE_URL: 'https://a.test//' }),
    ).toStrictEqual({ bypass: undefined, kind: 'site', origin: 'https://a.test', token: 't' });
  });

  it('takes no host of a platform’s for a site', () => {
    // A host a platform binds by a name of its own says nothing to the object: only the variable
    // the object reads names the site.
    const hosted: Record<string, string> = {
      HOST_URL: 'app.example.test',
      REACTIVE_ENGINE_TOKEN: 't',
    };

    expect(siteOf(hosted)).toMatchObject({
      kind: 'disabled',
      reason: expect.stringContaining('REACTIVE_SITE_URL'),
    });
  });

  it('sends a bypass in the header the environment names, and none without one', () => {
    const site = { REACTIVE_ENGINE_TOKEN: 't', REACTIVE_SITE_URL: 'https://a.test' };

    expect(
      siteOf({
        ...site,
        REACTIVE_ACCESS_BYPASS: 'b',
        REACTIVE_ACCESS_BYPASS_HEADER: 'x-test-bypass',
      }),
    ).toMatchObject({ bypass: { header: 'x-test-bypass', value: 'b' }, kind: 'site' });
    expect(siteOf({ ...site, REACTIVE_ACCESS_BYPASS: 'b' })).toMatchObject({
      bypass: undefined,
      kind: 'site',
    });
    expect(siteOf({ ...site, REACTIVE_ACCESS_BYPASS_HEADER: 'x-test-bypass' })).toMatchObject({
      bypass: undefined,
      kind: 'site',
    });
  });

  it('refuses a bypass header that is no header name, and says so', () => {
    expect(
      siteOf({
        REACTIVE_ACCESS_BYPASS: 'b',
        REACTIVE_ACCESS_BYPASS_HEADER: 'not a header',
        REACTIVE_ENGINE_TOKEN: 't',
        REACTIVE_SITE_URL: 'https://a.test',
      }),
    ).toMatchObject({
      kind: 'disabled',
      reason: expect.stringContaining('REACTIVE_ACCESS_BYPASS_HEADER'),
    });
  });

  it('goes nowhere without a site, a token, or a URL, and says which', () => {
    expect(siteOf({ REACTIVE_ENGINE_TOKEN: 't' })).toMatchObject({
      kind: 'disabled',
      reason: expect.stringContaining('REACTIVE_SITE_URL'),
    });
    expect(
      siteOf({ REACTIVE_ENGINE_TOKEN: ' ', REACTIVE_SITE_URL: 'https://a.test' }),
    ).toMatchObject({
      kind: 'disabled',
      reason: expect.stringContaining('REACTIVE_ENGINE_TOKEN'),
    });
    expect(siteOf({ REACTIVE_ENGINE_TOKEN: 't', REACTIVE_SITE_URL: 'not a url' })).toMatchObject({
      kind: 'disabled',
    });
  });
});
