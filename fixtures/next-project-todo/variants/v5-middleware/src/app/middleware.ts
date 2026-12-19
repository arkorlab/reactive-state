import type { RouteMiddleware } from '@arkorlab/reactive-state/server';

export default (async (_context, next) => {
  const requestId = crypto.randomUUID();
  const response = await next();
  response.headers.set('X-V5-Request', requestId);
  response.headers.append('X-V5-Middleware', 'root');
  return response;
}) satisfies RouteMiddleware;
