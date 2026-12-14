import assert from 'node:assert/strict';
import type OpenAI from 'openai';
import { createInitialGameState } from '@murder-loop-ai/game-core';
import { createGameToolRuntime } from './gameTools';
import { runToolAgent } from './runToolAgent';
import type { ToolCallContext, ToolCompletion } from './types';

function context(caller: ToolCallContext['caller']): ToolCallContext {
  return {
    caller,
    gameSessionId: 'tool-runtime-test',
    loopId: 'loop-test',
    turnId: 'turn-test',
    stateVersion: 0,
    traceId: 'trace-test',
    deadlineAt: Date.now() + 60_000,
    remainingToolCalls: 4,
    state: createInitialGameState(),
  };
}

const directorContext = context('director');
const runtime = createGameToolRuntime();
assert.ok(!runtime.listForCaller('director').some((tool) => tool.name === 'turn_get_committed_projection'));
assert.ok(!runtime.listForCaller('narrator').some((tool) => tool.name === 'story_list_eligible'));

const visible = await runtime.invoke('player_get_visible_state', {}, directorContext);
assert.equal(visible.result.ok, true);
assert.ok(!JSON.stringify(visible.result.data).includes('killerKnowledge'));

const forbidden = await runtime.invoke('turn_get_committed_projection', {}, directorContext);
assert.equal(forbidden.result.ok, false);
assert.equal(forbidden.result.error?.code, 'TOOL_FORBIDDEN');

const unknown = await runtime.invoke('turn_validate_candidate', {
  storyletIds: ['chen.final_warning_blocked'],
}, directorContext);
assert.equal(unknown.result.ok, true);
const validation = unknown.result.data as { valid: boolean; unknownStoryletIds: string[] };
assert.equal(validation.valid, false);
assert.deepEqual(validation.unknownStoryletIds, ['chen.final_warning_blocked']);

const cacheContext = { ...context('director'), turnId: 'turn-cache' };
const first = await runtime.invoke('player_get_visible_state', {}, cacheContext);
const second = await runtime.invoke('player_get_visible_state', {}, cacheContext);
assert.equal(first.result.meta.cached, false);
assert.equal(second.result.meta.cached, true);
assert.equal(cacheContext.remainingToolCalls, 3);

const narratorContext = context('narrator');
narratorContext.committedProjection = {
  confirmedFacts: [{ id: 'front_door:locked', summary: '门锁已锁好。' }],
};
const committed = await runtime.invoke('narrative_get_event_detail', {
  eventId: 'front_door:locked',
}, narratorContext);
assert.equal(committed.result.ok, true);
assert.equal((committed.result.data as { summary: string }).summary, '门锁已锁好。');

const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [];
const complete: ToolCompletion = async (_role, history, _tools, _options) => {
  messages.push(...history);
  if (history.filter((message) => message.role === 'assistant').length === 0) {
    return {
      role: 'assistant',
      content: null,
      refusal: null,
      tool_calls: [{
        id: 'call-story-list',
        type: 'function',
        function: { name: 'story_list_eligible', arguments: '{}' },
      }],
    };
  }
  return { role: 'assistant', content: '{"selectedStoryletIds":[]}', refusal: null };
};
const result = await runToolAgent({
  role: 'director',
  instructions: 'Select storylets.',
  user: { input: '继续等待' },
  context: context('director'),
  runtime: createGameToolRuntime(),
  complete,
  parseOutput: (text) => JSON.parse(text) as { selectedStoryletIds: string[] },
});
assert.deepEqual(result.data.selectedStoryletIds, []);
assert.equal(result.modelCalls, 2);
assert.equal(result.toolCalls, 1);
assert.ok(messages.some((message) => message.role === 'tool' && message.tool_call_id === 'call-story-list'));
assert.equal(result.traces[0].toolName, 'story_list_eligible');

console.log('toolRuntime: permissions, projections, caching and tool-call loop passed');
