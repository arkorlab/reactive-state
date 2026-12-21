import type { NextConfig } from 'next';

// Optional compatibility probe. The base C/M/X inputs still have no next.config.ts.
export default {
  basePath: '/preview',
  trailingSlash: true,
} satisfies NextConfig;
