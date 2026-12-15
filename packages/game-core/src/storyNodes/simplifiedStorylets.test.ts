import assert from 'node:assert/strict';
import type { TurnBrief } from '@murder-loop-ai/ai-contracts';
import { DEADLINE_MINUTE, type ActionPlan, type GameState } from '@murder-loop-ai/shared';
import { createInitialGameState } from '../state/createInitialState';
import { applySimplifiedStorylets, evaluateSimplifiedRouteChoice, storyletDomain } from './simplifiedStorylets';
import { isSimplifiedGuidanceRequest, isSimplifiedInformationRequest, recommendSimplifiedActions, resolveSimplifiedGuidanceTurn } from './simplifiedGuidance';
import { applyStoryletsToPreparedTurn, commitPreparedLowRiskTurn, prepareLowRiskTurn } from '../takeover/lowRiskTakeover';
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
  assert.equal(result.status, 'prepared', result.status === 'not_eligible' ? result.reason : undefined);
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
  surrenderState.room.package.state.opened = false;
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

function testEarlyHandoffOutcomes() {
  const openedState = createInitialGameState();
  openedState.minute = 23 * 60 + 12;
  openedState.room.package.state.opened = true;
  const openedBrief = brief('act', ['package', 'chen_huaimin']);
  openedBrief.orderedActions[0].originalSpan = {
    start: 0,
    end: 14,
    text: '我打开门，把那个箱子交给他',
  };
  const opened = prepared(openedState, openedBrief);
  assert.equal(opened.playerResult.state.route, 'surrender');
  assert.equal(opened.playerResult.state.ending, 'death');
  assert.equal(opened.playerResult.state.endingReason, 'opened_package_handoff');
  assert.match(opened.ambient?.text ?? '', /封条|勒住/);
  assert.equal(opened.highRiskDecisions?.[0]?.decision, 'pass');

  const fortifiedState = createInitialGameState();
  fortifiedState.minute = 23 * 60 + 12;
  fortifiedState.route = 'fortify';
  fortifiedState.room.front_door.state.locked = true;
  fortifiedState.room.front_door.state.chainLocked = true;
  fortifiedState.room.package.state.opened = true;
  const fortifiedBrief = brief('act', ['package', 'chen_huaimin']);
  const handoffAction = fortifiedBrief.orderedActions[0];
  handoffAction.dependsOnActionIds = ['action-open-door'];
  handoffAction.originalSpan = { start: 0, end: 14, text: '我打开门，把那个箱子交给他' };
  fortifiedBrief.orderedActions.unshift({
    ...handoffAction,
    actionId: 'action-open-door',
    operation: 'open_door',
    targetIds: ['front_door'],
    dependsOnActionIds: [],
    originalSpan: { start: 0, end: 4, text: '我打开门' },
  });
  const fortified = prepared(fortifiedState, fortifiedBrief);
  assert.equal(fortified.playerResult.state.route, 'surrender');
  assert.equal(fortified.playerResult.state.ending, 'death');
  assert.equal(fortified.playerResult.state.endingReason, 'opened_package_handoff');
  assert.equal(fortified.playerResult.state.room.front_door.state.opened, true);
  assert.equal(fortified.playerResult.state.room.front_door.state.locked, false);
  assert.equal(fortified.playerResult.state.room.front_door.state.chainLocked, false);

  const sealedState = createInitialGameState();
  sealedState.minute = 23 * 60 + 12;
  sealedState.room.package.state.opened = false;
  const sealed = prepared(sealedState, openedBrief);
  assert.equal(sealed.playerResult.state.route, 'surrender');
  assert.equal(sealed.playerResult.state.ending, 'escaped_no_evidence');
  assert.notEqual(sealed.playerResult.state.ending, 'death');
  console.log('simplifiedStorylets: early handoff outcomes passed');
}

function testUnresolvedLegacyHandoffIsNotForcedByHost() {
  const state = createInitialGameState();
  state.minute = 23 * 60 + 12;
  state.route = 'fortify';
  state.room.front_door.state.locked = true;
  state.room.front_door.state.chainLocked = true;
  state.room.package.state.opened = true;
  state.storyFlags = { 'storylet.chen.first_claim': true };
  const turnBrief = brief('act', ['package']);
  const handoff = turnBrief.orderedActions[0];
  handoff.method = '把包裹交给对方';
  handoff.dependsOnActionIds = ['action-open-door'];
  handoff.originalSpan = { start: 5, end: 11, text: '把那个箱子给' };
  turnBrief.orderedActions.unshift({
    ...handoff,
    actionId: 'action-open-door',
    targetIds: ['front_door'],
    method: '打开入户门',
    dependsOnActionIds: [],
    originalSpan: { start: 1, end: 4, text: '打开门' },
  });
  turnBrief.ambiguities = [{
    id: 'ambiguity-1',
    originalSpan: { start: 10, end: 11, text: '给' },
    description: '“他”没有明确指向可确认的收件人',
    impact: 'state',
    requiresClarification: true,
  }];
  const result = prepareLowRiskTurn({ state, brief: turnBrief, allowHighRiskContinuation: true });
  assert.equal(result.status, 'not_eligible');
  if (result.status === 'not_eligible') assert.equal(result.reason, 'clarification_required');
  assert.equal(state.room.front_door.state.opened, false);
  assert.equal(state.room.front_door.state.locked, true);
  console.log('simplifiedStorylets: unresolved legacy handoff is not forced by Host passed');
}

function testDeferredStoryletsApplyOnceByDomain() {
  const state = createInitialGameState();
  state.minute = 23 * 60 + 35;
  const result = prepareLowRiskTurn({
    state,
    brief: brief('secure_entry', ['front_door', 'chair']),
    allowHighRiskContinuation: true,
    deferStorylets: true,
  });
  assert.equal(result.status, 'prepared');
  if (result.status !== 'prepared') throw new Error('expected deferred turn');
  const initialAmbient = result.ambient;
  assert.equal(initialAmbient, undefined);
  assert.ok(!result.eventCandidates.some(({ event }) => event.id.includes('chen.final_warning')));

  const allowedStoryletIds = new Set(['chen.final_warning_blocked']);
  applyStoryletsToPreparedTurn({
    prepared: result,
    brief: brief('secure_entry', ['front_door', 'chair']),
    allowedStoryletIds,
  });
  const ambientAfterFirst = result.ambient;
  assert.ok(ambientAfterFirst);
  assert.equal((ambientAfterFirst.text.match(/最后问一次/g) ?? []).length, 1);
  assert.ok(result.playerResult.state.storyFlags?.['storylet.chen.final_warning_blocked']);

  applyStoryletsToPreparedTurn({
    prepared: result,
    brief: brief('secure_entry', ['front_door', 'chair']),
    allowedStoryletIds,
  });
  const ambientAfterSecond = result.ambient;
  assert.ok(ambientAfterSecond);
  assert.equal((ambientAfterSecond.text.match(/最后问一次/g) ?? []).length, 1);
  assert.equal(result.eventCandidates.filter(({ event }) => (
    event.id.includes('chen.final_warning_blocked')
  )).length, 1);
  console.log('simplifiedStorylets: deferred storylets apply once by domain passed');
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
  assert.equal(result.playerResult.timePassed, 2);
  assert.ok(result.playerResult.domainEvents.some((event) => event.eventType === 'package_opened'));
  assert.ok(!result.playerResult.domainEvents.some((event) => event.eventType === 'package_reinspected'));
  assert.doesNotMatch(result.playerResult.text, /再次检查/);
  console.log('simplifiedStorylets: opening and inspection coalescing passed');
}

function testOpeningThenInspectingSpecificChild() {
  const state = createInitialGameState();
  const turnBrief = brief('act', ['package']);
  turnBrief.orderedActions[0].scope = 'interior.contents';
  turnBrief.orderedActions[0].originalSpan = { start: 0, end: 4, text: '打开包裹' };
  turnBrief.orderedActions.push({
    ...turnBrief.orderedActions[0],
    actionId: 'action-inspect-ledger',
    operation: 'inspect',
    scope: 'interior.contents',
    method: '查看旧笔记本夹层里的账页',
    dependsOnActionIds: ['action-act'],
    originalSpan: { start: 5, end: 18, text: '查看旧笔记本夹层里的账页。' },
  });
  const result = prepared(state, turnBrief);
  assert.equal(result.plan.actions.length, 2);
  assert.equal(result.playerResult.state.room.package.state.opened, true);
  assert.equal(result.playerResult.state.room.package_old_book.visible, true);
  assert.equal(result.playerResult.state.room.package_old_book.inspected, true);
  assert.match(result.playerResult.text, /旧笔记本|夹层/);
  console.log('simplifiedStorylets: sequential package-child visibility passed');
}

function testRecordingSetupIsOnePlayerAction() {
  const state = createInitialGameState();
  state.run = 2;
  const turnBrief = brief('record', ['phone']);
  const recordingAction = turnBrief.orderedActions[0];
  recordingAction.dependsOnActionIds = ['action-position-phone'];
  recordingAction.originalSpan = { start: 9, end: 13, text: '打开录音' };
  turnBrief.orderedActions.unshift({
    ...recordingAction,
    actionId: 'action-position-phone',
    operation: 'act',
    dependsOnActionIds: [],
    originalSpan: { start: 0, end: 8, text: '把手机放在门边' },
  });
  const result = prepared(state, turnBrief);
  assert.equal(result.plan.actions.length, 1);
  assert.equal(result.plan.actions[0].intent, 'record');
  assert.equal(result.playerResult.timePassed, 1);
  assert.equal(result.playerResult.state.room.phone.state.recording, true);
  assert.doesNotMatch(result.playerResult.text, /电量|电池/);
  console.log('simplifiedStorylets: recording setup coalescing passed');
}

function testSemanticActionTimeCosts() {
  const state = createInitialGameState();
  const photograph = prepared(state, brief('preserve_evidence', ['package']));
  assert.equal(photograph.playerResult.timePassed, 1);

  const secure = prepared(state, brief('secure_entry', ['front_door', 'chair']));
  assert.equal(secure.playerResult.timePassed, 5);

  const deadlineState = createInitialGameState();
  deadlineState.minute = DEADLINE_MINUTE - 3;
  const waitBrief = brief('wait', ['player']);
  waitBrief.orderedActions[0].originalSpan = { start: 0, end: 9, text: '保持安静，等到23:47' };
  const waiting = prepared(deadlineState, waitBrief);
  assert.equal(waiting.playerResult.timePassed, 3);
  assert.equal(waiting.playerResult.state.minute, DEADLINE_MINUTE);
  console.log('simplifiedStorylets: semantic action time costs passed');
}

function testExternalAssistantSideAction() {
  const state = createInitialGameState();
  state.run = 2;
  state.room.package.inspected = true;
  state.room.package.state.opened = true;
  state.room.package_medicine_blister.visible = true;
  const route = state.route;
  const clueCount = state.clues.length;
  const killerKnowledge = structuredClone(state.killerKnowledge);
  const turnBrief = brief('communicate', ['external_assistant'], {
    communication: '把药板照片发给豆包，询问这是什么东西',
  });
  const communicationAction = turnBrief.orderedActions[0];
  communicationAction.dependsOnActionIds = ['action-photograph-pill'];
  turnBrief.orderedActions.unshift({
    ...communicationAction,
    actionId: 'action-photograph-pill',
    operation: 'photograph',
    targetIds: ['package_medicine_blister'],
    dependsOnActionIds: [],
    originalSpan: { start: 0, end: 9, text: '把包裹里的药板拍下来' },
  });
  const result = prepared(state, turnBrief);
  assert.equal(result.playerResult.timePassed, 2);
  assert.equal(result.playerResult.state.route, route);
  assert.equal(result.playerResult.state.ending, null);
  assert.equal(result.playerResult.state.clues.length, clueCount);
  assert.deepEqual(result.playerResult.state.killerKnowledge, killerKnowledge);
  assert.ok(Object.values(result.playerResult.state.assets).some((asset) => (
    asset.kind === 'image'
    && asset.sourceEntityIds.includes('package_medicine_blister')
    && asset.accessibleToActorIds.includes('external_assistant')
  )));
  const response = result.eventCandidates.find(({ event }) => (
    event.id.includes('service.external_assistant.')
  ));
  assert.ok(response);
  assert.match(response.event.summary, /泡罩包装|无法可靠识别/);
  assert.equal(storyletDomain('service.external_assistant.communication-test'), 'system');
  assert.ok(result.ambient?.segments?.some((segment) => (
    segment.channel === 'phone' && /豆包/.test(segment.text)
  )));

  const situatedState = createInitialGameState();
  situatedState.run = 2;
  const situated = brief('communicate', ['phone'], {
    communication: '打开豆包，询问这个药板是什么',
  });
  situated.communications[0].channel = 'local_voice';
  situated.communications[0].recipientIds = [];
  situated.communications[0].intendedAudience = [];
  situated.communications[0].situatedAudience = {
    anchorEntityIds: ['phone'],
    description: '手机上的豆包助手',
  };
  const normalized = prepared(situatedState, situated);
  assert.deepEqual(normalized.plan.actions[0].target, 'external_assistant');
  assert.match(normalized.ambient?.text ?? '', /豆包回复/);
  assert.doesNotMatch(normalized.playerResult.text, /朝着手机附近开口/);

  const unavailableState = createInitialGameState();
  unavailableState.run = 2;
  unavailableState.phoneFunctional = false;
  const unavailable = prepared(unavailableState, brief('communicate', ['external_assistant'], {
    communication: '打开豆包，询问这个药板是什么',
  }));
  assert.ok(unavailable.playerResult.domainEvents.some((event) => (
    event.eventType === 'message_delivery_failed'
  )));
  assert.ok(!unavailable.eventCandidates.some(({ event }) => (
    event.id.includes('service.external_assistant.')
  )));
  console.log('simplifiedStorylets: external assistant side action passed');
}

function testPublicInformationSideActions() {
  const state = createInitialGameState();
  state.run = 2;
  const clueCount = state.clues.length;
  const killerKnowledge = structuredClone(state.killerKnowledge);

  const socialBrief = brief('act', ['phone']);
  socialBrief.orderedActions[0].originalSpan = {
    start: 0,
    end: 24,
    text: '我刷一会儿小红书，看看有没有人提到这栋公寓',
  };
  const social = prepared(state, socialBrief);
  assert.equal(social.plan.actions[0].intent, 'communicate');
  assert.equal(social.plan.actions[0].target, 'social_feed');
  assert.match(social.ambient?.text ?? '', /没有看到能核实青荷公寓503/);
  assert.equal(social.playerResult.state.clues.length, clueCount);
  assert.deepEqual(social.playerResult.state.killerKnowledge, killerKnowledge);
  assert.equal(social.playerResult.state.ending, null);
  assert.equal(storyletDomain('service.social_feed.communication-test'), 'system');

  const searchBrief = brief('act', ['phone']);
  searchBrief.orderedActions[0].originalSpan = {
    start: 0,
    end: 22,
    text: '我打开浏览器，搜索青荷公寓503现在发生了什么',
  };
  const search = prepared(state, searchBrief);
  assert.equal(search.plan.actions[0].intent, 'communicate');
  assert.equal(search.plan.actions[0].target, 'web_search');
  assert.match(search.ambient?.text ?? '', /地图和出租信息|不能证明房间里正在发生什么/);
  assert.equal(search.playerResult.state.clues.length, clueCount);
  assert.deepEqual(search.playerResult.state.killerKnowledge, killerKnowledge);
  assert.equal(search.playerResult.state.ending, null);
  console.log('simplifiedStorylets: public information side actions passed');
}

function testPoliceDispatchChangesOutcome() {
  const state = createInitialGameState();
  state.run = 2;
  state.minute = 23 * 60 + 20;
  const result = prepared(state, brief('call_police', ['police_dispatch'], {
    communication: '我在青荷公寓503，陈怀民在门外威胁我',
  }));
  assert.equal(result.playerResult.state.policePhase, 'real_police_en_route');
  assert.equal(result.playerResult.state.policeEtaMinute, 23 * 60 + 26);
  assert.match(result.ambient?.text ?? '', /不要独自下楼/);
  assert.doesNotMatch(result.ambient?.text ?? '', /尽量前往一楼/);
  assert.equal(evaluateSimplifiedRouteChoice(result.playerResult.state, 'leave').status, 'blocked');
  assert.deepEqual(
    result.playerResult.state.dialogue?.map((exchange) => exchange.speakerId),
    ['player', 'police_dispatch'],
  );
  assert.deepEqual(result.playerResult.state.dialogue?.[0]?.recipientIds, ['police_dispatch']);
  result.playerResult.state.minute = result.playerResult.state.policeEtaMinute;
  const arrived = applySimplifiedStorylets({
    state: result.playerResult.state,
    brief: brief('wait', ['player']),
  });
  assert.ok(arrived.some((event) => event.id === 'police.arrived'));
  assert.equal(result.playerResult.state.policePhase, 'arrived');
  assert.equal(evaluateSimplifiedRouteChoice(result.playerResult.state, 'leave').status, 'available');
  assert.equal(result.playerResult.state.ending, 'escaped_no_evidence');

  const pending = prepared(state, brief('communicate', ['police_dispatch'], {
    communication: '我要报警，有人在我门外',
  }));
  assert.equal(pending.playerResult.state.policePhase, 'dispatch_pending');
  const followUp = prepared(pending.playerResult.state, brief('communicate', ['police_dispatch'], {
    communication: '我在青荷公寓503，陈怀民正在门外威胁我',
  }));
  assert.equal(followUp.playerResult.state.policePhase, 'real_police_en_route');
  console.log('simplifiedStorylets: police dispatch changes outcome passed');
}

function testLethalPathsRequireEntryAndCounterplay() {
  const base = createInitialGameState();
  base.run = 2;
  base.minute = DEADLINE_MINUTE;
  base.route = 'fortify';
  base.room.front_door.state.locked = true;
  base.room.front_door.state.chainLocked = true;

  const lockpick = structuredClone(base);
  lockpick.storyFlags = { 'storylet.chen.lockpick_progress': true };
  const lockpickEvents = applySimplifiedStorylets({ state: lockpick, brief: brief('wait', ['player']) });
  assert.equal(lockpick.ending, 'death');
  assert.match(lockpickEvents.find((event) => event.id === 'ending.loop_death')?.summary ?? '', /锁舌|门链被隔门割断/);

  const barricaded = structuredClone(base);
  barricaded.room.front_door.state.barricaded = true;
  applySimplifiedStorylets({ state: barricaded, brief: brief('wait', ['player']) });
  assert.notEqual(barricaded.ending, 'death');

  const fakePolice = structuredClone(base);
  fakePolice.policePhase = 'misled';
  fakePolice.room.front_door.state.opened = true;
  const fakePoliceEvents = applySimplifiedStorylets({ state: fakePolice, brief: brief('wait', ['player']) });
  assert.equal(fakePolice.ending, 'death');
  assert.match(fakePoliceEvents.find((event) => event.id === 'ending.loop_death')?.summary ?? '', /自称警察|接警编号/);

  const verified = structuredClone(base);
  verified.storyFlags = { 'storylet.chen.fake_police_probe': true };
  const verificationBrief = brief('communicate', ['police_dispatch'], {
    communication: '核验接警编号和门外警察身份',
  });
  verificationBrief.orderedActions[0].originalSpan = {
    start: 0,
    end: 22,
    text: '我拨打110，核验接警编号和门外警察身份',
  };
  const verification = prepared(verified, verificationBrief);
  assert.equal(verification.plan.actions[0].intent, 'verify_identity');
  assert.equal(verification.playerResult.state.policePhase, 'real_police_en_route');
  assert.notEqual(verification.playerResult.state.ending, 'death');
  console.log('simplifiedStorylets: lethal paths require entry and counterplay passed');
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

function testLegacyPackageAmbiguityIsNotForcedByHost() {
  const state = createInitialGameState();
  state.run = 2;
  state.room.package.inspected = true;
  state.room.package.state.opened = true;
  state.room.package_numeric_note.visible = true;
  const turnBrief = brief('inspect', ['package']);
  turnBrief.orderedActions[0].originalSpan = { start: 0, end: 11, text: '里面那张纸写了什么' };
  turnBrief.ambiguities = [{
    id: 'ambiguity-paper-reference',
    originalSpan: { start: 0, end: 11, text: '里面那张纸写了什么' },
    description: '纸张指代可能不明确',
    impact: 'state',
    requiresClarification: true,
  }];
  const result = prepareLowRiskTurn({ state, brief: turnBrief, allowHighRiskContinuation: true });
  assert.equal(result.status, 'not_eligible');
  if (result.status === 'not_eligible') assert.equal(result.reason, 'clarification_required');
  assert.equal(state.room.package_numeric_note.inspected, false);
  console.log('simplifiedStorylets: host does not force legacy package ambiguity passed');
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

function testFinalWarningReplyKeepsOneConsistentStrategy() {
  const state = createInitialGameState();
  state.minute = 23 * 60 + 40;
  state.room.front_door.state.locked = true;
  state.room.front_door.state.chainLocked = true;
  const turnBrief = brief('communicate', ['chen_huaimin'], { communication: '好的' });
  turnBrief.communications[0].channel = 'local_voice';
  turnBrief.orderedActions[0].originalSpan = { start: 0, end: 8, text: '我隔门回答好的' };
  const events = applySimplifiedStorylets({ state, brief: turnBrief });
  const chenEvents = events.filter((event) => event.actorId === 'chen_huaimin');
  assert.equal(chenEvents.length, 1);
  assert.equal(chenEvents[0].id, 'chen.final_warning_blocked');
  assert.match(chenEvents[0].summary, /先休息/);
  assert.doesNotMatch(chenEvents[0].summary, /明天|最后问一次/);
  console.log('simplifiedStorylets: final warning reply keeps one strategy passed');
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
  assert.equal(early.status, 'prepared');
  if (early.status === 'prepared') {
    assert.equal(early.playerResult.title, '行动未能完成');
    assert.equal(early.playerResult.state.route, 'undecided');
    assert.equal(early.playerResult.state.storyFlags?.playerReachedSafety, undefined);
    assert.match(early.playerResult.text, /楼道里的风险尚未排除/);
    assert.ok(early.playerResult.domainEvents.some((event) => (
      event.eventType === 'route_leave_blocked'
    )));
    assert.ok(early.eventCandidates.some(({ event }) => event.status === 'blocked'));
  }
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
testEarlyHandoffOutcomes();
testUnresolvedLegacyHandoffIsNotForcedByHost();
testDeferredStoryletsApplyOnceByDomain();
testGenericPackageOpeningUsesCanonicalInspection();
testOpeningAndInspectionAreOnePlayerAction();
testOpeningThenInspectingSpecificChild();
testRecordingSetupIsOnePlayerAction();
testSemanticActionTimeCosts();
testExternalAssistantSideAction();
testPublicInformationSideActions();
testPoliceDispatchChangesOutcome();
testLethalPathsRequireEntryAndCounterplay();
testRepeatedPackageInspectionUsesKnownState();
testLegacyPackageAmbiguityIsNotForcedByHost();
testDoorstepCommunicationStaysOffPhone();
testFinalWarningReplyKeepsOneConsistentStrategy();
testRemoteRecipientCannotUseDoorstepVoice();
testUnsupportedTransitionsCannotReportFakeSuccess();
testGuidanceUsesProgressInsteadOfUncheckedObjects();
testLocationQueryUsesKnownState();
testPassiveBatteryDrainIsDisabled();
console.log('simplifiedStorylets.test.ts passed');
