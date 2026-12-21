import type { Routing } from './routes.ts';

/** No routes and no middleware: an application whose app directory holds neither. */
export const NO_ROUTING: Routing = { middleware: [], plain: [], roots: new Map(), routes: [] };
