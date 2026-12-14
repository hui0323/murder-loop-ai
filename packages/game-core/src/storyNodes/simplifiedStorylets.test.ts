import assert from 'node:assert/strict';
import type { TurnBrief } from '@murder-loop-ai/ai-contracts';
import { DEADLINE_MINUTE, type ActionPlan, type GameState } from '@murder-loop-ai/shared';
import { createInitialGameState } from '../state/createInitialState';
import { applySimplifiedStorylets } from './simplifiedStorylets';
import { isSimplifiedGuidanceRequest, isSimplifiedInformationRequest, recommendSimplifiedActions, resolveSimplifiedGuidanceTurn } from './simplifiedGuidance';
import { commitPreparedLowRiskTurn, prepareLowRiskTurn } from '../takeover/lowRiskTakeover';
import { projectConfirmedKnowledgeAndClues } from '../takeover/knowledgeClueTakeover';
import { InMemoryAtomicTurnStore } from '../commit/atomicTurnCommit';
import { applyPlayerActions } from '../rules/applyPlayerActions';

function brief(
  operation: string,
  targetIds: string[],
  options: { communication?: string; run?: number } = {},
): TurnBrief {
  const actionId = `action-${operation}`;
  return {
    loopId: 'simplified-loop',
    turnId: `turn-${operation}-${Math.random().toString(36).slice(2, 7)}`,
    inputStateVersion: 1,
    deadlineAt: new Date(Date.now() + 60_000).toISOString(),
    compilerVersion: 'semantic-compiler-v1',
    schemaVersion: 'world-model-v1',
    utteranceMode: 'command',
    resolvedReferences: [],
    orderedActions: [{
      actionId,
      actorId: 'player',
      operation,
      targetIds,
      dependsOnActionIds: [],
      inputHandleIds: [],
      outputHandleIds: [],
      originalSpan: { start: 0, end: operation.length, text: operation },
      intendedAudience: [],
    }],
    globalConstraints: [],
    scopedConstraints: [],
    communications: options.communication
      ? [{
          id: 'communication-1',
          actionId,
          senderId: 'player',
          recipientIds: targetIds,
          channel: 'phone_message',
          contentSummary: options.communication,
          attachmentHandleIds: [],
          intendedAudience: targetIds,
        }]
      : [],
    candidateHandles: [],
    ambiguities: [],
  };
}

function prepared(state: GameState, turnBrief: TurnBrief) {
  const result = prepareLowRiskTurn({
    state,
    brief: turnBrief,
    allowHighRiskContinuation: true,
  });
  assert.equal(result.status, 'prepared');
  if (result.status !== 'prepared') throw new Error('expected prepared turn');
  return result;
}

function testNoInventedAmbientEvent() {
  const state = createInitialGameState();
  state.run = 2;
  const events = applySimplifiedStorylets({ state, brief: brief('wait', ['player']) });
  assert.ok(events.every((event) => event.actorId === 'system'));
  assert.ok(!events.some((event) => event.actorId === 'chen_huaimin'));
  console.log('simplifiedStorylets: no invented ambient event passed');
}

function testFirstLoopDeath() {
  const state = createInitialGameState();
  state.minute = DEADLINE_MINUTE - 1;
  const result = prepared(state, brief('wait', ['player']));
  assert.equal(result.playerResult.state.ending, 'death');
  assert.equal(result.playerResult.state.endingReason, 'deadline_murder');
  assert.ok(result.ambient?.text.includes('23:00'));
  assert.equal(result.highRiskDecisions?.[0]?.decision, 'pass');
  console.log('simplifiedStorylets: first loop death passed');
}

function testDeathRequiresTelegraphedEntryPath() {
  const state = createInitialGameState();
  state.minute = DEADLINE_MINUTE - 7;
  const warning = prepared(state, brief('wait', ['player']));
  assert.equal(warning.playerResult.state.ending, null);
  assert.ok(warning.ambient?.text.includes('最后问一次'));
  assert.ok(warning.eventCandidates.some(({ event }) => event.summary.includes('最后问一次')));

  warning.playerResult.state.minute = DEADLINE_MINUTE - 1;
  const death = prepared(warning.playerResult.state, brief('wait', ['player']));
  assert.equal(death.playerResult.state.ending, 'death');
  assert.ok(death.playerResult.state.storyFlags?.['storylet.chen.final_warning_open_path']);
  assert.match(death.ambient?.text ?? '', /一直没有反锁|没有同时完成门锁和门链/);
  console.log('simplifiedStorylets: telegraphed death path passed');
}

function testCrossedPressureThresholdsEmitOnlyOneBeat() {
  const state = createInitialGameState();
  state.minute = 23 * 60 + 35;
  const result = prepared(state, brief('secure_entry', ['front_door', 'chair']));
  const pressureEvents = result.eventCandidates.filter(({ event }) => (
    event.id.includes('event.storylet')
    && /钥匙|门把手|最后问一次/.test(event.summary)
  ));

  assert.equal(pressureEvents.length, 1, 'crossing 23:35 and 23:40 must consume only one doorstep beat');
  assert.ok(pressureEvents[0].event.id.includes('chen.final_warning_blocked'));
  assert.ok(!result.playerResult.state.storyFlags?.['storylet.chen.test_locked_door']);
  assert.equal((result.ambient?.text.match(/最后问一次/g) ?? []).length, 1);
  assert.equal((result.ambient?.text.match(/门链/g) ?? []).length, 1);
  console.log('simplifiedStorylets: crossed pressure thresholds emit one beat passed');
}

function testFirstLoopCanAvoidDeath() {
  const state = createInitialGameState();
  state.minute = DEADLINE_MINUTE - 1;
  state.room.front_door.state.locked = true;
  state.room.front_door.state.chainLocked = true;
  const result = prepared(state, brief('wait', ['player']));
  assert.equal(result.playerResult.state.ending, 'escaped_no_evidence');
  assert.notEqual(result.playerResult.state.ending, 'death');
  console.log('simplifiedStorylets: first loop is not forced death passed');
}

function testLinYueWarningAndSafeAssist() {
  const state = createInitialGameState();
  state.run = 2;
  const result = prepared(state, brief('communicate', ['lin_yue'], {
    communication: '请告诉我李汶涛失踪前的警告，不要上楼，留在楼下报警',
  }));
  assert.equal(result.playerResult.state.storyFlags?.['clue.li_warning_to_linyue'], true);
  assert.equal(result.playerResult.state.storyFlags?.linYueBriefed, true);
  assert.equal(result.playerResult.state.linYuePhase, 'calling_police');
  assert.ok(!result.playerResult.events.some((event) => event.summary.includes('他失踪前跟我说过')));
  assert.ok(result.eventCandidates.some(({ event }) => event.summary.includes('他失踪前跟我说过')));
  assert.ok(result.knowledgeClueCandidates.clues.some((clue) => clue.id === 'li_warning_to_linyue'));

  const projection = projectConfirmedKnowledgeAndClues({
    baselineState: state,
    candidateState: result.playerResult.state,
    eventCandidates: result.eventCandidates,
    candidates: result.knowledgeClueCandidates,
  });
  assert.equal(projection.status, 'projected');
  if (projection.status !== 'projected') throw new Error('expected clue projection');
  assert.ok(projection.state.clues.some((clue) => clue.id === 'li_warning_to_linyue'));
  assert.equal(projection.state.linYuePhase, 'calling_police');
  console.log('simplifiedStorylets: Lin Yue warning and safe assist passed');
}

function testEscapeAndEvidenceEndings() {
  const escapeState = createInitialGameState();
  escapeState.run = 2;
  escapeState.minute = DEADLINE_MINUTE - 1;
  escapeState.room.front_door.state.locked = true;
  escapeState.room.front_door.state.chainLocked = true;
  const escape = prepared(escapeState, brief('wait', ['player']));
  assert.equal(escape.playerResult.state.ending, 'escaped_no_evidence');

  const evidenceState = createInitialGameState();
  evidenceState.run = 2;
  evidenceState.minute = DEADLINE_MINUTE - 1;
  evidenceState.room.front_door.state.locked = true;
  evidenceState.room.front_door.state.chainLocked = true;
  evidenceState.storyFlags = { evidenceExternalized: true };
  const evidence = prepared(evidenceState, brief('wait', ['player']));
  assert.equal(evidence.playerResult.state.ending, 'escaped_with_evidence');
  assert.equal(evidence.playerResult.state.endingReason, 'deadline_survived_with_evidence');
  console.log('simplifiedStorylets: escape and evidence endings passed');
}

async function testCompleteTruthRequiresCurrentRecording() {
  const state = createInitialGameState();
  state.run = 3;
  state.minute = DEADLINE_MINUTE - 1;
  state.room.package.inspected = true;
  state.room.package.state.opened = true;
  state.room.front_door.state.locked = true;
  state.room.front_door.state.chainLocked = true;
  state.room.phone.state.recording = true;
  state.storyFlags = {
    evidenceExternalized: true,
    'clue.li_warning_to_linyue': true,
  };
  const result = prepared(state, brief('wait', ['player']));
  assert.equal(result.playerResult.state.ending, 'escaped_with_evidence');
  assert.equal(result.playerResult.state.endingReason, 'police_arrived_with_evidence');
  assert.equal(result.playerResult.state.storyFlags?.handoffRecorded, true);
  assert.ok(result.knowledgeClueCandidates.clues.some((clue) => clue.id === 'handoff_recording'));

  const projection = projectConfirmedKnowledgeAndClues({
    baselineState: state,
    candidateState: result.playerResult.state,
    eventCandidates: result.eventCandidates,
    candidates: result.knowledgeClueCandidates,
  });
  assert.equal(projection.status, 'projected');
  if (projection.status !== 'projected') throw new Error('expected handoff clue projection');
  assert.ok(projection.state.clues.some((clue) => clue.id === 'handoff_recording'));

  const store = new InMemoryAtomicTurnStore<GameState>({
    loopId: 'simplified-loop',
    stateVersion: 1,
    state,
  });
  const committed = await commitPreparedLowRiskTurn({
    prepared: result,
    finalState: projection.state,
    store,
  });
  assert.equal(committed.outcome.result.commitStatus, 'committed');
  assert.equal(committed.state?.ending, 'escaped_with_evidence');
  console.log('simplifiedStorylets: complete truth and atomic commit passed');
}

function testPersistentRecordingKnowledgeDoesNotReplaceNewEvidence() {
  const state = createInitialGameState();
  state.run = 3;
  state.minute = DEADLINE_MINUTE;
  state.room.package.inspected = true;
  state.room.package.state.opened = true;
  state.room.front_door.state.locked = true;
  state.room.front_door.state.chainLocked = true;
  state.clues.push({
    id: 'handoff_recording',
    title: '旧录音记忆',
    detail: '上一轮听过交接对话，但本轮还没有重新录音。',
    source: 'player_discovered',
    weight: 20,
    isPersistent: true,
    discoveredAt: { run: 2, minute: DEADLINE_MINUTE },
  });
  state.storyFlags = {
    evidenceExternalized: true,
    'clue.li_warning_to_linyue': true,
  };
  const events = applySimplifiedStorylets({ state, brief: brief('wait', ['player']) });
  assert.equal(state.ending, 'escaped_with_evidence');
  assert.equal(state.endingReason, 'deadline_survived_with_evidence');
  assert.ok(!events.some((event) => event.id === 'handoff.record_failure'));
  console.log('simplifiedStorylets: current-loop recording requirement passed');
}

function testClosedRouteChoicesAndEvidenceSemantics() {
  const state = createInitialGameState();
  state.run = 2;
  state.minute = 23 * 60 + 35;
  state.room.package.state.opened = true;
  state.room.package.state.photographed = true;
  const choices = recommendSimplifiedActions(state);
  assert.deepEqual(choices.map((choice) => choice.id), [
    'choice.fortify',
    'choice.leave',
    'choice.surrender',
  ]);

  const leaveBrief = brief('act', ['player']);
  leaveBrief.orderedActions[0].originalSpan = {
    start: 0,
    end: 12,
    text: '带上包裹离开503，前往一楼公共区域',
  };
  const leave = prepared(state, leaveBrief);
  assert.equal(leave.playerResult.state.route, 'leave');
  assert.equal(leave.playerResult.state.storyFlags?.playerReachedSafety, true);
  assert.equal(leave.playerResult.state.storyFlags?.evidenceExternalized, true);
  assert.ok(leave.playerResult.domainEvents.some((event) => event.eventType === 'route_leave_selected'));

  const leaveAliasBrief = brief('act', ['player', 'package']);
  leaveAliasBrief.orderedActions[0].originalSpan = {
    start: 0,
    end: 14,
    text: '我带着包裹下楼，去人多的大厅',
  };
  const leaveAlias = prepared(state, leaveAliasBrief);
  assert.equal(leaveAlias.playerResult.state.route, 'leave');
  assert.equal(leaveAlias.playerResult.state.storyFlags?.playerReachedSafety, true);

  const fortifyBrief = brief('secure_entry', ['front_door', 'chair']);
  const fortify = prepared(state, fortifyBrief);
  assert.equal(fortify.playerResult.state.route, 'fortify');

  const surrenderBrief = brief('act', ['package', 'chen_huaimin']);
  surrenderBrief.orderedActions[0].originalSpan = {
    start: 0,
    end: 8,
    text: '把包裹交给陈怀民',
  };
  const surrender = prepared(state, surrenderBrief);
  assert.equal(surrender.playerResult.state.route, 'surrender');
  assert.ok(surrender.playerResult.domainEvents.some((event) => event.eventType === 'route_surrender_selected'));

  const surrenderAliasBrief = brief('act', ['package', 'chen_huaimin']);
  surrenderAliasBrief.orderedActions[0].originalSpan = {
    start: 0,
    end: 8,
    text: '把纸箱还给房东',
  };
  const surrenderAlias = prepared(state, surrenderAliasBrief);
  assert.equal(surrenderAlias.playerResult.state.route, 'surrender');

  const surrenderState = structuredClone(state);
  surrenderState.route = 'surrender';
  surrenderState.storyFlags = { packageSurrendered: true };
  surrenderState.minute = DEADLINE_MINUTE;
  surrenderState.room.phone.state.recording = true;
  const surrenderEvents = applySimplifiedStorylets({
    state: surrenderState,
    brief: brief('wait', ['player']),
  });
  assert.ok(!surrenderEvents.some((event) => event.id === 'handoff.record_failure'));
  assert.equal(surrenderState.ending, 'escaped_no_evidence');
  console.log('simplifiedStorylets: closed route choices and evidence semantics passed');
}

function testGenericPackageOpeningUsesCanonicalInspection() {
  const state = createInitialGameState();
  const turnBrief = brief('act', ['package']);
  turnBrief.orderedActions[0].originalSpan = {
    start: 0,
    end: 14,
    text: '打开包裹，仔细看看里面有什么',
  };
  const result = prepared(state, turnBrief);
  assert.equal(result.plan.actions[0].intent, 'inspect');
  assert.equal(result.playerResult.state.room.package.state.opened, true);
  assert.equal(result.playerResult.state.evidencePhase, 'package_opened');
  assert.ok(result.playerResult.domainEvents.some((event) => (
    event.eventType === 'package_opened'
    && event.facts.includes('fact.package.interior.contents_revealed')
  )));
  assert.ok(result.knowledgeClueCandidates.clues.some((clue) => clue.id === 'package_contents'));
  console.log('simplifiedStorylets: generic package opening canonicalization passed');
}

function testOpeningAndInspectionAreOnePlayerAction() {
  const state = createInitialGameState();
  const turnBrief = brief('act', ['package']);
  turnBrief.orderedActions[0].scope = 'interior.contents';
  turnBrief.orderedActions[0].originalSpan = { start: 0, end: 4, text: '打开包裹' };
  turnBrief.orderedActions.push({
    ...turnBrief.orderedActions[0],
    actionId: 'action-inspect-package-contents',
    operation: 'inspect',
    dependsOnActionIds: ['action-act'],
    originalSpan: { start: 5, end: 13, text: '仔细看看里面有什么' },
  });
  const result = prepared(state, turnBrief);
  assert.equal(result.plan.actions.length, 1);
  assert.equal(result.playerResult.timePassed, 5);
  assert.ok(result.playerResult.domainEvents.some((event) => event.eventType === 'package_opened'));
  assert.ok(!result.playerResult.domainEvents.some((event) => event.eventType === 'package_reinspected'));
  assert.doesNotMatch(result.playerResult.text, /再次检查/);
  console.log('simplifiedStorylets: opening and inspection coalescing passed');
}

function testRepeatedPackageInspectionUsesKnownState() {
  const state = createInitialGameState();
  state.room.package.inspected = true;
  state.room.package.state.opened = true;
  state.evidencePhase = 'package_opened';
  const turnBrief = brief('inspect', ['package']);
  turnBrief.orderedActions[0].scope = 'interior.contents';
  turnBrief.orderedActions[0].originalSpan = {
    start: 0,
    end: 12,
    text: '包裹里除了账页还有什么',
  };
  const result = prepared(state, turnBrief);
  assert.ok(result.playerResult.domainEvents.some((event) => event.eventType === 'package_reinspected'));
  assert.ok(!result.playerResult.domainEvents.some((event) => event.eventType === 'package_opened'));
  assert.match(result.playerResult.text, /已经知道|没有发现其他物品/);
  assert.doesNotMatch(result.playerResult.text, /获得线索/);
  assert.ok(!result.playerResult.domainEvents.some((event) => (
    event.facts.includes('fact.package.interior.contents_revealed')
  )));
  console.log('simplifiedStorylets: repeated inspection uses known state passed');
}

function testDoorstepCommunicationStaysOffPhone() {
  const state = createInitialGameState();
  state.run = 2;
  const turnBrief = brief('communicate', ['chen_huaimin'], {
    communication: '隔门质问门外的人是谁、在门外干什么',
  });
  turnBrief.orderedActions[0].originalSpan = {
    start: 0,
    end: 12,
    text: '我隔门质问门外的人',
  };
  const result = prepared(state, turnBrief);
  assert.equal(result.plan.actions[0].contactChannel, 'doorstep');
  assert.ok(result.playerResult.domainEvents.some((event) => event.eventType === 'communication_emitted'));
  assert.ok(!result.playerResult.domainEvents.some((event) => event.eventType === 'message_delivered'));
  assert.ok(result.ambient?.segments?.some((segment) => (
    segment.channel === 'doorstep' && segment.text.includes('我是房东')
  )));
  assert.ok(!result.ambient?.segments?.some((segment) => segment.channel === 'phone'));
  console.log('simplifiedStorylets: doorstep channel and direct reply passed');
}

function testRemoteRecipientCannotUseDoorstepVoice() {
  const state = createInitialGameState();
  state.run = 2;
  const turnBrief = brief('communicate', ['lin_yue'], {
    communication: '追问林越，李汶涛失踪前到底说过什么',
  });
  turnBrief.communications[0].channel = 'local_voice';
  turnBrief.orderedActions[0].originalSpan = {
    start: 0,
    end: 18,
    text: '追问林越，李汶涛失踪前到底说过什么',
  };
  const result = prepared(state, turnBrief);
  assert.equal(result.plan.actions[0].contactChannel, 'phone');
  assert.ok(result.playerResult.domainEvents.some((event) => event.eventType === 'message_delivered'));
  assert.ok(!result.playerResult.domainEvents.some((event) => event.eventType === 'communication_emitted'));
  assert.doesNotMatch(result.playerResult.text, /隔着入户门/);
  console.log('simplifiedStorylets: remote recipient channel validation passed');
}

function testUnsupportedTransitionsCannotReportFakeSuccess() {
  const state = createInitialGameState();
  const throwPhone = brief('act', ['phone']);
  throwPhone.orderedActions[0].originalSpan = { start: 0, end: 8, text: '把手机扔出窗外' };
  const thrown = prepareLowRiskTurn({ state, brief: throwPhone });
  assert.equal(thrown.status, 'not_eligible');
  if (thrown.status === 'not_eligible') assert.equal(thrown.reason, 'unsupported_state_transition');

  const jump = brief('act', ['window', 'player']);
  jump.orderedActions[0].originalSpan = { start: 0, end: 8, text: '打开窗户跳下去' };
  const jumped = prepareLowRiskTurn({ state, brief: jump });
  assert.equal(jumped.status, 'not_eligible');
  if (jumped.status === 'not_eligible') assert.equal(jumped.reason, 'unsupported_state_transition');

  const earlyEscape = brief('act', ['player', 'package']);
  earlyEscape.orderedActions[0].originalSpan = { start: 0, end: 12, text: '我带着包裹下楼，去人多的大厅' };
  const early = prepareLowRiskTurn({ state, brief: earlyEscape });
  assert.equal(early.status, 'not_eligible');
  if (early.status === 'not_eligible') assert.equal(early.reason, 'unsupported_state_transition');
  assert.equal(state.route, 'undecided');

  const contradictory = brief('secure_entry', ['front_door']);
  contradictory.orderedActions.push({
    ...contradictory.orderedActions[0],
    actionId: 'action-keep-door-open',
    operation: 'act',
    dependsOnActionIds: ['action-secure_entry'],
    originalSpan: { start: 0, end: 9, text: '但是让门保持敞开' },
  });
  const conflict = prepareLowRiskTurn({ state, brief: contradictory });
  assert.equal(conflict.status, 'not_eligible');
  if (conflict.status === 'not_eligible') assert.equal(conflict.reason, 'clarification_required');
  assert.equal(state.phoneFunctional, true);
  assert.notEqual(state.room.window.state.opened, true);
  console.log('simplifiedStorylets: unsupported transitions cannot fake success passed');
}

function testGuidanceUsesProgressInsteadOfUncheckedObjects() {
  const state = createInitialGameState();
  state.run = 2;
  state.room.package.inspected = true;
  state.room.package.state.opened = true;
  state.room.package.state.photographed = true;
  state.room.front_door.state.locked = true;
  state.room.front_door.state.chainLocked = true;
  state.room.phone.state.recording = true;
  state.storyFlags = {
    evidenceExternalized: true,
    linYueBriefed: true,
    'clue.li_warning_to_linyue': true,
    'clue.door_scratch': true,
  };
  const actions = recommendSimplifiedActions(state);
  assert.ok(!actions.some((action) => (
    action.id.includes('inspect-package')
    || action.id.includes('photograph')
    || action.id.includes('secure-door')
    || action.id.includes('record-handoff')
  )));
  assert.ok(isSimplifiedGuidanceRequest('我现在不知道怎么办'));
  const minute = state.minute;
  const guidance = resolveSimplifiedGuidanceTurn(state, '我现在不知道怎么办');
  assert.equal(guidance.finalState.minute, minute);
  assert.ok(guidance.recommendedActions?.length);
  console.log('simplifiedGuidance: progress-aware guidance passed');
}

function testLocationQueryUsesKnownState() {
  const state = createInitialGameState();
  const input = '我在哪，我打开手机高德地图看看';
  assert.ok(isSimplifiedInformationRequest(input));
  const result = resolveSimplifiedGuidanceTurn(state, input);
  assert.equal(result.finalState.minute, state.minute);
  assert.match(result.playerResult.text, /青荷公寓503室/);
  assert.match(result.playerResult.text, /不能证明你具体在哪个房间/);
  assert.doesNotMatch(result.playerResult.text, /行动尚未确认|定位点落在503/);
  console.log('simplifiedGuidance: location query uses known state passed');
}

function testPassiveBatteryDrainIsDisabled() {
  const state = createInitialGameState();
  state.phoneBattery = 1;
  const plan: ActionPlan = {
    id: 'wait-plan',
    raw: '等待',
    summary: '等待',
    actions: [{
      id: 'wait-action',
      raw: '等待',
      intent: 'wait',
      target: 'self',
      method: '等待',
      confidence: 1,
      timeCost: 1,
      noise: 0,
      risk: 'low',
    }],
    confidence: 1,
    warnings: [],
  };
  const result = applyPlayerActions(state, plan);
  assert.equal(result.state.phoneFunctional, true);
  assert.equal(result.state.phoneBattery, 1);
  assert.equal(result.state.ending, null);
  console.log('simplifiedStorylets: passive battery drain is disabled passed');
}

testNoInventedAmbientEvent();
testFirstLoopDeath();
testDeathRequiresTelegraphedEntryPath();
testCrossedPressureThresholdsEmitOnlyOneBeat();
testFirstLoopCanAvoidDeath();
testLinYueWarningAndSafeAssist();
testEscapeAndEvidenceEndings();
await testCompleteTruthRequiresCurrentRecording();
testPersistentRecordingKnowledgeDoesNotReplaceNewEvidence();
testClosedRouteChoicesAndEvidenceSemantics();
testGenericPackageOpeningUsesCanonicalInspection();
testOpeningAndInspectionAreOnePlayerAction();
testRepeatedPackageInspectionUsesKnownState();
testDoorstepCommunicationStaysOffPhone();
testRemoteRecipientCannotUseDoorstepVoice();
testUnsupportedTransitionsCannotReportFakeSuccess();
testGuidanceUsesProgressInsteadOfUncheckedObjects();
testLocationQueryUsesKnownState();
testPassiveBatteryDrainIsDisabled();
console.log('simplifiedStorylets.test.ts passed');
