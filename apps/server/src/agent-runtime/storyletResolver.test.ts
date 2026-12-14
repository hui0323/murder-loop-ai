import assert from 'node:assert/strict';
import type OpenAI from 'openai';
import type { TurnBrief } from '@murder-loop-ai/ai-contracts';
import { createInitialGameState, prepareLowRiskTurn, type PreparedLowRiskTurn } from '@murder-loop-ai/game-core';
import { createStoryletResolver } from './storyletResolver';
import type { ToolCompletion } from './types';

function communicationBrief(): TurnBrief {
  return {
    loopId: 'storylet-test-loop',
    turnId: 'storylet-test-turn',
    inputStateVersion: 0,
    deadlineAt: new Date(Date.now() + 60_000).toISOString(),
    compilerVersion: 'storylet-test',
    schemaVersion: 'world-model-v4',
    utteranceMode: 'command',
    resolvedReferences: [],
    orderedActions: [{
      actionId: 'action-question-linyue',
      actorId: 'player',
      operation: 'communicate',
      targetIds: ['lin_yue'],
      dependsOnActionIds: [],
      inputHandleIds: [],
      outputHandleIds: [],
      originalSpan: { start: 0, end: 18, text: '追问林越李汶涛的警告，别上楼并报警' },
      intendedAudience: ['lin_yue'],
    }],
    globalConstraints: [],
    scopedConstraints: [],
    communications: [{
      id: 'communication-question',
      actionId: 'action-question-linyue',
      senderId: 'player',
      recipientIds: ['lin_yue'],
      channel: 'phone_message',
      contentSummary: '追问李汶涛的警告，别上楼并报警',
      attachmentHandleIds: [],
      intendedAudience: ['lin_yue'],
    }],
    candidateHandles: [],
    ambiguities: [],
  };
}

function prepared(): PreparedLowRiskTurn {
  const state = createInitialGameState();
  state.run = 2;
  state.minute = 23 * 60 + 25;
  const brief = communicationBrief();
  const result = prepareLowRiskTurn({
    state,
    brief,
    allowHighRiskContinuation: true,
    deferStorylets: true,
  });
  assert.equal(result.status, 'prepared');
  if (result.status !== 'prepared') throw new Error('expected deferred preparation');
  return result;
}

let step = 0;
const complete: ToolCompletion = async () => {
  step += 1;
  if (step === 1) {
    return {
      role: 'assistant', content: null, refusal: null,
      tool_calls: [{
        id: 'call-list', type: 'function',
        function: { name: 'story_list_eligible', arguments: '{}' },
      }],
    };
  }
  if (step === 2) {
    return {
      role: 'assistant', content: null, refusal: null,
      tool_calls: [{
        id: 'call-validate', type: 'function',
        function: {
          name: 'turn_validate_candidate',
          arguments: '{"storyletIds":["linyue.shared_warning","linyue.brief_safe_assist"]}',
        },
      }],
    };
  }
  return {
    role: 'assistant',
    content: '{"selectedStoryletIds":["linyue.shared_warning","linyue.brief_safe_assist"],"reason":"林越需要回应并安全接应"}',
    refusal: null,
  };
};

const first = prepared();
const summary = await createStoryletResolver({ complete })({
  prepared: first,
  brief: communicationBrief(),
});
assert.equal(summary.directorFallback, false);
assert.deepEqual(summary.directorSelected, ['linyue.shared_warning', 'linyue.brief_safe_assist']);
assert.ok(summary.killerSelected.includes('chen.package_pressure'));
assert.equal(summary.modelCalls, 3);
assert.equal(summary.traces.length, 2);
assert.match(first.ambient?.text ?? '', /他失踪前跟我说过/);
assert.match(first.ambient?.text ?? '', /陈怀民再次敲门/);
assert.equal((first.ambient?.text.match(/他失踪前跟我说过/g) ?? []).length, 1);

const second = prepared();
step = 0;
const invalidComplete: ToolCompletion = async () => ({
  role: 'assistant',
  content: '{"selectedStoryletIds":["chen.final_warning_blocked"]}',
  refusal: null,
});
const fallbackSummary = await createStoryletResolver({ complete: invalidComplete })({
  prepared: second,
  brief: communicationBrief(),
});
assert.equal(fallbackSummary.directorFallback, true);
assert.ok(fallbackSummary.killerSelected.includes('chen.package_pressure'));
assert.ok(!fallbackSummary.directorSelected.includes('chen.final_warning_blocked'));
assert.equal((second.ambient?.text.match(/陈怀民再次敲门/g) ?? []).length, 1);

console.log('storyletResolver: director tool calls, illegal fallback and independent KillerPolicy passed');
