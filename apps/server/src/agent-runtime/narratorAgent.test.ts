import assert from 'node:assert/strict';
import type OpenAI from 'openai';
import { buildNarratorContext, createInitialGameState } from '@murder-loop-ai/game-core';
import type { RuleResult } from '@murder-loop-ai/shared';
import { narrateWithTools } from './narratorAgent';
import type { ToolCompletion } from './types';

const state = createInitialGameState();
const playerResult: RuleResult = {
  title: '门已加固',
  text: '你锁好门锁并扣上了门链。',
  tone: 'neutral',
  addedClues: [],
  timePassed: 5,
  threatDelta: 0,
  events: [{
    kind: 'action', subject: 'front_door', summary: '你锁好门锁并扣上了门链。',
    sensoryHints: [], visibility: 'player',
  }],
  state,
};
const killerResult: RuleResult = {
  ...playerResult,
  title: '门外动静',
  text: '陈怀民在门外质问。',
  events: [{
    kind: 'message', subject: 'chen_huaimin', summary: '陈怀民在门外质问。',
    sensoryHints: [], visibility: 'player',
  }],
};
const context = buildNarratorContext({ state, playerResult, killerResult });
const histories: OpenAI.Chat.Completions.ChatCompletionMessageParam[][] = [];
const complete: ToolCompletion = async (_role, history, tools) => {
  histories.push(history);
  assert.ok(tools.every((tool) => (
    ['turn_get_committed_projection', 'narrative_get_event_detail'].includes(tool.function.name)
  )));
  if (history.filter((message) => message.role === 'assistant').length === 0) {
    return {
      role: 'assistant', content: null, refusal: null,
      tool_calls: [{
        id: 'call-projection', type: 'function',
        function: { name: 'turn_get_committed_projection', arguments: '{}' },
      }],
    };
  }
  return {
    role: 'assistant',
    content: '{"title":"门已加固","text":"你锁好门锁，扣上了门链。","clue":"不应作为字符串字段"}',
    refusal: null,
  };
};

const result = await narrateWithTools(context, 'action', complete);
assert.equal(result.modelCalls, 2);
assert.equal(result.traces.length, 1);
assert.equal(result.traces[0].toolName, 'turn_get_committed_projection');
assert.equal(result.narration.text, '你锁好门锁，扣上了门链。');
assert.equal(result.narration.clue, undefined);
assert.ok(histories.at(-1)?.some((message) => message.role === 'tool' && message.tool_call_id === 'call-projection'));
assert.match(String(histories[0]?.[0]?.content ?? ''), /默认不要写具体钟点/);

const routineTimeComplete: ToolCompletion = async () => ({
  role: 'assistant', content: '{"title":"等待","text":"你停下脚步，时间来到23:01。"}', refusal: null,
});
await assert.rejects(
  narrateWithTools(context, 'action', routineTimeComplete),
  /routine clock time/,
  'ordinary turns must not emphasize the clock',
);

const invalidTimeComplete: ToolCompletion = async () => ({
  role: 'assistant', content: '{"title":"等待","text":"时间来到第1431分钟。"}', refusal: null,
});
await assert.rejects(
  narrateWithTools(context, 'action', invalidTimeComplete),
  /internal minute counter/,
  'internal counters must never leak into player-facing narration',
);
console.log('narratorAgent: committed-projection tool call, schema normalization and time validation passed');
