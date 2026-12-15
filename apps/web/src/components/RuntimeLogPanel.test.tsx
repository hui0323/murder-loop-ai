import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { RuntimeLogDetails } from './RuntimeLogPanel';

const html = renderToStaticMarkup(
  <RuntimeLogDetails
    fallbackReason="shadow_incomplete"
    record={{
      payload: {
        kind: 'completed',
        report: {
          replay: {
            semantic: {
              status: 'failed',
              durationMs: 12648,
              issues: ['semantic_compiler exceeded the model-call budget of 4.'],
              toolTraces: [{
                toolName: 'reference_list_candidates',
                ok: true,
                cached: false,
                durationMs: 2,
                stateVersion: 9,
              }],
            },
          },
        },
      },
    }}
    turnTiming={{
      entries: [{ stageId: 'semantic-compiler', durationMs: 12648, status: 'failed' }],
      totalMs: 30221,
      wallClockMs: 16532,
      slowest: { stageId: 'semantic-compiler', durationMs: 12648 },
    }}
  />,
);

assert.match(html, /运行日志|降级原因/);
assert.match(html, /semantic_compiler exceeded the model-call budget of 4/);
assert.match(html, /reference_list_candidates/);
assert.match(html, /12648 ms/);
assert.match(html, /v9/);
console.log('RuntimeLogPanel: failure reason, tool trace and stage timing passed');
