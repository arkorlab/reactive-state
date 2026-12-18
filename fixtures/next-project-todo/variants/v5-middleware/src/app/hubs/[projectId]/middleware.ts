import type { RouteMiddleware } from '@arkorlab/reactive-state/server';
import { requirePublishedProject } from '@/publication';

export default (async ({ params }, next) => {
  await requirePublishedProject(params.projectId);
  const response = await next();
  response.headers.append('X-V5-Middleware', 'hub');
  return response;
}) satisfies RouteMiddleware<{ projectId: string }>;
