import type { FastifyInstance } from 'fastify';
import { errorLogStore, type ErrorLogLevel, type ErrorLogStore } from '../logging/errorLogStore';

interface ErrorLogsRouteOptions {
  store?: ErrorLogStore;
}

export async function errorLogsRoute(
  app: FastifyInstance,
  options: ErrorLogsRouteOptions = {},
) {
  const store = options.store ?? errorLogStore;

  app.get('/api/debug/error-logs', async (request) => {
    const query = request.query as { limit?: string; level?: string };
    const requestedLimit = Number(query.limit ?? 50);
    const limit = Number.isFinite(requestedLimit) ? requestedLimit : 50;
    const level: ErrorLogLevel | undefined = query.level === 'error' || query.level === 'warn'
      ? query.level
      : undefined;
    return { logs: store.list(limit, level) };
  });
}
