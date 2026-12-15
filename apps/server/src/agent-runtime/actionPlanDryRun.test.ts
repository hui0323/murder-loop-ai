import assert from 'node:assert/strict';
import type { TurnBrief } from '@murder-loop-ai/ai-contracts';
import { createInitialGameState } from '@murder-loop-ai/game-core';
import { createGameToolRuntime } from './gameTools';
import type { ToolCallContext } from './types';

const state = createInitialGameState();
const context: ToolCallContext = {
  caller: 'semantic_compiler',
  gameSessionId: 'dry-run-test',
  loopId: 'dry-run-test',
  turnId: 'turn-dry-run',
  stateVersion: 0,
  traceId: 'dry-run-test',
  deadlineAt: Date.now() + 60_000,
  remainingToolCalls: 4,
  state,
};

function candidate(orderedActions: TurnBrief['orderedActions']): TurnBrief {
  return {
    loopId: 'dry-run-test',
    turnId: 'turn-dry-run',
    inputStateVersion: 0,
    deadlineAt: new Date(Date.now() + 60_000).toISOString(),
    compilerVersion: 'semantic-compiler-v1',
    schemaVersion: 'world-model-v4',
    utteranceMode: 'command',
    resolvedReferences: [],
    orderedActions,
    globalConstraints: [],
    scopedConstraints: [],
    communications: [],
    candidateHandles: [],
    ambiguities: [],
  };
}

const opening: TurnBrief['orderedActions'][number] = {
  actionId: 'action-open-package',
  actorId: 'player',
  operation: 'act',
  targetIds: ['package'],
  scope: 'interior.contents',
  dependsOnActionIds: [],
  inputHandleIds: [],
  outputHandleIds: [],
  originalSpan: { start: 0, end: 4, text: '打开包裹' },
  intendedAudience: [],
};

const runtime = createGameToolRuntime();
const valid = await runtime.invoke('action_plan_dry_run', {
  brief: candidate([
    opening,
    {
      ...opening,
      actionId: 'action-inspect-ledger',
      operation: 'inspect',
      method: '查看旧笔记本夹层里的账页',
      dependsOnActionIds: ['action-open-package'],
      originalSpan: { start: 5, end: 18, text: '查看旧笔记本夹层里的账页。' },
    },
  ]),
}, context);
assert.equal(valid.result.ok, true);
assert.equal((valid.result.data as { ok: boolean }).ok, true);
assert.equal((valid.result.data as { plan: { actions: unknown[] } }).plan.actions.length, 2);

const invalid = await runtime.invoke('action_plan_dry_run', {
  brief: candidate([{
    ...opening,
    actionId: 'action-inspect-ledger',
    operation: 'inspect',
    targetIds: ['package_old_book'],
    originalSpan: { start: 0, end: 18, text: '查看旧笔记本夹层里的账页。' },
  }]),
}, context);
assert.equal(invalid.result.ok, true);
assert.equal((invalid.result.data as { ok: boolean }).ok, false);
assert.equal((invalid.result.data as { issues: Array<{ code: string }> }).issues[0].code, 'unsupported_target');
assert.equal(state.room.package.state.opened, false);
assert.equal(state.room.package_old_book.visible, false);

console.log('actionPlanDryRun: sequential validation, structured reason and no state mutation passed');
