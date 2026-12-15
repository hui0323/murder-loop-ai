import assert from 'node:assert/strict';
import Fastify from 'fastify';
import { ErrorLogStore } from '../logging/errorLogStore';
import { errorLogsRoute } from './errorLogs';

const app = Fastify({ logger: false });
const store = new ErrorLogStore({ filePath: null });
store.warn({
  event: 'turn.intent_unconfirmed',
  stage: 'turn_confirmation',
  message: 'Action intent was not confirmed.',
});
store.error({
  event: 'route.failed',
  stage: 'http_request',
  message: 'Route failed.',
});
await app.register(errorLogsRoute, { store });

const list = await app.inject({ method: 'GET', url: '/api/debug/error-logs?limit=1' });
assert.equal(list.statusCode, 200);
assert.equal(list.json().logs.length, 1);
assert.equal(list.json().logs[0].event, 'route.failed');

const warnings = await app.inject({ method: 'GET', url: '/api/debug/error-logs?level=warn' });
assert.equal(warnings.statusCode, 200);
assert.equal(warnings.json().logs.length, 1);
assert.equal(warnings.json().logs[0].event, 'turn.intent_unconfirmed');

await app.close();
