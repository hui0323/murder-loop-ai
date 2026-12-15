import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { ErrorLogStore } from './errorLogStore';

const directory = mkdtempSync(join(process.cwd(), '.error-log-test-'));
const filePath = join(directory, 'errors.ndjson');

try {
  const store = new ErrorLogStore({
    filePath,
    now: () => new Date('2026-12-15T04:00:00.000Z'),
  });
  store.warn({
    event: 'turn.intent_unconfirmed',
    stage: 'turn_confirmation',
    message: 'Action intent was not confirmed.',
    requestId: 'request-1',
    turnId: 'turn-1',
    reason: 'unsupported_target',
    details: { targetId: 'package_old_book', apiKey: 'must-not-be-written' },
  });
  store.error({
    event: 'ai.completion_failed',
    stage: 'ai_completion',
    message: 'AI completion failed.',
    error: new Error('invalid JSON'),
  });

  const persistedStore = new ErrorLogStore({ filePath });
  assert.deepEqual(
    persistedStore.list().map((record) => record.event),
    ['ai.completion_failed', 'turn.intent_unconfirmed'],
  );
  assert.equal(persistedStore.list(50, 'warn').length, 1);
  assert.equal(persistedStore.list(1).length, 1);
  assert.equal(persistedStore.list()[1]?.reason, 'unsupported_target');
  assert.equal(
    (persistedStore.list()[1]?.details as { apiKey: string }).apiKey,
    '[REDACTED]',
  );
  assert.match(
    (persistedStore.list()[0]?.error as { stack: string }).stack,
    /invalid JSON/,
  );

  const lines = readFileSync(filePath, 'utf8').trim().split('\n');
  assert.equal(lines.length, 2);
  assert.doesNotMatch(lines.join('\n'), /must-not-be-written/);

  const memoryStore = new ErrorLogStore({ filePath: null });
  memoryStore.warn({
    event: 'memory.warning',
    stage: 'test',
    message: 'Memory-only record.',
  });
  assert.equal(memoryStore.list()[0]?.event, 'memory.warning');
} finally {
  rmSync(directory, { recursive: true, force: true });
}
