import assert from 'node:assert/strict';
import {
  WORLD_MODEL_SCHEMA_VERSION,
  type SemanticCompilerRequest,
} from '@murder-loop-ai/ai-contracts';
import { createInitialGameState, prepareLowRiskTurn } from '@murder-loop-ai/game-core';
import { createAiShadowAdapters, type ShadowCompletion } from './shadowAiAdapters';

const request: SemanticCompilerRequest = {
  loopId: 'legacy-run-1',
  turnId: 'shadow-turn-1',
  inputStateVersion: 0,
  deadlineAt: '2026-07-20T12:00:01.000Z',
  rawInput: '等待',
  playerContext: {
    facts: [],
    accessibleEntityIds: ['player'],
    capabilities: ['wait'],
    activeCommunicationActorIds: [],
    recentConfirmedEventIds: [],
    entityAliasIndex: {},
    recentReferenceCandidates: [],
    phaseSummary: 'loop started',
  },
};
const brief = {
  ...request,
  rawInput: undefined,
  playerContext: undefined,
  compilerVersion: 'semantic-compiler-v1',
  schemaVersion: WORLD_MODEL_SCHEMA_VERSION,
  utteranceMode: 'command' as const,
  resolvedReferences: [],
  orderedActions: [],
  globalConstraints: [],
  scopedConstraints: [],
  communications: [],
  candidateHandles: [],
  ambiguities: [],
};
delete (brief as Record<string, unknown>).rawInput;
delete (brief as Record<string, unknown>).playerContext;

const calls: Array<{
  role: string;
  system: string;
  user: unknown;
  signal?: AbortSignal;
  maxTokens?: number;
  thinking?: 'enabled' | 'disabled';
}> = [];
const completion: ShadowCompletion = async (role, system, user, options) => {
  calls.push({
    role,
    system,
    user,
    signal: options.signal,
    maxTokens: options.maxTokens,
    thinking: (options as { thinking?: 'enabled' | 'disabled' }).thinking,
  });
  if (role === 'semantic_compiler') return { status: 'compiled', brief };
  if (role === 'world_model') return { proposals: [] };
  return { candidates: [] };
};
const adapters = createAiShadowAdapters(completion);
const controller = new AbortController();
const semantic = await adapters.semanticCompiler.compile(request, { signal: controller.signal });
assert.equal(semantic.status, 'compiled');
assert.equal(calls[0].role, 'semantic_compiler');
assert.equal(calls[0].signal, controller.signal);
assert((calls[0].maxTokens ?? 0) <= 1400);
assert.equal(calls[0].thinking, 'disabled');
for (const requiredField of [
  'resolvedReferences',
  'orderedActions',
  'globalConstraints',
  'scopedConstraints',
  'communications',
  'candidateHandles',
  'ambiguities',
  'originalSpan',
  'dependsOnActionIds',
  'inputHandleIds',
  'outputHandleIds',
  'attachmentHandleIds',
  'producedByActionId',
  'requiresClarification',
]) {
  assert(
    calls[0].system.includes(`"${requiredField}"`),
    `Semantic Compiler prompt must define the "${requiredField}" contract field.`,
  );
}
assert(calls[0].system.includes('Use [] for every array field that has no grounded items.'));
assert(calls[0].system.includes('Do not add keys that are not shown in the contract.'));
assert(
  calls[0].system.includes('Treat meaningful Chinese and English input as equally executable'),
  'Semantic Compiler prompt must send meaningful English actions through the same AI path.',
);
assert(
  calls[0].system.includes('Keep rawInput and every originalSpan.text in the exact source language'),
  'English source spans must remain byte-for-byte aligned with the player input.',
);
assert(
  calls[0].system.includes('utteranceMode="non_action"'),
  'Semantic Compiler prompt must classify meaningless input explicitly.',
);
assert(
  calls[0].system.includes('Never translate meaningless input into wait or act'),
  'Meaningless input must not advance the world through a fabricated action.',
);
assert(
  calls[0].system.includes(
    'Canonical executable operation IDs: inspect, photograph, record, communicate, secure_entry, pick_up, use_item, wait, act.',
  ),
  'Semantic Compiler prompt must align operation IDs with the generic local reducer vocabulary.',
);
assert(
  calls[0].system.includes(
    'A question carried by a message is communication content, not a separate action.',
  ),
  'Semantic Compiler prompt must keep message content inside the communication action.',
);
assert(
  calls[0].system.includes('playerContext.availableAssets')
  && calls[0].system.includes('communication attachmentHandleIds'),
  'Semantic Compiler must resolve existing assets and attach them in the same compilation call.',
);
assert(
  calls[0].system.includes('A photograph produces kind="image"'),
  'Semantic Compiler must expose newly produced assets to later actions in the same turn.',
);
assert(
  calls[0].system.includes(
    'Physical staging around speech remains a separate ordered action.',
  ),
  'Semantic Compiler prompt must not collapse an explicit physical action into spoken content.',
);
assert(
  calls[0].system.includes(
    'A meaningful question with an executable communication action must never use utteranceMode="non_action".',
  ),
  'Semantic Compiler prompt must keep player questions executable.',
);
assert(
  calls[0].system.includes('situatedAudience'),
  'Semantic Compiler prompt must define an audience that does not require inventing an NPC identity.',
);
assert(
  calls[0].system.includes('local_voice'),
  'Semantic Compiler prompt must distinguish situated speech from phone messaging.',
);
assert(
  calls[0].system.includes('门外面有人吗？是谁？'),
  'Semantic Compiler prompt must include a concrete situated-question example.',
);
assert(
  calls[0].system.includes('FULL SITUATED QUESTION OUTPUT EXAMPLE'),
  'Semantic Compiler prompt must include one complete situated-question output object.',
);
assert(
  calls[0].system.indexOf('FULL SITUATED QUESTION OUTPUT EXAMPLE')
    > calls[0].system.indexOf('For utteranceMode="non_action"'),
  'The complete actionable example must appear after the copyable non_action shape.',
);
assert(
  calls[0].system.includes(
    'targetIds must contain every accessible entity whose state or location the action changes.',
  ),
  'Semantic Compiler prompt must require state-changing entities in targetIds.',
);
assert(
  calls[0].system.includes(
    'Barricading with chair must use operation="secure_entry" and targetIds=["front_door","chair"].',
  ),
  'Semantic Compiler prompt must define the canonical chair barricade representation.',
);
assert(
  calls[0].system.includes(
    'method describes technique only and must never be the only place where a state-changing entity appears.',
  ),
  'Semantic Compiler prompt must not let method hide state-changing entities.',
);
assert(
  calls[0].system.includes(
    'scope, method, and desiredOutcome are optional; when absent, omit the key entirely and never output null.',
  ),
  'Semantic Compiler prompt must distinguish omitted optional fields from null values.',
);
assert(
  calls[0].system.includes(
    'For any other ordinary, nonviolent, reversible player behavior, use operation="act"',
  ),
  'Semantic Compiler must route open-ended harmless behavior through one generic operation.',
);
assert(
  calls[0].system.includes(
    'For self-directed high-impact or irreversible behavior, also use operation="act"',
  ),
  'Semantic Compiler must preserve self-directed high-risk intent as a generic adjudicable act.',
);
assert(
  calls[0].system.includes(
    'When a requested behavior requires a physical resource absent from playerContext.accessibleEntityIds',
  ),
  'Semantic Compiler must preserve missing-resource requests as adjudicable open actions.',
);
assert(
  calls[0].system.includes('Use operation="act" with targetIds=["player"]'),
  'Missing-resource requests must not invent inaccessible target IDs.',
);
assert(
  calls[0].system.includes(
    'When the player explicitly asks to inspect, open, or view package contents, set scope="interior.contents".',
  ),
  'Semantic Compiler prompt must preserve an explicit package-interior inspection scope.',
);
assert(
  calls[0].system.includes(
    'Resolve pronouns and deictic references to the nearest compatible explicit entity',
  ),
  'Semantic Compiler prompt must define a generic reference-resolution policy.',
);
assert(
  calls[0].system.includes(
    'An unknown answer or future outcome is not an input ambiguity.',
  ),
  'Semantic Compiler prompt must not request clarification merely because an answer is unknown.',
);
assert(
  calls[0].system.includes(
    'Alternative choices are not sequential actions.',
  ),
  'Semantic Compiler must not execute every branch of an unresolved alternative.',
);
assert(
  calls[0].system.includes(
    'return clarification_required instead of placing every alternative in orderedActions',
  ),
  'State-changing alternatives without a selected branch must require clarification.',
);
assert.match(
  calls[0].system,
  /\bjson\b/,
  'DeepSeek json_object mode requires the lowercase word "json" in the prompt.',
);
assert.equal(
  calls[0].system.includes('{"sourceSpan":'),
  false,
  'Semantic Compiler item examples must not be grouped behind wrapper labels the model can copy.',
);
assert(calls[0].system.includes('resolvedReferences item:'));
assert(calls[0].system.includes('orderedActions item:'));

const repairRequest: SemanticCompilerRequest = {
  ...request,
  rawInput: 'lock the door and barricade it with the chair',
  playerContext: {
    ...request.playerContext,
    accessibleEntityIds: ['player', 'front_door', 'chair'],
    capabilities: ['secure_entry'],
    entityAliasIndex: {
      front_door: ['front_door'],
      chair: ['chair'],
    },
  },
};
const invalidBarrierBrief = {
  ...brief,
  loopId: repairRequest.loopId,
  turnId: repairRequest.turnId,
  inputStateVersion: repairRequest.inputStateVersion,
  deadlineAt: repairRequest.deadlineAt,
  orderedActions: [{
    actionId: 'action-1',
    actorId: 'player',
    operation: 'secure_entry',
    targetIds: ['front_door'],
    method: 'block_with_chair',
    dependsOnActionIds: [],
    inputHandleIds: [],
    outputHandleIds: [],
    originalSpan: {
      start: 0,
      end: repairRequest.rawInput.length,
      text: repairRequest.rawInput,
    },
  }],
};
const repairedBarrierBrief = structuredClone(invalidBarrierBrief);
repairedBarrierBrief.orderedActions[0].targetIds.push('chair');
const targetRepairCalls: Array<{ system: string; user: unknown }> = [];
const targetRepairCompletion: ShadowCompletion = async (_role, system, user) => {
  targetRepairCalls.push({ system, user });
  return targetRepairCalls.length === 1
    ? { status: 'compiled', brief: invalidBarrierBrief }
    : { status: 'compiled', brief: repairedBarrierBrief };
};
const targetRepairedSemantic = await createAiShadowAdapters(targetRepairCompletion)
  .semanticCompiler.compile(repairRequest, { signal: controller.signal });
assert.equal(targetRepairedSemantic.status, 'compiled');
assert.equal(targetRepairCalls.length, 2);
assert.deepEqual(
  targetRepairedSemantic.status === 'compiled'
    ? targetRepairedSemantic.brief.orderedActions[0].targetIds
    : [],
  ['front_door', 'chair'],
);
if (targetRepairedSemantic.status === 'compiled') {
  const preparation = prepareLowRiskTurn({
    state: createInitialGameState(),
    brief: targetRepairedSemantic.brief,
  });
  assert.equal(preparation.status, 'prepared');
  if (preparation.status === 'prepared') {
    assert.equal(preparation.playerResult.state.room.front_door.state.barricaded, true);
    assert.equal(preparation.playerResult.state.room.chair.state.movedToDoor, true);
  }
}
assert(targetRepairCalls[1].system.includes('REPAIR MODE'));
const targetRepairPayload = targetRepairCalls[1].user as {
  repair?: { validationIssues?: Array<{ path: string; message: string }> };
};
assert(
  targetRepairPayload.repair?.validationIssues?.some((issue) => (
    issue.path === 'brief.orderedActions.0.targetIds'
    && issue.message.includes('chair')
  )),
  'Repair request must explain the missing chair target.',
);

let repeatedInvalidCalls = 0;
const repeatedInvalidCompletion: ShadowCompletion = async () => {
  repeatedInvalidCalls += 1;
  return { status: 'compiled', brief: invalidBarrierBrief };
};
await assert.rejects(
  createAiShadowAdapters(repeatedInvalidCompletion)
    .semanticCompiler.compile(repairRequest, { signal: controller.signal }),
  /target contract/i,
);
assert.equal(repeatedInvalidCalls, 2, 'Semantic Compiler target repair must run at most once.');

await adapters.mainWorldModel({
  turnBrief: brief,
  facts: [],
  proposalAuthority: {
    domain: 'player',
    actorId: 'player',
    authorizedFactIds: ['fact.player.has_phone'],
    authorizedOperations: ['wait'],
  },
}, {
  envelope: request,
  signal: controller.signal,
});
assert.equal(calls.at(-1)?.role, 'world_model');
assert(calls.at(-1)?.system.includes('"proposals"'));
assert(
  calls.at(-1)?.system.includes(
    'projection.proposalAuthority is the deterministic authority manifest derived from the proposal domain without story-specific names',
  ),
  'Main World Model prompt must consume the deterministic generic authority manifest.',
);
assert(
  calls.at(-1)?.system.includes(
    'You are the Main World Model. Convert every compiled player action into a complete candidate event graph',
  ),
  'Main World Model prompt must state its concrete role and output responsibility.',
);
assert(
  calls.at(-1)?.system.includes(
    'projection.proposalAuthority.authorizedFactIds is the exact fact allowlist',
  ),
  'Main World Model prompt must point at an explicit local authority manifest.',
);
assert(
  calls.at(-1)?.system.includes(
    'Facts outside that allowlist must not be exposed through assertions, observations, summaries, recommendations, or display text.',
  ),
  'Main World Model prompt must forbid leaking non-authorized facts through output fields.',
);
assert(
  calls.at(-1)?.system.includes(
    'Classify riskClass from the direct proposed effect, not from possible downstream consequences or the surrounding threat.',
  ),
  'Proposal prompt must classify risk from the direct effect.',
);
assert(
  calls.at(-1)?.system.includes(
    'Locking or barricading an entry with an accessible ordinary object is reversible',
  ),
  'Proposal prompt must keep ordinary entry security in the reversible lane.',
);

assert.deepEqual(
  adapters.specialists.map((registration) => registration.id),
  [
    'player-specialist',
    'killer-specialist',
    'npc-specialist:lin_yue',
    'npc-specialist:police_dispatch',
    'environment-specialist',
    'clue-specialist',
    'recommendation-specialist',
  ],
);

const player = adapters.specialists.find((registration) => registration.id === 'player-specialist');
await player?.generate({ facts: [], conditionalSignals: [], turnBrief: brief }, {
  envelope: request,
  signal: controller.signal,
});
assert.equal(calls.at(-1)?.role, 'player_specialist');
assert(calls.at(-1)?.system.includes('For operation="act", first judge feasibility'));
assert(calls.at(-1)?.system.includes('status="completed"'));
assert(calls.at(-1)?.system.includes('status="blocked"/"failed"'));
assert(calls.at(-1)?.system.includes('Simplified Chinese'));
assert(calls.at(-1)?.system.includes('what cannot be done and why'));
assert(calls.at(-1)?.system.includes('required physical resource is absent from the accessible entity IDs'));
assert(calls.at(-1)?.system.includes('must not create or materialize the missing resource'));
assert(calls.at(-1)?.system.includes('communicate the result only through the proposedEvents summary'));
assert(calls.at(-1)?.system.includes('displayFragments must all be empty'));
assert(calls.at(-1)?.system.includes('invariant.death.requires_feasible_lethal_action'));
assert(calls.at(-1)?.system.includes('lethality="lethal"'));
assert(calls.at(-1)?.system.includes('reason="self_inflicted"'));
assert(calls.at(-1)?.system.includes('must not propose death or an ending'));
assert(calls.at(-1)?.system.includes(
  'basedOnFactIds must contain only IDs from projection.factIds and must never contain canonical constraint IDs',
));
assert(calls.at(-1)?.system.includes('predicate="reason"'));
assert(calls.at(-1)?.system.includes('exactly one resolved act:completed event'));
assert(calls.at(-1)?.system.includes('kind="state_transition", operation="change_status"'));
assert(calls.at(-1)?.system.includes('kind="ending", operation="resolve_ending"'));

const killer = adapters.specialists.find((registration) => registration.id === 'killer-specialist');
await killer?.generate({ facts: [], conditionalSignals: [] }, {
  envelope: request,
  signal: controller.signal,
});
assert.equal(calls.at(-1)?.role, 'killer_specialist');
assert.equal(calls.at(-1)?.thinking, 'disabled');
assert.equal(JSON.stringify(calls.at(-1)?.user).includes(request.rawInput), false);
assert(calls.at(-1)?.system.includes('action, state_transition, information_transfer'));
assert(calls.at(-1)?.system.includes('actorId, targetIds, operation, and structured assertions'));
for (const storySpecificToken of [
  'actor_entered',
  'attack_landed',
  'character_killed',
  'package_photographed',
  'room_503',
  'chen_huaimin',
  'lin_yue',
  'real_police',
]) {
  assert.equal(
    calls.at(-1)?.system.includes(storySpecificToken),
    false,
    `Proposal prompt must not hard-code story token "${storySpecificToken}".`,
  );
}
assert(calls.at(-1)?.system.includes('"basedOnEventIds"'));
assert(calls.at(-1)?.system.includes('"visibleAssertionIds"'));
assert(
  calls.at(-1)?.system.includes(
    'Observations, clues, and display fragments cite proposal-local assertion IDs',
  ),
  'Proposal prompt must use structured assertion provenance instead of matching free-form text.',
);
assert(
  calls.at(-1)?.system.includes(
    'Every non-empty display fragment must cite at least one eventRefs item and at least one claimRefs item',
  ),
  'Proposal prompt must explicitly require complete display provenance.',
);
assert(
  calls.at(-1)?.system.includes('"claimAssertionIds":["assertion-1"]'),
  'Clue contract example must cite the assertion exposed by its observation.',
);
for (const requiredField of [
  'candidateRank',
  'turnBriefActionIds',
  'replacementFor',
  'actorId',
  'operation',
  'targetIds',
  'basedOnFactIds',
  'preconditions',
  'forbiddenScopes',
  'proposedEffects',
  'observations',
  'visibility',
  'confidence',
  'riskClass',
  'evidenceRefs',
  'causalParentIds',
  'proposedEvents',
  'clueCandidates',
  'recommendations',
  'displayFragments',
  'candidateType',
  'specialistId',
]) {
  assert(
    calls.at(-1)?.system.includes(`"${requiredField}"`),
    `Specialist prompt must define the "${requiredField}" contract field.`,
  );
}
assert(calls.at(-1)?.system.includes('"candidates"'));
assert(calls.at(-1)?.system.includes('Return one schema-valid no_op candidate'));
assert(calls.at(-1)?.system.includes('Do not add keys that are not shown in the contract.'));
assert(
  calls.at(-1)?.system.includes(
    'A fact merely being present in projection.facts does not authorize the candidate to cite it.',
  ),
  'Proposal prompt must define fact authorization independently of scenario content.',
);
assert(
  calls.at(-1)?.system.includes(
    'projection.factIds is the complete authorized fact set for this specialist',
  ),
  'Specialists must use the local projector authorization set directly.',
);
assert(
  calls.at(-1)?.system.includes(
    'visibility must be an array of string IDs only, never an array of objects.',
  ),
  'Proposal prompt must disambiguate string-ID arrays from structured item arrays.',
);
assert.equal(
  calls.at(-1)?.system.includes('{"precondition":'),
  false,
  'Proposal nested item examples must not be grouped behind wrapper labels the model can copy.',
);
assert(calls.at(-1)?.system.includes('preconditions item:'));
assert(calls.at(-1)?.system.includes('proposedEvents item:'));

const clue = adapters.specialists.find(
  (registration) => registration.id === 'clue-specialist',
);
await clue?.generate({
  facts: [],
  factIds: [],
  conditionalSignals: [],
  clueDefinitions: [{
    id: 'package_photo',
    allowedAssertions: [{ subject: 'package', predicate: 'exterior.photo_captured', value: true }],
  }],
}, {
  envelope: request,
  signal: controller.signal,
});
assert.equal(calls.at(-1)?.role, 'clue_specialist');
assert(
  calls.at(-1)?.system.includes('Use only a canonical clue id from projection.clueDefinitions'),
  'Clue Specialist must be constrained to the deterministic clue registry.',
);
assert(
  calls.at(-1)?.system.includes('The proposal must be observation-only'),
  'Clue Specialist must not receive state-mutation authority.',
);

const recommendation = adapters.specialists.find(
  (registration) => registration.id === 'recommendation-specialist',
);
await recommendation?.generate({ facts: [], factIds: [], conditionalSignals: [] }, {
  envelope: request,
  signal: controller.signal,
});
assert.equal(calls.at(-1)?.role, 'recommendation_specialist');
assert(
  calls.at(-1)?.system.includes(
    'You are the Recommendation Specialist. Use only player-visible facts and confirmed visible event anchors',
  ),
  'Recommendation prompt must state what it knows and how it may recommend actions.',
);
assert(
  calls.at(-1)?.system.includes(
    'A recommendation must cite at least one authorized basedOnFactIds item or one confirmed visible basedOnEventIds item.',
  ),
  'Recommendation prompt must explain its generic fact/event provenance rule.',
);
assert(
  calls.at(-1)?.system.includes(
    '"basedOnFactIds":["authorized-fact-id"],"basedOnEventIds":[]',
  ),
  'Recommendation contract example must demonstrate fact-grounded recommendations.',
);
assert(
  calls.at(-1)?.system.includes(
    'For this role, recommendations is the only non-empty payload array.',
  ),
  'Recommendation Specialist must be told to emit recommendations only.',
);
assert(
  calls.at(-1)?.system.includes(
    'Keep proposedEffects, observations, proposedEvents, clueCandidates, and displayFragments empty.',
  ),
  'Recommendation Specialist must not borrow event narration fields.',
);
assert(
  calls.at(-1)?.system.includes(
    'Recommendations are displayed after projection.turnBrief completes.',
  ),
  'Recommendation Specialist must reason about recommendations as post-turn actions.',
);
assert(
  calls.at(-1)?.system.includes(
    'Do not recommend the same operation and targetIds already present in projection.turnBrief.orderedActions.',
  ),
  'Recommendation Specialist must not repeat a current structured action.',
);
assert(
  calls.at(-1)?.system.includes('label 和 rationale 必须使用简体中文'),
  'Recommendation Specialist must produce Simplified Chinese user-facing copy.',
);

const repairCalls: Array<{ system: string; user: unknown }> = [];
const repairAdapters = createAiShadowAdapters(async (role, system, user) => {
  assert.equal(role, 'semantic_compiler');
  repairCalls.push({ system, user });
  if (repairCalls.length === 1) {
    return {
      status: 'compiled',
      brief: {
        ...brief,
        orderedActions: [{
          actionId: 'action-wait',
          actorId: 'player',
          operation: 'wait',
          targetIds: [],
          originalSpan: { start: 0, end: 2, text: request.rawInput },
        }],
      },
    };
  }
  return {
    status: 'compiled',
    brief: {
      ...brief,
      orderedActions: [{
        actionId: 'action-wait',
        actorId: 'player',
        operation: 'wait',
        targetIds: [],
        dependsOnActionIds: [],
        inputHandleIds: [],
        outputHandleIds: [],
        originalSpan: { start: 0, end: 2, text: request.rawInput },
      }],
    },
  };
});
const repairedSemantic = await repairAdapters.semanticCompiler.compile(request, {
  signal: controller.signal,
});
assert.equal(repairedSemantic.status, 'compiled');
assert.equal(repairCalls.length, 2, 'Semantic Compiler must make at most one structural repair call.');
assert(repairCalls[1].system.includes('REPAIR MODE'));
assert(
  JSON.stringify(repairCalls[1].user).includes('dependsOnActionIds'),
  'Structural repair request must identify the exact invalid field path.',
);

const situatedQuestionRequest: SemanticCompilerRequest = {
  ...request,
  rawInput: '门外面有人吗？是谁？',
  playerContext: {
    ...request.playerContext,
    accessibleEntityIds: ['player', 'front_door'],
    capabilities: ['communicate'],
    entityAliasIndex: {
      入户门: ['front_door'],
      门外: ['front_door'],
    },
  },
};
const nonActionQuestionBrief = {
  ...brief,
  utteranceMode: 'non_action' as const,
};
const compiledSituatedQuestionBrief = {
  ...brief,
  utteranceMode: 'question' as const,
  orderedActions: [{
    actionId: 'action-ask-outside',
    actorId: 'player',
    operation: 'communicate',
    targetIds: ['front_door'],
    method: '隔着门说话',
    dependsOnActionIds: [],
    inputHandleIds: [],
    outputHandleIds: [],
    originalSpan: {
      start: 0,
      end: situatedQuestionRequest.rawInput.length,
      text: '?'.repeat(situatedQuestionRequest.rawInput.length),
    },
    intendedAudience: [],
    desiredOutcome: '确认门外是否有人以及对方身份',
  }],
  communications: [{
    id: 'communication-ask-outside',
    actionId: 'action-ask-outside',
    senderId: 'player',
    recipientIds: [],
    channel: 'local_voice',
    contentSummary: '询问门外是否有人以及对方身份',
    attachmentHandleIds: [],
    intendedAudience: [],
    situatedAudience: {
      anchorEntityIds: ['front_door'],
      description: '门外能够听见玩家声音的任何人',
    },
  }],
};
const nonActionReviewCalls: Array<{ system: string; user: unknown }> = [];
const nonActionReviewAdapters = createAiShadowAdapters(async (_role, system, user) => {
  nonActionReviewCalls.push({ system, user });
  if (nonActionReviewCalls.length === 1) {
    return { status: 'compiled', brief: nonActionQuestionBrief };
  }
  if (nonActionReviewCalls.length === 2) {
    return { actionable: true, intentKind: 'question' };
  }
  return { status: 'compiled', brief: compiledSituatedQuestionBrief };
});
const reviewedQuestion = await nonActionReviewAdapters.semanticCompiler.compile(
  situatedQuestionRequest,
  { signal: controller.signal },
);
assert.equal(nonActionReviewCalls.length, 3, 'an actionable non_action candidate must be classified and recompiled');
assert(nonActionReviewCalls[1].system.includes('ACTIONABILITY CHECK'));
assert(
  !nonActionReviewCalls[1].system.includes('COMPILED OUTPUT CONTRACT'),
  'Actionability check must stay focused instead of repeating the long first-pass prompt.',
);
assert.deepEqual(nonActionReviewCalls[1].user, situatedQuestionRequest);
assert(nonActionReviewCalls[2].system.includes('ACTIONABLE RECOVERY'));
assert(nonActionReviewCalls[2].system.includes('FULL SITUATED QUESTION OUTPUT EXAMPLE'));
assert(
  nonActionReviewCalls[2].system.includes(
    'Physical staging around speech remains a separate ordered action.',
  ),
);
assert(
  !nonActionReviewCalls[2].system.includes('For truly meaningless input only'),
  'Actionable recovery must not offer non_action as a copyable output.',
);
assert.deepEqual(nonActionReviewCalls[2].user, {
  ...situatedQuestionRequest,
  actionabilityReview: { actionable: true, intentKind: 'question' },
});
assert.equal(reviewedQuestion.status, 'compiled');
if (reviewedQuestion.status === 'compiled') {
  assert.equal(reviewedQuestion.brief.utteranceMode, 'question');
  assert.equal(reviewedQuestion.brief.orderedActions[0]?.operation, 'communicate');
  assert.equal(
    reviewedQuestion.brief.orderedActions[0]?.originalSpan.text,
    situatedQuestionRequest.rawInput,
    'Source spans must be reconstructed from rawInput rather than trusting model-transcribed text.',
  );
}

const confirmedNonActionCalls: string[] = [];
const confirmedNonActionAdapters = createAiShadowAdapters(async (_role, system) => {
  confirmedNonActionCalls.push(system);
  return confirmedNonActionCalls.length === 1
    ? { status: 'compiled', brief: nonActionQuestionBrief }
    : { actionable: false, intentKind: 'non_action' };
});
const confirmedNonAction = await confirmedNonActionAdapters.semanticCompiler.compile(
  { ...situatedQuestionRequest, rawInput: '???' },
  { signal: controller.signal },
);
assert.equal(confirmedNonActionCalls.length, 2, 'confirmed meaningless input must not be recompiled');
assert.equal(confirmedNonAction.status, 'compiled');
if (confirmedNonAction.status === 'compiled') {
  assert.equal(confirmedNonAction.brief.utteranceMode, 'non_action');
}
