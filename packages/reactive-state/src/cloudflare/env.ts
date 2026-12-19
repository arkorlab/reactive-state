/**
 * What the authority's Durable Object reads from its environment: where the application's site is,
 * which it asks for the pages a shared view's artifacts are made of, and what its requests there
 * present. All of it is optional: an object without it shares no view, and answers everything else.
 */
export interface AuthorityEnv {
  /** The internal token the application's own routes take (`x-reactive-internal`). */
  readonly REACTIVE_ENGINE_TOKEN?: string;
  /** The application's origin, for a shared view's artifacts. */
  readonly REACTIVE_SITE_URL?: string;
  /** A bypass of the site's access protection, when it has one, sent in the header named below. */
  readonly REACTIVE_ACCESS_BYPASS?: string;
  /** The header the site's access protection takes a bypass in; without it, none is sent. */
  readonly REACTIVE_ACCESS_BYPASS_HEADER?: string;
  /** `on` reports what the object follows to its log, a minute apart (`diagnostics.ts`). */
  readonly REACTIVE_DIAGNOSTICS?: string;
}

/** A bypass of the site's access protection: the header it goes in, and its value. */
interface SiteBypass {
  readonly header: string;
  readonly value: string;
}

/** The site a shared view's artifacts are asked of, and what its requests carry; or why none is. */
export type SiteTarget =
  | {
      readonly kind: 'site';
      /** The origin, without a trailing slash, that the application's paths are appended to. */
      readonly origin: string;
      readonly token: string;
      readonly bypass: SiteBypass | undefined;
    }
  | { readonly kind: 'disabled'; readonly reason: string };

/** A header's name as HTTP writes one: a token of RFC 9110's characters. */
const HEADER_NAME = /^[\w!#$%&'*+.^`|~-]+$/u;

/** A variable left empty, which reads as one not set. */
function setting(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed === undefined || trimmed === '' ? undefined : trimmed;
}

function withoutTrailingSlashes(url: string): string {
  let end = url.length;
  while (end > 0 && url[end - 1] === '/') {
    end -= 1;
  }
  return url.slice(0, end);
}

/**
 * The site the object asks for pages (`REACTIVE_SITE_URL`), the internal token its routes take, and
 * the bypass its access protection lets through, where the environment names both its header and
 * its value. Without a site or a token, it asks for none — the reason is answered instead.
 */
export function siteOf(env: AuthorityEnv): SiteTarget {
  const site = setting(env.REACTIVE_SITE_URL);
  if (site === undefined) {
    return {
      kind: 'disabled',
      reason: 'REACTIVE_SITE_URL is not set: there is no site to ask for pages.',
    };
  }
  if (!URL.canParse(site)) {
    return { kind: 'disabled', reason: `${site} is not a URL of a site.` };
  }
  const credential = setting(env.REACTIVE_ENGINE_TOKEN);
  if (credential === undefined) {
    return {
      kind: 'disabled',
      reason: 'REACTIVE_ENGINE_TOKEN is not set: the object asks its site for nothing without it.',
    };
  }
  const header = setting(env.REACTIVE_ACCESS_BYPASS_HEADER);
  if (header !== undefined && !HEADER_NAME.test(header)) {
    return {
      kind: 'disabled',
      reason: `REACTIVE_ACCESS_BYPASS_HEADER is no header name: ${header}`,
    };
  }
  const value = setting(env.REACTIVE_ACCESS_BYPASS);
  return {
    bypass: header === undefined || value === undefined ? undefined : { header, value },
    kind: 'site',
    origin: withoutTrailingSlashes(site),
    token: credential,
  };
}
