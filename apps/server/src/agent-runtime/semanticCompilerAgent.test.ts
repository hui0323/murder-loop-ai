import assert from 'node:assert/strict';
import type { SemanticCompilerRequest, SemanticCompilerResult } from '@murder-loop-ai/ai-contracts';
import { createInitialGameState, ensureWorldState, type ShadowSemanticRecord } from '@murder-loop-ai/game-core';
import { compileSemanticCompilerWithTools } from './semanticCompilerAgent';
import { createGameToolRuntime } from './gameTools';
import { createAiShadowAdapters } from '../ai/shadowAiAdapters';
import type { ToolCallContext, ToolCompletion } from './types';

const turnId = 'semantic-tool-test';
const request: SemanticCompilerRequest = {
  loopId: 'loop-test',
  turnId,
  inputStateVersion: 0,
  deadlineAt: new Date(Date.now() + 60_000).toISOString(),
  rawInput: '我打开门，把那个箱子交给他',
  playerContext: {
    facts: [],
    availableAssets: [],
    accessibleEntityIds: ['player', 'package', 'front_door', 'chen_huaimin'],
    capabilities: ['act'],
    activeCommunicationActorIds: ['chen_huaimin'],
    recentConfirmedEventIds: [],
    entityAliasIndex: { 箱子: ['package'], 他: ['chen_huaimin'] },
    recentReferenceCandidates: [],
    phaseSummary: 'investigating',
  },
};

function stateWithDoorstepEvidence() {
  const state = createInitialGameState();
  state.minute = 23 * 60 + 12;
  state.world = ensureWorldState(state);
  state.dialogue = [{
    id: 'dialogue-chen-doorstep',
    turnId: 'previous-turn',
    run: state.run,
    minute: state.minute,
    speakerId: 'chen_huaimin',
    speakerLabel: '陈怀民',
    recipientIds: ['player'],
    channel: 'doorstep',
    text: '陈怀民在门外要求玩家交出包裹。',
  }];
  state.world.events.push({
    id: 'event-chen-doorstep',
    minute: state.minute,
    type: 'message',
    actors: ['chen_huaimin'],
    location: 'corridor_5f',
    facts: ['chen_at_door'],
    visibility: 'player',
    effects: [],
  });
  return state;
}

function toolContext(state: ReturnType<typeof stateWithDoorstepEvidence>): ToolCallContext {
  return {
    caller: 'semantic_compiler',
    gameSessionId: 'loop-test',
    loopId: 'loop-test',
    turnId,
    stateVersion: 0,
    traceId: turnId,
    deadlineAt: Date.now() + 60_000,
    remainingToolCalls: 4,
    state,
  };
}

const compiled: SemanticCompilerResult = {
  status: 'compiled',
  brief: {
    loopId: 'loop-test',
    turnId,
    inputStateVersion: 0,
    deadlineAt: request.deadlineAt,
    compilerVersion: 'semantic-compiler-v1',
    schemaVersion: 'world-model-v4',
    utteranceMode: 'command',
    resolvedReferences: [{
      referenceId: 'reference-1',
      originalSpan: { start: 11, end: 12, text: '他' },
      entityIds: ['chen_huaimin'],
      confidence: 0.99,
    }],
    orderedActions: [{
      actionId: 'action-handoff',
      actorId: 'player',
      operation: 'act',
      targetIds: ['package', 'chen_huaimin'],
      dependsOnActionIds: [],
      inputHandleIds: [],
      outputHandleIds: [],
      originalSpan: { start: 0, end: 1, text: '给' },
      intendedAudience: [],
    }],
    globalConstraints: [],
    scopedConstraints: [],
    communications: [],
    candidateHandles: [],
    ambiguities: [],
  },
};

const state = stateWithDoorstepEvidence();
const runtime = createGameToolRuntime();
const unique = await runtime.invoke('reference_list_candidates', { mention: '他' }, toolContext(state));
assert.equal(unique.result.ok, true);
assert.equal((unique.result.data as { resolution: string }).resolution, 'needs_dialogue_context');
const dialogue = await runtime.invoke('dialogue_get_recent_context', {}, toolContext(state));
assert.equal((dialogue.result.data as { resolution: string }).resolution, 'unique');
assert.equal(
  (dialogue.result.data as { recentSpeakerCandidates: Array<{ entityId: string }> })
    .recentSpeakerCandidates[0].entityId,
  'chen_huaimin',
);
const recent = await runtime.invoke('event_get_recent', { actorId: 'chen_huaimin' }, toolContext(state));
assert.equal((recent.result.data as { events: Array<{ eventId: string }> }).events[0].eventId, 'event-chen-doorstep');
const entity = await runtime.invoke('world_get_entity', { entityId: 'chen_huaimin' }, toolContext(state));
assert.equal((entity.result.data as { location: string }).location, 'corridor_5f');

state.world!.events.push({
  id: 'event-linyue-doorstep',
  minute: state.minute,
  type: 'message',
  actors: ['lin_yue'],
  location: 'corridor_5f',
  facts: ['linyue_at_door'],
  visibility: 'public',
  effects: [],
});
const ambiguous = await runtime.invoke('reference_list_candidates', { mention: '他' }, {
  ...toolContext(state),
  stateVersion: 1,
});
assert.equal((ambiguous.result.data as { resolution: string }).resolution, 'needs_dialogue_context');
state.world!.characters.fake_police.visibility = 'hidden';
state.world!.events = state.world!.events.filter((event) => !event.actors.includes('fake_police'));
const hidden = await runtime.invoke('world_get_entity', { entityId: 'fake_police' }, toolContext(state));
assert.equal((hidden.result.data as { found: boolean }).found, false);

const policeState = stateWithDoorstepEvidence();
policeState.dialogue = [];
policeState.log.push({
  id: 'legacy-police-message',
  run: policeState.run,
  minute: policeState.minute,
  title: '剧情变化',
  text: '接线员确认了青荷公寓503室和门外的威胁，告诉你先保持通话，巡逻车正在赶来。',
  tone: 'neutral',
  channel: 'ambient',
});
const policeDialogue = await runtime.invoke('dialogue_get_recent_context', {}, {
  ...toolContext(policeState),
  stateVersion: 2,
});
assert.equal((policeDialogue.result.data as { resolution: string }).resolution, 'unique');
assert.equal(
  (policeDialogue.result.data as { recentSpeakerCandidates: Array<{ entityId: string }> })
    .recentSpeakerCandidates[0].entityId,
  'police_dispatch',
);

let modelCall = 0;
let compilerInstructions = '';
const complete: ToolCompletion = async (_role, history) => {
  if (modelCall === 0) compilerInstructions = String(history[0]?.content ?? '');
  modelCall += 1;
  if (modelCall === 1) {
    return {
      role: 'assistant', content: null, refusal: null,
      tool_calls: [{
        id: 'call-reference', type: 'function',
        function: { name: 'reference_list_candidates', arguments: '{"mention":"他"}' },
      }],
    };
  }
  if (modelCall === 2) {
    return {
      role: 'assistant', content: null, refusal: null,
      tool_calls: [{
        id: 'call-events', type: 'function',
        function: { name: 'dialogue_get_recent_context', arguments: '{}' },
      }],
    };
  }
  return { role: 'assistant', content: JSON.stringify(compiled), refusal: null };
};

const result = await compileSemanticCompilerWithTools({
  request,
  state: stateWithDoorstepEvidence(),
  instructions: 'Compile with evidence.',
  complete,
});
assert.equal(result.modelCalls, 3);
assert.equal(result.toolCalls, 2);
assert.match(compilerInstructions, /earlier advice|commitments|continuation of a previous topic/);
assert.match(compilerInstructions, /Do not use this dialogue tool for object state/);
assert.deepEqual(result.traces.map((trace) => trace.toolName), [
  'reference_list_candidates',
  'dialogue_get_recent_context',
]);
assert.equal(result.data.status, 'compiled');
if (result.data.status === 'compiled') {
  assert.equal(result.data.brief.resolvedReferences[0].entityIds[0], 'chen_huaimin');
  assert.equal(result.data.brief.orderedActions[0].targetIds.includes('chen_huaimin'), true);
}

modelCall = 0;
const adapters = createAiShadowAdapters(undefined, complete);
let capturedTraces: ShadowSemanticRecord['toolTraces'];
const traced = await adapters.semanticCompiler.compile(request, {
  signal: new AbortController().signal,
  state: stateWithDoorstepEvidence(),
  onToolTraces: (traces) => { capturedTraces = traces; },
});
assert.equal(capturedTraces?.length, 2);
assert.equal('toolTraces' in traced, false, 'tool traces must stay outside the model result schema');

await assert.rejects(
  compileSemanticCompilerWithTools({
    request,
    state: stateWithDoorstepEvidence(),
    instructions: 'Fail safely.',
    complete: async () => { throw new Error('injected provider failure'); },
  }),
  /injected provider failure/,
);

console.log('semanticCompilerAgent: reference tools, multi-turn ReAct, ambiguity and failure passed');
