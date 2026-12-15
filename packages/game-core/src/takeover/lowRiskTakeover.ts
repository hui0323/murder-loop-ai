import type {
  DisplayFragment,
  HighRiskDecision,
  ProposedEvent,
  TurnBrief,
  TurnEnvelope,
} from '@murder-loop-ai/ai-contracts';
import {
  DEADLINE_MINUTE,
  type ActionPlan,
  type GameAsset,
  type GameState,
  type RuleEvent,
  type RuleResult,
} from '@murder-loop-ai/shared';
import {
  bindTurnAssets,
  createProducedAsset,
  grantAssetAccess,
} from '../assets/gameAssets';
import {
  atomicTurnCommit,
  type AtomicTurnCommitOutcome,
  type AtomicTurnStore,
  type CommitEventCandidate,
} from '../commit/atomicTurnCommit';
import type { DomainEvent } from '../domain/domainEvents';
import { assertionIds, canonicalFactIdForAssertion } from '../facts/eventAssertions';
import {
  applySimplifiedStorylets,
  simplifiedRouteChoiceForAction,
  simplifiedRouteChoiceFromText,
  type SimplifiedStoryletEvent,
} from '../storyNodes/simplifiedStorylets';
import { reconcileGamePhase } from '../machines/gamePhaseMachine';
import { externalServiceIdForText } from '../sideActions/externalServices';
import {
  evaluateOrderedActionCoverage,
  isActionTerminatingEvent,
} from '../shadow/actionCoverage';
import {
  buildLowRiskKnowledgeClueCandidates,
  type KnowledgeClueProjectionCandidates,
} from './knowledgeClueTakeover';

const LOW_RISK_OPERATIONS = new Map<string, LowRiskOperation>([
  ['inspect', 'inspect'],
  ['observe', 'inspect'],
  ['photograph', 'preserve_evidence'],
  ['record', 'record'],
  ['take_photo', 'preserve_evidence'],
  ['preserve_evidence', 'preserve_evidence'],
  ['communicate', 'communicate'],
  ['send_message', 'communicate'],
  ['secure_entry', 'secure_entry'],
  ['secure', 'secure_entry'],
  ['lock', 'secure_entry'],
  ['open_door', 'open_door'],
  ['open_entry', 'open_door'],
  ['open', 'open_door'],
  ['call_police', 'call_police'],
  ['verify_identity', 'verify_identity'],
  ['pick_up', 'pick_up'],
  ['use_item', 'use_item'],
  ['wait', 'wait'],
  ['act', 'act'],
]);

const ORDINARY_ITEM_IDS = new Set([
  'phone_charger',
  'chair',
  'tape',
  'flashlight',
  'hanger',
  'mirror',
  'newspaper',
  'belt',
  'screwdriver',
  'lighter',
  'bleach',
  'pen_paper',
]);

const PACKAGE_INTERIOR_SCOPE = /(interior|inside|contents?|open|内部|里面|内容|打开|拆开|翻开)/i;
const PACKAGE_CHILD_IDS = [
  'package_old_book',
  'package_medicine_blister',
  'package_numeric_note',
] as const;

type PackageChildId = typeof PACKAGE_CHILD_IDS[number];

type LowRiskOperation = 'inspect' | 'preserve_evidence' | 'record' | 'communicate' | 'secure_entry' | 'open_door' | 'call_police' | 'verify_identity' | 'pick_up' | 'use_item' | 'wait' | 'act';

export type LowRiskTakeoverRejectReason =
  | 'compiler_fallback'
  | 'clarification_required'
  | 'conditional_action_not_supported'
  | 'empty_turn'
  | 'unsupported_actor'
  | 'unsupported_operation'
  | 'unsupported_target'
  | 'ai_outcome_required'
  | 'observation_scope_not_low_risk'
  | 'unsupported_state_transition'
  | 'high_risk_boundary';

export interface PreparedLowRiskPlayerResult extends RuleResult {
  domainEvents: DomainEvent[];
}

export interface PreparedLowRiskTurn {
  status: 'prepared';
  envelope: TurnEnvelope;
  executionAuthorityId: string;
  plan: ActionPlan;
  playerResult: PreparedLowRiskPlayerResult;
  eventCandidates: CommitEventCandidate[];
  displayFragments: DisplayFragment[];
  knowledgeClueCandidates: KnowledgeClueProjectionCandidates;
  ambient?: {
    title: string;
    text: string;
    events: RuleEvent[];
    authoredByStorylet?: boolean;
    segments?: Array<{
      title: string;
      text: string;
      events: RuleEvent[];
      channel: NonNullable<RuleEvent['channel']>;
    }>;
  };
  highRiskDecisions?: HighRiskDecision[];
}

export type LowRiskTakeoverPreparation = PreparedLowRiskTurn | {
  status: 'not_eligible';
  reason: LowRiskTakeoverRejectReason;
};

interface AppliedLowRiskAction {
  proposedEvent: ProposedEvent;
  domainEvent: DomainEvent;
  ruleEvent: RuleEvent;
  summary: string;
}

function lowRiskOperationForAction(action: TurnBrief['orderedActions'][number]) {
  const operation = LOW_RISK_OPERATIONS.get(action.operation);
  if (operation === 'act' && action.targetIds.includes('package') && inspectsPackageInterior(action)) {
    return 'inspect' as const;
  }
  if (operation === 'act'
    && action.targetIds.length === 1
    && ['front_door', 'window'].includes(action.targetIds[0])
    && /打开|开门|开窗/.test(`${action.originalSpan.text} ${action.method ?? ''}`)) {
    return 'open_door' as const;
  }
  return operation;
}

function resolveUnambiguousPackageReferences(state: GameState, brief: TurnBrief): TurnBrief {
  const resolvedActionIds = new Set<string>();
  const orderedActions = brief.orderedActions.map((action) => {
    if (!['inspect', 'observe'].includes(action.operation)) return action;
    const packageChild = packageChildTarget(action);
    if (!packageChild || !state.room[packageChild]?.visible) return action;
    if (action.targetIds.length === 1 && action.targetIds[0] === packageChild) {
      resolvedActionIds.add(action.actionId);
      return action;
    }
    if (!action.targetIds.every((targetId) => ['package', 'room'].includes(targetId))) return action;
    resolvedActionIds.add(action.actionId);
    return { ...action, targetIds: [packageChild] };
  });
  if (resolvedActionIds.size === 0) return brief;
  return {
    ...brief,
    orderedActions,
    ambiguities: brief.ambiguities.map((ambiguity) => {
      if (!ambiguity.requiresClarification) return ambiguity;
      const resolved = brief.orderedActions.some((action) => (
        resolvedActionIds.has(action.actionId)
        && ambiguity.originalSpan.start <= action.originalSpan.end
        && ambiguity.originalSpan.end >= action.originalSpan.start
      ));
      return resolved ? { ...ambiguity, requiresClarification: false } : ambiguity;
    }),
  };
}

function resolveUnambiguousDoorHandoff(state: GameState, brief: TurnBrief): TurnBrief {
  if (state.policePhase === 'arrived') return brief;
  const chenKnownAtDoor = Object.keys(state.storyFlags ?? {}).some((key) => (
    key.startsWith('storylet.chen.')
  ));
  if (!chenKnownAtDoor) return brief;
  const doorOpened = state.room.front_door.state.opened === true
    || brief.orderedActions.some((action) => (
      action.targetIds.includes('front_door')
      && /打开|开门/.test(`${action.originalSpan.text} ${action.method ?? ''}`)
    ));
  if (!doorOpened) return brief;

  const resolvedActionIds = new Set<string>();
  const orderedActions = brief.orderedActions.map((action) => {
    if (action.operation !== 'act' || !action.targetIds.includes('package')) return action;
    if (action.targetIds.includes('chen_huaimin')) return action;
    const text = `${action.originalSpan.text} ${action.method ?? ''} ${action.desiredOutcome ?? ''}`;
    if (!/包裹|纸箱|箱子/.test(text) || !/交给|递给|还给|交出|给/.test(text)) return action;
    resolvedActionIds.add(action.actionId);
    return { ...action, targetIds: [...new Set([...action.targetIds, 'chen_huaimin'])] };
  });
  if (resolvedActionIds.size === 0) return brief;
  return {
    ...brief,
    orderedActions,
    ambiguities: brief.ambiguities.map((ambiguity) => {
      if (!ambiguity.requiresClarification) return ambiguity;
      const resolved = brief.orderedActions.some((action) => (
        resolvedActionIds.has(action.actionId)
        && ambiguity.originalSpan.start <= action.originalSpan.end
        && ambiguity.originalSpan.end >= action.originalSpan.start
      ));
      return resolved ? { ...ambiguity, requiresClarification: false } : ambiguity;
    }),
  };
}

function normalizeExternalServiceCommunications(brief: TurnBrief): TurnBrief {
  const externalActionIds = new Set<string>();
  const serviceIdByActionId = new Map<string, string>();
  const generatedCommunications: TurnBrief['communications'] = [];
  let orderedActions = brief.orderedActions.map((action) => {
    if (action.operation !== 'act' || !action.targetIds.includes('phone')) return action;
    if (brief.communications.length > 0) return action;
    const text = `${action.originalSpan.text} ${action.method ?? ''} ${action.desiredOutcome ?? ''}`;
    const serviceId = externalServiceIdForText(text);
    if (!serviceId) return action;
    externalActionIds.add(action.actionId);
    serviceIdByActionId.set(action.actionId, serviceId);
    generatedCommunications.push({
      id: `communication-service-${action.actionId}`,
      actionId: action.actionId,
      senderId: 'player',
      recipientIds: [serviceId],
      channel: 'phone_message',
      contentSummary: action.method ?? action.originalSpan.text,
      attachmentHandleIds: [],
      intendedAudience: [serviceId],
    });
    return { ...action, operation: 'communicate', targetIds: [serviceId] };
  });

  const communications = [...brief.communications, ...generatedCommunications].map((communication) => {
    const action = orderedActions.find((candidate) => (
      candidate.actionId === communication.actionId
    ));
    const text = [
      communication.contentSummary,
      action?.originalSpan.text,
      action?.method,
      action?.desiredOutcome,
    ].filter(Boolean).join(' ');
    const serviceId = externalServiceIdForText(text);
    if (!serviceId) return communication;
    if (
      communication.recipientIds.length === 1
      && communication.recipientIds[0] === serviceId
      && !communication.situatedAudience
    ) return communication;

    externalActionIds.add(communication.actionId);
    serviceIdByActionId.set(communication.actionId, serviceId);
    return {
      ...communication,
      recipientIds: [serviceId],
      intendedAudience: [serviceId],
      channel: communication.channel === 'local_voice' ? 'phone_message' as const : communication.channel,
      situatedAudience: undefined,
    };
  });
  if (externalActionIds.size === 0) return brief;
  orderedActions = orderedActions.map((action) => (
    externalActionIds.has(action.actionId) && action.operation === 'communicate'
      ? {
          ...action,
          targetIds: [
            serviceIdByActionId.get(action.actionId) ?? action.targetIds[0],
          ],
        }
      : action
  ));
  return { ...brief, orderedActions, communications };
}

function normalizePoliceOperations(brief: TurnBrief): TurnBrief {
  let changed = false;
  const orderedActions = brief.orderedActions.map((action) => {
    if (!['call_police', 'communicate'].includes(action.operation)) return action;
    if (!action.targetIds.some((targetId) => ['police', 'police_dispatch'].includes(targetId))) return action;
    const communication = brief.communications.find((candidate) => candidate.actionId === action.actionId);
    const text = [
      action.originalSpan.text,
      action.method,
      action.desiredOutcome,
      communication?.contentSummary,
    ].filter(Boolean).join(' ');
    const requestsIdentityVerification = /核验|警号|接警编号/.test(text)
      || /(?:门外|警察|警员|民警)[^，。；]*身份|身份[^，。；]*(?:核验|确认|查实)/.test(text);
    if (!requestsIdentityVerification) return action;
    changed = true;
    return { ...action, operation: 'verify_identity' };
  });
  return changed ? { ...brief, orderedActions } : brief;
}

function coalesceDependentLowRiskActions(brief: TurnBrief): TurnBrief {
  const orderedActions: TurnBrief['orderedActions'] = [];
  const mergedActionIds = new Map<string, string>();

  for (const action of brief.orderedActions) {
    const previous = orderedActions.at(-1);
    const isDependentPackageInspection = previous
      && previous.operation === 'act'
      && lowRiskOperationForAction(previous) === 'inspect'
      && action.operation === 'inspect'
      && action.targetIds.includes('package')
      && action.dependsOnActionIds.includes(previous.actionId);
    const isDependentRecordingSetup = previous
      && previous.operation === 'act'
      && previous.targetIds.includes('phone')
      && /手机.*(?:放|移动|拿)|(?:放|移动|拿).*手机/.test(previous.originalSpan.text)
      && action.operation === 'record'
      && action.targetIds.includes('phone')
      && action.dependsOnActionIds.includes(previous.actionId);
    const mergedOperation = isDependentPackageInspection
      ? 'inspect' as const
      : isDependentRecordingSetup ? 'record' as const : undefined;

    if (previous && mergedOperation) {
      mergedActionIds.set(action.actionId, previous.actionId);
      orderedActions[orderedActions.length - 1] = {
        ...previous,
        operation: mergedOperation,
        scope: action.scope ?? previous.scope,
        method: [previous.method, action.method].filter(Boolean).join('；') || undefined,
        desiredOutcome: action.desiredOutcome ?? previous.desiredOutcome,
        dependsOnActionIds: previous.dependsOnActionIds.map((id) => mergedActionIds.get(id) ?? id),
        inputHandleIds: [...new Set([...previous.inputHandleIds, ...action.inputHandleIds])],
        outputHandleIds: [...new Set([...previous.outputHandleIds, ...action.outputHandleIds])],
        intendedAudience: [...new Set([
          ...(previous.intendedAudience ?? []),
          ...(action.intendedAudience ?? []),
        ])],
        originalSpan: {
          start: previous.originalSpan.start,
          end: action.originalSpan.end,
          text: `${previous.originalSpan.text}，${action.originalSpan.text}`,
        },
      };
      continue;
    }

    orderedActions.push({
      ...action,
      dependsOnActionIds: action.dependsOnActionIds.map((id) => mergedActionIds.get(id) ?? id),
    });
  }

  return orderedActions.length === brief.orderedActions.length
    ? brief
    : { ...brief, orderedActions };
}

function estimateLowRiskTurnMinutes(state: GameState, brief: TurnBrief): number {
  return brief.orderedActions.reduce((total, action) => {
    const operation = lowRiskOperationForAction(action);
    if (operation === 'wait') {
      const text = action.originalSpan.text;
      if (/23:47/.test(text) && state.minute < DEADLINE_MINUTE) {
        return total + Math.max(1, DEADLINE_MINUTE - state.minute);
      }
      const customMinutes = text.match(/(\d+)\s*分钟/);
      if (customMinutes) return total + Math.max(1, Math.min(15, Number(customMinutes[1])));
      return total + 5;
    }
    if (operation === 'secure_entry') return total + (action.targetIds.includes('chair') ? 5 : 3);
    if (operation === 'inspect') return total + (inspectsPackageInterior(action) ? 2 : 1);
    if (operation === 'use_item') return total + 2;
    if (operation === 'act') return total + 2;
    return total + 1;
  }, 0);
}

export function prepareLowRiskTurn(input: {
  state: GameState;
  brief: TurnBrief;
  aiPlayerOutcomes?: ProposedEvent[];
  allowHighRiskContinuation?: boolean;
  deferStorylets?: boolean;
}): LowRiskTakeoverPreparation {
  const brief = bindTurnAssets(
    input.state,
    coalesceDependentLowRiskActions(normalizePoliceOperations(
      normalizeExternalServiceCommunications(
        resolveUnambiguousDoorHandoff(
          input.state,
          resolveUnambiguousPackageReferences(input.state, input.brief),
        ),
      ),
    )),
  );
  const aiPlayerOutcomes = completeTerminallyInterruptedOutcomes(
    brief,
    input.aiPlayerOutcomes ?? [],
  );
  const eligibility = validateTurnEligibility(
    input.state,
    brief,
    aiPlayerOutcomes,
  );
  if (eligibility) return { status: 'not_eligible', reason: eligibility };
  if (
    !input.allowHighRiskContinuation
    && crossesLegacyHighRiskBoundary(input.state, brief)
  ) {
    return { status: 'not_eligible', reason: 'high_risk_boundary' };
  }

  const state = structuredClone(input.state) as GameState;
  const plan = buildActionPlan(brief);
  const actionEvents: AppliedLowRiskAction[] = [];
  const eventIdByActionId = new Map<string, string>();
  const communicationByActionId = new Map(
    brief.communications.map((communication) => [communication.actionId, communication]),
  );
  for (const action of brief.orderedActions) {
    const operation = lowRiskOperationForAction(action)!;
    const eventId = `event.low-risk.${brief.turnId}.${action.actionId}`;
    const causalParentIds = action.dependsOnActionIds
      .map((actionId) => eventIdByActionId.get(actionId))
      .filter((id): id is string => Boolean(id));
    const communication = communicationByActionId.get(action.actionId);
    const applied = applyLowRiskAction({
      state,
      action,
      operation,
      communication,
      eventId,
      causalParentIds,
      envelope: brief,
      aiOutcome: aiOutcomeForAction(aiPlayerOutcomes, action),
      terminalInterruption: terminalInterruptionForAction(aiPlayerOutcomes, action),
      attachmentAssetIds: [...(communication?.attachmentHandleIds ?? [])],
    });
    actionEvents.push(applied);
    eventIdByActionId.set(action.actionId, eventId);
  }

  const timePassed = estimateLowRiskTurnMinutes(input.state, brief);
  const minuteBefore = state.minute;
  state.minute += timePassed;
  const supplementalEvents = [createTimeEvent(
    brief,
    state.run,
    minuteBefore,
    state.minute,
    actionEvents.at(-1)?.proposedEvent.id,
  )];

  if (state.room.phone?.state) state.room.phone.state.battery = state.phoneBattery;

  state.phase = reconcileGamePhase(input.state.phase, state, {
    activityConfirmed: actionEvents.length > 0,
  });

  const baseEvents = [...actionEvents, ...supplementalEvents];
  const knowledgeClueCandidates = buildLowRiskKnowledgeClueCandidates(
    baseEvents.map((event) => event.proposedEvent),
    { run: state.run, minute: state.minute },
  );
  const text = actionEvents.map((event) => event.summary).join(' ');
  const executionAuthorityId = deterministicTurnBriefAuthorityId(brief.turnId);
  state.log.push({
    id: `log-low-risk-${brief.turnId}`,
    run: state.run,
    minute: state.minute,
    title: '行动已确认',
    text,
    tone: 'neutral',
    channel: 'action',
  });

  const prepared: PreparedLowRiskTurn = {
    status: 'prepared',
    envelope: envelopeFromBrief(brief),
    executionAuthorityId,
    plan,
    playerResult: {
      title: '行动已确认',
      text,
      tone: 'neutral',
      addedClues: [],
      timePassed,
      threatDelta: 0,
      events: baseEvents.map((event) => event.ruleEvent),
      domainEvents: baseEvents.map((event) => event.domainEvent),
      state,
    },
    eventCandidates: baseEvents.map(({ proposedEvent }) => ({
      event: proposedEvent,
      // Atomic commit still uses the legacy sourceProposalId field for provenance.
      // A deterministic authority id prevents these events being attributed to an AI proposal.
      sourceProposalId: executionAuthorityId,
    })),
    displayFragments: baseEvents.map(({ proposedEvent, summary }) => ({
      id: `display.${proposedEvent.id}`,
      text: summary,
      eventRefs: [proposedEvent.id],
      claimRefs: assertionIds(proposedEvent),
    })),
    knowledgeClueCandidates,
    ambient: undefined,
    highRiskDecisions: [],
  };

  if (!input.deferStorylets) {
    applyStoryletsToPreparedTurn({ prepared, brief, aiPlayerOutcomes });
  }
  return prepared;
}

export function applyStoryletsToPreparedTurn(input: {
  prepared: PreparedLowRiskTurn;
  brief: TurnBrief;
  aiPlayerOutcomes?: ProposedEvent[];
  allowedStoryletIds?: ReadonlySet<string>;
}): void {
  const { prepared, brief, aiPlayerOutcomes } = input;
  const state = prepared.playerResult.state;
  const timeEventId = prepared.eventCandidates.find(({ event }) => (
    event.operation === 'advance_time'
  ))?.event.id;
  const causalParentIds = timeEventId
    ? [timeEventId]
    : prepared.eventCandidates.at(-1)?.event.id
      ? [prepared.eventCandidates.at(-1)!.event.id]
      : [];
  const storyletInputs = applySimplifiedStorylets({
    state,
    brief,
    aiPlayerOutcomes,
    allowedStoryletIds: input.allowedStoryletIds,
  });
  const storyletEvents = storyletInputs.map((storylet) => makeAppliedEvent({
    eventId: `event.storylet.${brief.turnId}.${storylet.id}`,
    eventType: storylet.eventType,
    kind: storylet.kind,
    actorId: storylet.actorId,
    operation: storylet.operation,
    targetIds: storylet.targetIds,
    status: 'completed',
    subject: storylet.subject,
    summary: storylet.summary,
    facts: storylet.facts,
    causalParentIds,
    envelope: brief,
    createdAt: { run: state.run, minute: state.minute },
    ruleKind: storylet.ruleKind,
    riskClass: storylet.riskClass,
    channel: storylet.channel,
    npcReply: storylet.npcReply,
    evidenceRefs: storylet.riskClass && storylet.riskClass !== 'reversible'
      ? [`storylet.${storylet.id}.confirmed`]
      : [],
  }));
  const storyletHighRiskDecisions: HighRiskDecision[] = storyletInputs.flatMap((storylet, index) => (
    storylet.riskClass && storylet.riskClass !== 'reversible'
      ? [{
          eventId: storyletEvents[index].proposedEvent.id,
          riskClass: storylet.riskClass,
          evidenceRefs: [`storylet.${storylet.id}.confirmed`],
          decision: 'pass' as const,
          reasonCodes: ['deterministic_storylet_confirmed'],
        }]
      : []
  ));
  prepared.highRiskDecisions = [
    ...(prepared.highRiskDecisions ?? []),
    ...storyletHighRiskDecisions,
  ];
  prepared.eventCandidates.push(...storyletEvents.map(({ proposedEvent }) => ({
    event: proposedEvent,
    sourceProposalId: prepared.executionAuthorityId,
  })));
  prepared.displayFragments.push(...storyletEvents.map(({ proposedEvent, summary }) => ({
    id: `display.${proposedEvent.id}`,
    text: summary,
    eventRefs: [proposedEvent.id],
    claimRefs: assertionIds(proposedEvent),
  })));
  appendStoryletClueCandidates(storyletInputs, storyletEvents, prepared.knowledgeClueCandidates, {
    run: state.run,
    minute: state.minute,
  });

  const ambientText = storyletEvents.map((event) => event.summary).join('\n\n');
  const storyletSegments = (['phone', 'doorstep', 'room'] as const).flatMap((channel) => {
    const events = storyletEvents.filter((event) => (event.ruleEvent.channel ?? 'room') === channel);
    if (events.length === 0) return [];
    return [{
      title: channel === 'phone' ? '手机消息' : channel === 'doorstep' ? '门外动静' : state.ending ? '结局' : '房间变化',
      text: events.map((event) => event.summary).join('\n\n'),
      events: events.map((event) => event.ruleEvent),
      channel,
    }];
  });
  if (ambientText) {
    state.log.push({
      id: `log-storylet-${brief.turnId}`,
      run: state.run,
      minute: state.minute,
      title: state.ending === 'death' ? '循环终结' : state.ending ? '结局已确认' : '剧情变化',
      text: ambientText,
      tone: state.ending === 'death' ? 'death' : state.ending ? 'win' : 'threat',
      channel: 'ambient',
    });
    prepared.ambient = {
      title: state.ending === 'death' ? '循环终结' : state.ending ? '结局已确认' : '剧情变化',
      text: [prepared.ambient?.text, ambientText].filter(Boolean).join('\n\n'),
      events: [...(prepared.ambient?.events ?? []), ...storyletEvents.map((event) => event.ruleEvent)],
      authoredByStorylet: true,
      segments: [...(prepared.ambient?.segments ?? []), ...storyletSegments],
    };
  }
}

function completeTerminallyInterruptedOutcomes(
  brief: TurnBrief,
  outcomes: ProposedEvent[],
): ProposedEvent[] {
  const requiredActionIds = brief.orderedActions.map((action) => action.actionId);
  const coverage = evaluateOrderedActionCoverage(requiredActionIds, outcomes);
  if (coverage.interruptedActionIds.size === 0) return outcomes;

  const actionById = new Map(
    brief.orderedActions.map((action) => [action.actionId, action]),
  );
  const interrupted = [...coverage.interruptedActionIds].flatMap((actionId) => {
    const action = actionById.get(actionId);
    const terminalEvent = coverage.terminalEventByInterruptedActionId.get(actionId);
    if (!action || !terminalEvent) return [];
    return [{
      id: `${terminalEvent.id}.interrupted.${actionId}`,
      kind: 'action' as const,
      sourceActionIds: [actionId],
      actorId: action.actorId,
      operation: action.operation,
      targetIds: [...action.targetIds],
      status: 'blocked' as const,
      summary: '前序行动已经终止本轮，因此后续行动没有执行。',
      assertions: [],
      visibility: ['player'],
      riskClass: terminalEvent.riskClass,
      evidenceRefs: [...terminalEvent.evidenceRefs],
      causalParentIds: [terminalEvent.id],
    }];
  });
  return [...outcomes, ...interrupted];
}

export function deterministicTurnBriefAuthorityId(turnId: string): string {
  return `deterministic.turn-brief-reducer.${turnId}`;
}

export async function commitPreparedLowRiskTurn(input: {
  prepared: PreparedLowRiskTurn;
  finalState: GameState;
  store: AtomicTurnStore<GameState>;
  now?: Date;
  additionalEventCandidates?: CommitEventCandidate[];
  highRiskDecisions?: HighRiskDecision[];
  additionalDisplayFragments?: DisplayFragment[];
}): Promise<{ outcome: AtomicTurnCommitOutcome; state?: GameState }> {
  const outcome = await atomicTurnCommit({
    envelope: input.prepared.envelope,
    expectedOutputStateVersion: input.prepared.envelope.inputStateVersion + 1,
    candidateState: input.finalState,
    events: [
      ...input.prepared.eventCandidates,
      ...(input.additionalEventCandidates ?? []),
    ],
    highRiskDecisions: [
      ...(input.prepared.highRiskDecisions ?? []),
      ...(input.highRiskDecisions ?? []),
    ],
    displayFragments: [
      ...input.prepared.displayFragments,
      ...(input.additionalDisplayFragments ?? []),
    ],
  }, input.store, input.now);

  return {
    outcome,
    state: outcome.result.commitStatus === 'committed'
      ? structuredClone(input.finalState) as GameState
      : undefined,
  };
}

function hasUnsupportedGenericStateTransition(action: TurnBrief['orderedActions'][number]) {
  const text = `${action.originalSpan.text} ${action.method ?? ''} ${action.desiredOutcome ?? ''}`;
  if (simplifiedRouteChoiceFromText(text)) return true;
  if (/跳楼|跳下|跳出|跳窗|爬出窗|翻窗|纵身|自杀|攻击|杀死|刺杀|捅|殴打/.test(text)) {
    return true;
  }
  if (/删除|销毁|烧毁|撕毁|扔掉|丢掉|扔出|抛出|砸碎|摔碎/.test(text)) {
    return true;
  }
  return action.targetIds.some((targetId) => ['front_door', 'window'].includes(targetId))
    && /打开|敞开|推开|开启|开窗|开门/.test(text);
}

function hasContradictoryDoorInstructions(brief: TurnBrief) {
  const doorActions = brief.orderedActions.filter((action) => action.targetIds.includes('front_door'));
  const hasSecuring = doorActions.some((action) => lowRiskOperationForAction(action) === 'secure_entry');
  if (!hasSecuring) return false;
  return doorActions.some((action) => {
    const text = `${action.originalSpan.text} ${action.method ?? ''} ${action.desiredOutcome ?? ''}`;
    const requestsOpen = /敞开|保持开|开门|打开入户门|推开入户门/.test(text);
    return requestsOpen && (action.operation === 'act' || /锁|门链/.test(text));
  });
}

function validateTurnEligibility(
  state: GameState,
  brief: TurnBrief,
  aiPlayerOutcomes: ProposedEvent[],
): LowRiskTakeoverRejectReason | undefined {
  if (brief.compilerVersion.includes('fallback')) return 'compiler_fallback';
  if (!['command', 'question', 'mixed'].includes(brief.utteranceMode)) return 'clarification_required';
  if (brief.ambiguities.some((ambiguity) => ambiguity.requiresClarification)) return 'clarification_required';
  if ([...brief.globalConstraints, ...brief.scopedConstraints].some((constraint) => constraint.type === 'conditional')) {
    return 'conditional_action_not_supported';
  }
  if (brief.orderedActions.length === 0) return 'empty_turn';
  if (hasContradictoryDoorInstructions(brief)) return 'clarification_required';

  for (const action of brief.orderedActions) {
    if (action.actorId !== 'player') return 'unsupported_actor';
    const operation = lowRiskOperationForAction(action);
    if (!operation) return 'unsupported_operation';

    if (operation === 'preserve_evidence'
      && action.targetIds.includes('package')
      && inspectsPackageInterior(action)) {
      return 'observation_scope_not_low_risk';
    }
    if (operation === 'inspect') {
      const targetIds = effectiveInspectTargetIds(action);
      if (targetIds.length === 0) return 'unsupported_target';
      const invalid = targetIds.some((targetId) => targetId !== 'room' && !state.room[targetId]?.visible);
      if (invalid) return 'unsupported_target';
    }
    if (operation === 'preserve_evidence') {
      if (action.targetIds.length === 0 || action.targetIds.some((targetId) => !state.room[targetId]?.visible)) {
        return 'unsupported_target';
      }
    }
    if (operation === 'communicate') {
      const communication = brief.communications.find((candidate) => (
        candidate.actionId === action.actionId
      ));
      if (communication?.situatedAudience) {
        const anchors = communication.situatedAudience.anchorEntityIds;
        if (
          action.targetIds.length !== anchors.length
          || anchors.some((anchorId) => (
            !action.targetIds.includes(anchorId)
            || (anchorId !== 'room' && anchorId !== 'player' && !state.room[anchorId]?.visible)
          ))
        ) return 'unsupported_target';
      } else if (communication) {
        if (
          action.targetIds.length !== communication.recipientIds.length
          || communication.recipientIds.some((recipientId) => !action.targetIds.includes(recipientId))
        ) return 'unsupported_target';
      } else if (action.targetIds.length !== 1) {
        return 'unsupported_target';
      }
    }
    if (operation === 'open_door') {
      if (action.targetIds.length !== 1 || !['front_door', 'window'].includes(action.targetIds[0])) {
        return 'unsupported_target';
      }
    }
    if (operation === 'call_police' || operation === 'verify_identity') {
      if (action.targetIds.length !== 1 || !['police', 'police_dispatch'].includes(action.targetIds[0])) {
        return 'unsupported_target';
      }
    }
    if (operation === 'secure_entry') {
      if (!action.targetIds.includes('front_door')) return 'unsupported_target';
      if (action.targetIds.some((targetId) => (
        targetId !== 'front_door'
        && (!['chair', 'luggage', 'suitcase'].includes(targetId) || !state.room[targetId]?.visible)
      ))) {
        return 'unsupported_target';
      }
    }
    if (operation === 'pick_up') {
      if (action.targetIds.length !== 1 || !ORDINARY_ITEM_IDS.has(action.targetIds[0]) || !state.room[action.targetIds[0]]) {
        return 'unsupported_target';
      }
    }
    if (operation === 'use_item') {
      if (action.targetIds.length !== 1 || !['phone_charger', 'tape'].includes(action.targetIds[0])) return 'unsupported_target';
    }
    if (operation === 'act') {
      const keyChoice = keyChoiceForAction(state, action);
      if (!keyChoice && hasUnsupportedGenericStateTransition(action)) {
        return 'unsupported_state_transition';
      }
      if (
        !keyChoice
        && (
          action.targetIds.length === 0
          || action.targetIds.some((targetId) => (
            !['room', 'player', 'self'].includes(targetId)
            && !state.room[targetId]?.visible
          ))
        )
      ) {
        return 'unsupported_target';
      }
      if (!keyChoice && !aiOutcomeForAction(aiPlayerOutcomes, action)) {
        return 'ai_outcome_required';
      }
    }
    if (
      operation === 'wait'
      && action.targetIds.length > 0
      && !action.targetIds.every((id) => ['room', 'player', 'self'].includes(id))
    ) {
      return 'unsupported_target';
    }
  }
  return undefined;
}

function crossesLegacyHighRiskBoundary(state: GameState, brief: TurnBrief): boolean {
  if (state.ending || state.combatTriggered || state.policePhase !== 'not_contacted') return true;
  const timePassed = estimateLowRiskTurnMinutes(state, brief);
  if (state.minute + timePassed >= DEADLINE_MINUTE - 10) return true;

  const contactsLinYue = brief.orderedActions.some((action) => (
    lowRiskOperationForAction(action) === 'communicate'
    && action.targetIds.some((targetId) => targetId === 'lin_yue' || targetId === 'linyue')
  ));
  if (!contactsLinYue && (state.linYuePhase === 'worried' || state.linYuePhase === 'coming_to_apartment')) {
    return true;
  }

  return false;
}

function keyChoiceForAction(
  state: GameState,
  action: TurnBrief['orderedActions'][number],
): 'leave' | 'surrender' | undefined {
  if (state.route === 'leave') return undefined;
  const choice = simplifiedRouteChoiceForAction(action);
  if (choice === 'surrender') return choice;
  if (state.route && state.route !== 'undecided') return undefined;
  if (state.minute < 23 * 60 + 35) return undefined;
  return choice;
}

function isLocalVoiceCommunication(
  action: TurnBrief['orderedActions'][number],
  communication?: TurnBrief['communications'][number],
) {
  const recipientIds = new Set([
    ...action.targetIds,
    ...(communication?.recipientIds ?? []),
  ]);
  const hasRemoteRecipient = [...recipientIds].some((id) => (
    ['lin_yue', 'linyue', 'police', 'police_dispatch', 'real_police', 'fake_police', 'external_assistant', 'social_feed', 'web_search'].includes(id)
  ));
  // A channel label cannot make a remote person physically present at the door.
  if (hasRemoteRecipient) return false;
  if (communication?.situatedAudience || communication?.channel === 'local_voice') return true;
  const text = `${communication?.channel ?? ''} ${communication?.contentSummary ?? ''} ${action.originalSpan.text} ${action.method ?? ''}`;
  return /门外|门口|隔门|大声|质问|喊道/.test(text);
}

function buildActionPlan(brief: TurnBrief): ActionPlan {
  const communicationByActionId = new Map(
    brief.communications.map((communication) => [communication.actionId, communication]),
  );
  const actions = brief.orderedActions.map((action) => {
    const operation = lowRiskOperationForAction(action)!;
    const targetIds = operation === 'inspect' ? effectiveInspectTargetIds(action) : action.targetIds;
    const communication = communicationByActionId.get(action.actionId);
    return {
      id: action.actionId,
      raw: action.originalSpan.text,
      intent: operation,
      target: canonicalActionTarget(targetIds),
      method: [action.scope, action.method].filter(Boolean).join(' / ') || undefined,
      confidence: 1,
      timeCost: 1,
      noise: 0,
      risk: 'low' as const,
      contactChannel: operation === 'communicate'
        ? isLocalVoiceCommunication(action, communication) ? 'doorstep' as const : 'phone' as const
        : undefined,
      itemKind: operation === 'pick_up' ? 'utility' as const : undefined,
      communication: communication
          ? {
            content: communication.contentSummary,
            attachmentIds: [...communication.attachmentHandleIds],
            channel: communication.channel,
          }
        : undefined,
    };
  });
  return {
    id: `plan.low-risk.${brief.turnId}`,
    raw: brief.orderedActions.map((action) => action.originalSpan.text).join(' then '),
    summary: actions.map((action) => `${action.intent}:${action.target}`).join(', '),
    actions,
    confidence: 1,
    warnings: [],
  };
}

function applyLowRiskAction(input: {
  state: GameState;
  action: TurnBrief['orderedActions'][number];
  operation: LowRiskOperation;
  communication?: TurnBrief['communications'][number];
  eventId: string;
  causalParentIds: string[];
  envelope: TurnEnvelope;
  aiOutcome?: ProposedEvent;
  terminalInterruption?: ProposedEvent;
  attachmentAssetIds: string[];
}): AppliedLowRiskAction {
  const { state, action, operation } = input;
  const targetIds = operation === 'inspect' ? effectiveInspectTargetIds(action) : action.targetIds;
  if (input.terminalInterruption) {
    const interruptedTargetIds = targetIds.length > 0 ? targetIds : ['player'];
    return makeAppliedEvent({
      eventId: input.eventId,
      eventType: 'player_action_interrupted',
      kind: 'action',
      sourceActionIds: [action.actionId],
      actorId: 'player',
      operation,
      targetIds: interruptedTargetIds,
      status: 'blocked',
      subject: canonicalActionTarget(interruptedTargetIds),
      summary: input.terminalInterruption.summary,
      facts: [`action_interrupted:${action.actionId}`],
      causalParentIds: [
        ...input.causalParentIds,
        ...input.terminalInterruption.causalParentIds,
      ],
      envelope: input.envelope,
      createdAt: { run: state.run, minute: state.minute },
      ruleKind: 'action',
      evidenceRefs: [...input.terminalInterruption.evidenceRefs],
    });
  }
  let eventType = 'low_risk_action_confirmed';
  let subject = canonicalActionTarget(targetIds);
  let summary = '行动已经确认。';
  let facts: string[] = [`action_confirmed:${action.actionId}`];
  let status: ProposedEvent['status'] = 'completed';
  let ruleKind: RuleEvent['kind'] = 'action';
  let eventKind: ProposedEvent['kind'] = 'action';
  let presentationChannel: RuleEvent['channel'] = 'room';
  let payload: Record<string, unknown> | undefined;
  let additionalAssertions: Array<Omit<ProposedEvent['assertions'][number], 'id'>> = [];
  let evidenceRefs: string[] = [];

  const keyChoice = keyChoiceForAction(state, action);
  if (keyChoice) {
    status = 'completed';
    eventType = `route_${keyChoice}_selected`;
    summary = keyChoice === 'leave'
      ? '你带上包裹或照片，离开503，前往一楼公共区域。'
      : '你把包裹交给陈怀民。';
    facts = [`route:${keyChoice}`];
  } else if (operation === 'act') {
    const resourceFailure = genericResourceFailure(state, action);
    const aiOutcome = input.aiOutcome!;
    status = resourceFailure ? 'failed' : aiOutcome.status;
    eventType = status === 'completed' ? 'player_action_completed' : 'player_action_failed';
    summary = resourceFailure ?? aiOutcome.summary;
    facts = [
      `action_adjudicated:${action.actionId}`,
      `fact.player.open_action.${status === 'completed' ? 'valid' : 'invalid'}`,
    ];
  } else if (operation === 'inspect') {
    for (const targetId of targetIds) {
      if (targetId !== 'room') state.room[targetId].inspected = true;
    }
    const packageContentsRevealed = targetIds.includes('package')
      && inspectsPackageInterior(action);
    const packageAlreadyOpened = state.room.package.state.opened === true;
    if (packageContentsRevealed && !packageAlreadyOpened) {
      state.room.package.state.opened = true;
      for (const childId of PACKAGE_CHILD_IDS) state.room[childId].visible = true;
      if (state.world?.objects.package) state.world.objects.package.flags.opened = true;
      if (state.evidencePhase === 'package_unnoticed' || state.evidencePhase === 'package_seen') {
        state.evidencePhase = 'package_opened';
      }
      eventType = 'package_opened';
      ruleKind = 'clue';
      summary = '你打开并检查了包裹。面单上的收件人是李汶涛，旧笔记本夹层里藏着房号、金额和交接时间，其中“503，23:47”被圈了两次。获得线索：包裹里的账页。';
      facts = [
        'inspected:package',
        'fact.package.exterior.label_ambiguous',
        'fact.package.interior.opened',
        'fact.package.interior.contents_revealed',
        'fact.package.interior.old_book_visible',
        'fact.package.interior.medicine_blister_visible',
        'fact.package.interior.numeric_note_visible',
      ];
    } else if (packageContentsRevealed) {
      eventType = 'package_reinspected';
      summary = '你已经知道包裹里的内容：旧笔记本夹层里的账页和圈出的23:47。除此之外，没有发现其他物品或新的线索。';
      facts = [
        'inspected:package',
        'fact.package.interior.already_known',
        'fact.package.interior.no_other_contents',
      ];
    } else {
      eventType = targetIds.some(isPackageChildId) ? 'package_item_inspected' : 'inspection_completed';
      const outcomes = targetIds.map((targetId) => inspectionOutcome(state, targetId));
      summary = outcomes.map((outcome) => outcome.summary).join(' ');
      facts = outcomes.flatMap((outcome) => outcome.facts);
    }
  } else if (operation === 'preserve_evidence') {
    if (!state.phoneFunctional) {
      eventType = 'photograph_failed';
      status = 'failed';
      summary = `手机当前无法使用，没能拍下${actionTargetLabel(subject)}。`;
      facts = ['photograph_failed:phone_unavailable'];
    } else {
      for (const targetId of action.targetIds) state.room[targetId].state.photographed = true;
      eventType = subject === 'package' ? 'package_photographed' : 'object_photographed';
      summary = `你拍下了${actionTargetLabel(subject)}当前可见的外观，照片已保存在手机中。`;
      facts = action.targetIds.flatMap((targetId) => [
        `photographed:${targetId}`,
        `fact.${targetId}.exterior.photo_captured`,
      ]);
      const producedAssets = action.outputHandleIds.map((assetId) => createProducedAsset({
        id: assetId,
        kind: 'image',
        label: `${action.targetIds.map(actionTargetLabel).join('、')}照片`,
        ownerId: 'player',
        location: 'player.phone',
        aliases: [
          `${action.targetIds.map(actionTargetLabel).join('、')}照片`,
          ...action.targetIds.map((targetId) => `${targetId} photo`),
        ],
        sourceEntityIds: [...action.targetIds],
        createdAt: { run: state.run, minute: state.minute },
        createdByActionId: action.actionId,
        createdByEventId: input.eventId,
      }));
      for (const asset of producedAssets) state.assets[asset.id] = asset;
      facts.push(...producedAssets.map((asset) => `asset_created:${asset.id}`));
      evidenceRefs = producedAssets.map((asset) => asset.id);
      payload = { createdAssets: producedAssets.map(assetEventPayload) };
      additionalAssertions = producedAssets.flatMap((asset) => [
        {
          subject: asset.id,
          predicate: 'kind',
          value: asset.kind,
          visibleTo: ['player'],
        },
        ...asset.sourceEntityIds.map((sourceEntityId) => ({
          subject: asset.id,
          predicate: 'source_entity',
          value: sourceEntityId,
          visibleTo: ['player'],
        })),
      ]);
    }
  } else if (operation === 'record') {
    if (!state.phoneFunctional) {
      eventType = 'recording_failed';
      status = 'failed';
      summary = '手机当前无法使用，没能开始录音。';
      facts = ['recording_failed:phone_unavailable'];
    } else {
      state.room.phone.state.recording = true;
      eventType = 'recording_started';
      subject = 'phone';
      summary = '你把手机放在门边不易被碰到的地方，录音红点亮了起来。';
      facts = ['fact.phone.recording.started'];
    }
  } else if (operation === 'communicate') {
    ruleKind = 'message';
    if (input.communication?.situatedAudience) {
      const audience = input.communication.situatedAudience;
      const anchorLabel = audience.anchorEntityIds.map(actionTargetLabel).join('、');
      presentationChannel = 'doorstep';
      eventType = 'communication_emitted';
      subject = canonicalActionTarget(audience.anchorEntityIds);
      summary = `你朝着${anchorLabel}附近开口，表达了这层意思：${input.communication.contentSummary}`;
      facts = [
        `communication_emitted:${input.communication.channel}`,
        ...audience.anchorEntityIds.map((anchorId) => `communication_anchor:${anchorId}`),
      ];
    } else if (isLocalVoiceCommunication(action, input.communication)) {
      presentationChannel = 'doorstep';
      eventKind = 'information_transfer';
      eventType = 'communication_emitted';
      summary = `你隔着入户门对${actionTargetLabel(subject)}说：${input.communication?.contentSummary ?? action.originalSpan.text}`;
      facts = [
        'communication_emitted:local_voice',
        `communication_recipient:${subject}`,
      ];
      payload = { contactChannel: 'doorstep' };
    } else if (state.phoneFunctional) {
      presentationChannel = 'phone';
      eventKind = 'information_transfer';
      const deliveredAssets = [...new Set(input.attachmentAssetIds)]
        .map((assetId) => state.assets[assetId])
        .filter((asset) => (
          asset
          && (asset.ownerId === 'player' || asset.accessibleToActorIds.includes('player'))
        ));
      for (const asset of deliveredAssets) {
        state.assets[asset.id] = grantAssetAccess(asset, subject);
      }
      eventType = deliveredAssets.length > 0 ? 'asset_transferred' : 'message_delivered';
      summary = deliveredAssets.length > 0
        ? `你已将${deliveredAssets.map((asset) => asset.label).join('、')}和消息发送给${actionTargetLabel(subject)}。`
        : `你已将消息发送给${actionTargetLabel(subject)}。`;
      facts = [
        `message_delivered:${subject}`,
        ...deliveredAssets.map((asset) => `asset_transferred:${asset.id}:${subject}`),
      ];
      evidenceRefs = deliveredAssets.map((asset) => asset.id);
      payload = deliveredAssets.length > 0
        ? { deliveredAssets: deliveredAssets.map(assetEventPayload) }
        : undefined;
      additionalAssertions = deliveredAssets.flatMap((asset) => [
        {
          subject,
          predicate: 'asset_received',
          value: asset.id,
          visibleTo: ['player', subject],
        },
        {
          subject: asset.id,
          predicate: 'kind',
          value: asset.kind,
          visibleTo: ['player', subject],
        },
        ...asset.sourceEntityIds.map((sourceEntityId) => ({
          subject: asset.id,
          predicate: 'source_entity',
          value: sourceEntityId,
          visibleTo: ['player', subject],
        })),
      ]);
    } else {
      eventKind = 'information_transfer';
      eventType = 'message_delivery_failed';
      status = 'failed';
      summary = `手机当前无法使用，发给${actionTargetLabel(subject)}的消息未能送达。`;
      facts = [`message_delivery_failed:${subject}`];
    }
  } else if (operation === 'open_door') {
    if (subject === 'window') {
      state.room.window.state.opened = true;
      state.room.window.state.locked = false;
      eventType = 'window_opened';
      summary = '你打开了窗户。';
      facts = ['window:opened'];
    } else {
      state.room.front_door.state.opened = true;
      state.room.front_door.state.locked = false;
      state.room.front_door.state.chainLocked = false;
      state.room.front_door.state.barricaded = false;
      if (state.storyFlags?.['storylet.chen.fake_police_probe'] && !state.storyFlags?.policeVerified) {
        state.policePhase = 'misled';
      }
      eventType = 'front_door_opened';
      subject = 'front_door';
      summary = '你打开了入户门。';
      facts = ['front_door:opened'];
    }
  } else if (operation === 'call_police') {
    subject = 'police_dispatch';
    eventType = 'police_called';
    presentationChannel = 'phone';
    summary = '你拨打了110，向接线员说明当前位置和门外的威胁。';
    facts = ['police_called:true'];
  } else if (operation === 'verify_identity') {
    subject = 'police_dispatch';
    eventType = 'police_identity_verified';
    presentationChannel = 'phone';
    state.storyFlags ??= {};
    state.storyFlags.policeVerified = true;
    if (state.policePhase !== 'arrived') {
      state.policePhase = 'real_police_en_route';
      state.policeEtaMinute = state.minute + 5;
    }
    summary = '你通过110核验了接警编号和门外人员身份，假警察的伪装被拆穿。';
    facts = ['police_identity_verified:true'];
  } else if (operation === 'secure_entry') {
    const barricaded = action.targetIds.some((targetId) => ['chair', 'luggage', 'suitcase'].includes(targetId));
    state.room.front_door.state.locked = true;
    state.room.front_door.state.chainLocked = true;
    state.room.front_door.state.barricaded = barricaded || state.room.front_door.state.barricaded === true;
    if (state.room.chair?.state) {
      state.room.chair.state.movedToDoor = action.targetIds.includes('chair') || state.room.chair.state.movedToDoor === true;
    }
    eventType = 'front_door_secured';
    subject = 'front_door';
    summary = barricaded ? '你锁好门锁、扣上门链，并用椅子抵住了入户门。' : '你锁好门锁并扣上了入户门的门链。';
    facts = ['front_door:locked', 'front_door:chain_locked', ...(barricaded ? ['front_door:barricaded'] : [])];
  } else if (operation === 'pick_up') {
    const itemId = action.targetIds[0];
    state.playerHolding = itemId;
    const assetId = `asset.physical.${itemId}`;
    state.assets[assetId] = createProducedAsset({
      id: assetId,
      kind: 'physical',
      label: actionTargetLabel(itemId),
      ownerId: 'player',
      location: 'player',
      aliases: [actionTargetLabel(itemId), itemId],
      sourceEntityIds: [itemId],
      createdAt: { run: state.run, minute: state.minute },
      createdByActionId: action.actionId,
      createdByEventId: input.eventId,
    });
    eventType = 'item_picked_up';
    subject = itemId;
    summary = `你拿起了${actionTargetLabel(itemId)}。`;
    facts = [`item_picked_up:${itemId}`];
  } else if (operation === 'use_item') {
    const itemId = action.targetIds[0];
    subject = itemId;
    if (state.playerHolding !== itemId) {
      eventType = 'item_use_failed';
      status = 'failed';
      summary = `你没有拿着${actionTargetLabel(itemId)}，因此无法使用它。`;
      facts = [`item_use_failed:not_held:${itemId}`];
    } else if (itemId === 'phone_charger') {
      state.phoneBattery = Math.min(100, state.phoneBattery + 30);
      state.phoneFunctional = state.phoneBattery > 0;
      state.room.phone_charger.state.pluggedIn = true;
      eventType = 'item_used';
      summary = '你接上了手机充电器，手机开始充电。';
      facts = ['phone_charger:plugged_in'];
    } else {
      state.room.front_door.state.barricaded = true;
      eventType = 'item_used';
      summary = '你用胶带进一步加固了入户门。';
      facts = ['front_door:tape_reinforced'];
    }
  } else {
    eventType = 'player_waited';
    subject = 'player';
    summary = '你保持安静，继续关注周围。';
    facts = ['player:waited'];
  }

  return makeAppliedEvent({
    eventId: input.eventId,
    eventType,
    kind: eventKind,
    sourceActionIds: [action.actionId],
    actorId: 'player',
    operation,
    targetIds: targetIds.length > 0 ? targetIds : [subject],
    status,
    subject,
    summary,
    facts,
    causalParentIds: input.causalParentIds,
    envelope: input.envelope,
    createdAt: { run: state.run, minute: state.minute },
    ruleKind,
    payload,
    additionalAssertions,
    evidenceRefs,
    channel: presentationChannel,
  });
}

function inspectionOutcome(
  state: GameState,
  targetId: string,
): { summary: string; facts: string[] } {
  const baseFacts = [`inspected:${targetId}`];
  if (targetId === 'bed') {
    state.room.bed.state.checkedUnder = true;
    return {
      summary: '你俯身检查了床底，确认下面没有藏人，也没有发现可疑物品或新的线索。',
      facts: [...baseFacts, 'fact.bed.under.checked', 'fact.bed.under.no_anomaly'],
    };
  }
  if (targetId === 'closet') {
    state.room.closet.state.checked = true;
    return {
      summary: '你逐层检查了衣柜，确认里面没有藏人，也没有发现可疑物品或新的线索。',
      facts: [...baseFacts, 'fact.closet.interior.checked', 'fact.closet.interior.no_anomaly'],
    };
  }
  if (targetId === 'bathroom') {
    state.room.bathroom.state.waterTankChecked = true;
    return {
      summary: '你检查了卫生间和水箱，里面没有藏人，也没有发现可疑物品或新的线索。',
      facts: [...baseFacts, 'fact.bathroom.water_tank.checked', 'fact.bathroom.water_tank.no_anomaly'],
    };
  }
  if (targetId === 'window') {
    state.room.window.state.checked = true;
    const locked = state.room.window.state.locked === true;
    return {
      summary: `你检查了窗户，确认窗锁${locked ? '已经扣好' : '没有扣上'}；窗边没有发现其他异常或新的线索。`,
      facts: [
        ...baseFacts,
        'fact.window.lock.checked',
        `fact.window.lock.${locked ? 'locked' : 'unlocked'}`,
        'fact.window.no_new_clue',
      ],
    };
  }
  if (targetId === 'front_door') {
    const locked = state.room.front_door.state.locked === true;
    const chained = state.room.front_door.state.chainLocked === true;
    state.room.front_door.state.scratched = true;
    return {
      summary: `你检查了入户门，门锁${locked ? '已经锁好' : '尚未反锁'}，门链${chained ? '已经扣上' : '还没有扣上'}。锁芯周围有几道新划痕，边缘还亮着金属色，说明有人最近尝试过进入。`,
      facts: [
        ...baseFacts,
        'fact.front_door.lock.checked',
        `fact.front_door.lock.${locked ? 'locked' : 'unlocked'}`,
        `fact.front_door.chain.${chained ? 'secured' : 'open'}`,
        'fact.front_door.scratches.fresh',
      ],
    };
  }
  if (targetId === 'package') {
    const labelAlreadyKnown = state.clues.some((clue) => clue.id === 'wrong_package');
    if (labelAlreadyKnown) {
      return {
        summary: '你再次核对了包裹面单，收件人仍是李汶涛，与之前看到的信息一致，没有新的发现。',
        facts: [...baseFacts, 'fact.package.exterior.already_known'],
      };
    }
    return {
      summary: '你检查了包裹面单，收件人写着李汶涛，房间号仍是503；包裹仍保持封闭，内部物品尚未确认。',
      facts: [...baseFacts, 'fact.package.exterior.observed', 'fact.package.exterior.label_ambiguous'],
    };
  }
  if (targetId === 'package_old_book') {
    state.room.package_old_book.state.detailsChecked = true;
    return {
      summary: '你逐页翻看旧笔记本，确认书页中部的夹层曾经藏过东西；除了已经发现的账页，没有其他遗留物品。',
      facts: [
        ...baseFacts,
        'fact.package_old_book.details.checked',
        'fact.package_old_book.compartment.hollow',
        'fact.package_old_book.compartment.ledger_found',
        'fact.package_old_book.no_new_clue',
      ],
    };
  }
  if (targetId === 'package_medicine_blister') {
    state.room.package_medicine_blister.state.detailsChecked = true;
    return {
      summary: '你展开手写账页，上面记录着房号、金额和交接时间，多笔记录都指向陈怀民负责的出租房。',
      facts: [
        ...baseFacts,
        'fact.package_medicine_blister.details.checked',
        'fact.package_medicine_blister.ledger.rooms_and_amounts',
        'fact.package_medicine_blister.no_new_clue',
      ],
    };
  }
  if (targetId === 'package_numeric_note') {
    state.room.package_numeric_note.state.detailsChecked = true;
    return {
      summary: '你摊开那张纸条，“503，23:47”被圈了两次，旁边还有一行小字：“货必须到。”',
      facts: [
        ...baseFacts,
        'fact.package_numeric_note.details.checked',
        'fact.package_numeric_note.deadline.circled',
        'fact.package_numeric_note.no_new_clue',
      ],
    };
  }
  return {
    summary: `你检查了${actionTargetLabel(targetId)}，暂时没有发现异常或新的线索。`,
    facts: [...baseFacts, `fact.${targetId}.observed`, `fact.${targetId}.no_anomaly`],
  };
}

function inspectsPackageInterior(action: TurnBrief['orderedActions'][number]): boolean {
  const text = [action.scope, action.method, action.originalSpan.text]
    .filter(Boolean)
    .join(' ');
  if (/^(?:打开|拆开|翻开)$/.test(text.trim()) && action.targetIds.includes('package')) return true;
  return text
    .split(/[，。；]|然后|随后|接着/)
    .some((clause) => (
      PACKAGE_INTERIOR_SCOPE.test(clause)
      && /包裹|纸箱|箱子|旧书|药板|账页|内部|里面|内容/i.test(clause)
    ));
}

function aiOutcomeForAction(
  outcomes: ProposedEvent[],
  action: TurnBrief['orderedActions'][number],
): ProposedEvent | undefined {
  return outcomes.find((outcome) => (
    outcome.actorId === 'player'
    && outcome.operation === 'act'
    && outcome.status !== 'attempted'
    && outcome.sourceActionIds.includes(action.actionId)
    && (
      action.targetIds.length === 0
      || outcome.targetIds.some((targetId) => action.targetIds.includes(targetId))
    )
    && (outcome.visibility.includes('player') || outcome.visibility.includes('public'))
    && isChineseDisplayText(outcome.summary)
  ));
}

function terminalInterruptionForAction(
  outcomes: ProposedEvent[],
  action: TurnBrief['orderedActions'][number],
): ProposedEvent | undefined {
  const eventById = new Map(outcomes.map((outcome) => [outcome.id, outcome]));
  return outcomes.find((outcome) => (
    outcome.actorId === 'player'
    && outcome.status === 'blocked'
    && outcome.sourceActionIds.includes(action.actionId)
    && outcome.causalParentIds.some((parentId) => {
      const parent = eventById.get(parentId);
      return parent ? isActionTerminatingEvent(parent) : false;
    })
  ));
}

function genericResourceFailure(
  state: GameState,
  action: TurnBrief['orderedActions'][number],
): string | undefined {
  if (!action.targetIds.includes('phone')) return undefined;
  if (state.phoneBattery <= 0) {
    return '手机已经没电，屏幕无法亮起，因此无法完成这个动作。';
  }
  return undefined;
}

function isChineseDisplayText(text: string): boolean {
  return /[\u3400-\u9fff]/.test(text) && !/[A-Za-z]/.test(text);
}

function isPackageChildId(targetId: string): targetId is PackageChildId {
  return (PACKAGE_CHILD_IDS as readonly string[]).includes(targetId);
}

function packageChildTarget(action: TurnBrief['orderedActions'][number]): PackageChildId | undefined {
  const explicitTarget = action.targetIds.find(isPackageChildId);
  if (explicitTarget) return explicitTarget;

  const text = [action.originalSpan.text, action.scope, action.method]
    .filter(Boolean)
    .join(' ');
  if (/除了|其他|别的|还有什么/.test(text)) return undefined;
  if (/旧书|旧笔记本|掏空的书|old\s*book/i.test(text)) return 'package_old_book';
  if (/账页|账本|手写记录|药板|药盒|药片|blister|medicine/i.test(text)) return 'package_medicine_blister';
  if (/23:47|数字纸条|数字.*纸|那张纸|那张便条|便条|纸条|number(?:ed|ic)?\s*note/i.test(text)) return 'package_numeric_note';
  return undefined;
}

function effectiveInspectTargetIds(action: TurnBrief['orderedActions'][number]): string[] {
  const packageChild = packageChildTarget(action);
  return packageChild ? [packageChild] : action.targetIds;
}

function assetEventPayload(asset: GameAsset) {
  return {
    id: asset.id,
    kind: asset.kind,
    label: asset.label,
    sourceActionIds: [asset.createdByActionId],
  };
}

function createTimeEvent(
  envelope: TurnEnvelope,
  run: number,
  before: number,
  after: number,
  causalParentId?: string,
): AppliedLowRiskAction {
  return makeAppliedEvent({
    eventId: `event.low-risk.${envelope.turnId}.time`,
    eventType: 'time_advanced',
    kind: 'timer',
    actorId: 'system',
    operation: 'advance_time',
    targetIds: ['clock'],
    status: 'completed',
    subject: 'clock',
    summary: `时间向前推进了${after - before}分钟。`,
    facts: [`minute:${after}`, `minutes_elapsed:${after - before}`],
    causalParentIds: causalParentId ? [causalParentId] : [],
    envelope,
    createdAt: { run, minute: after },
    ruleKind: 'state_change',
  });
}

function createBatteryEvent(
  envelope: TurnEnvelope,
  run: number,
  minute: number,
  before: number,
  after: number,
  causalParentId: string,
): AppliedLowRiskAction {
  return makeAppliedEvent({
    eventId: `event.low-risk.${envelope.turnId}.battery`,
    eventType: 'phone_battery_changed',
    kind: 'state_transition',
    actorId: 'system',
    operation: 'change_battery',
    targetIds: ['phone'],
    status: 'completed',
    subject: 'phone',
    summary: `手机电量从${before}变为${after}。`,
    facts: [`phone_battery:${after}`],
    causalParentIds: [causalParentId],
    envelope,
    createdAt: { run, minute },
    ruleKind: 'state_change',
  });
}

function makeAppliedEvent(input: {
  eventId: string;
  eventType: string;
  kind: ProposedEvent['kind'];
  sourceActionIds?: string[];
  actorId: string;
  operation: string;
  targetIds: string[];
  status: ProposedEvent['status'];
  subject: string;
  summary: string;
  facts: string[];
  causalParentIds: string[];
  envelope: TurnEnvelope;
  createdAt: { run: number; minute: number };
  ruleKind: RuleEvent['kind'];
  payload?: Record<string, unknown>;
  additionalAssertions?: Array<Omit<ProposedEvent['assertions'][number], 'id'>>;
  evidenceRefs?: string[];
  riskClass?: ProposedEvent['riskClass'];
  channel?: RuleEvent['channel'];
  npcReply?: boolean;
}): AppliedLowRiskAction {
  const baseAssertions = assertionsFromLegacyFacts(
    input.eventId,
    input.subject,
    input.facts,
    ['player'],
  );
  const additionalAssertions = (input.additionalAssertions ?? []).map((assertion, index) => ({
    id: `assertion.${input.eventId}.extra.${index}`,
    ...assertion,
  }));
  return {
    proposedEvent: {
      id: input.eventId,
      kind: input.kind,
      sourceActionIds: input.sourceActionIds ?? [],
      actorId: input.actorId,
      operation: input.operation,
      targetIds: input.targetIds,
      status: input.status,
      summary: input.summary,
      assertions: [...baseAssertions, ...additionalAssertions],
      visibility: ['player'],
      riskClass: input.riskClass ?? 'reversible',
      evidenceRefs: input.evidenceRefs ?? [],
      causalParentIds: input.causalParentIds,
    },
    domainEvent: {
      id: `domain.${input.eventId}`,
      kind: 'domain_event',
      source: 'rule',
      createdAt: input.createdAt,
      causationId: input.causalParentIds.at(-1),
      correlationId: input.envelope.turnId,
      eventType: input.eventType,
      authority: 'game',
      subject: input.subject,
      summary: input.summary,
      facts: input.facts,
      visibility: 'player',
      payload: { turnId: input.envelope.turnId, ...(input.payload ?? {}) },
    },
    ruleEvent: {
      kind: input.ruleKind,
      subject: input.subject,
      summary: input.summary,
      sensoryHints: [],
      visibility: 'player',
      channel: input.channel,
      npcReply: input.npcReply,
    },
    summary: input.summary,
  };
}

function assertionsFromLegacyFacts(
  eventId: string,
  defaultSubject: string,
  facts: string[],
  visibleTo: string[],
): ProposedEvent['assertions'] {
  return facts.map((fact, index) => {
    if (fact.startsWith('fact.')) {
      const [subject = defaultSubject, ...predicateParts] = fact.slice('fact.'.length).split('.');
      return {
        id: `assertion.${eventId}.${index}`,
        subject,
        predicate: predicateParts.join('.') || 'confirmed',
        value: true,
        visibleTo: [...visibleTo],
      };
    }
    const separator = fact.indexOf(':');
    const predicate = separator >= 0 ? fact.slice(0, separator) : fact;
    const rawValue = separator >= 0 ? fact.slice(separator + 1) : true;
    const numericValue = typeof rawValue === 'string' && rawValue.trim() !== ''
      ? Number(rawValue)
      : Number.NaN;
    return {
      id: `assertion.${eventId}.${index}`,
      subject: defaultSubject,
      predicate,
      value: Number.isFinite(numericValue) ? numericValue : rawValue,
      visibleTo: [...visibleTo],
    };
  });
}

function canonicalActionTarget(targetIds: string[]): string {
  const target = targetIds[0] ?? 'room';
  return target === 'lin_yue' ? 'linyue' : target;
}

function actionTargetLabel(targetId: string): string {
  const labels: Record<string, string> = {
    package: '包裹',
    package_old_book: '藏有账页的旧笔记本',
    package_medicine_blister: '药板和手写账页',
    package_numeric_note: '圈出23:47的纸条',
    front_door: '入户门',
    window: '窗户',
    room: '房间',
    player: '自己',
    self: '自己',
    bed: '床底',
    closet: '衣柜',
    bathroom: '卫生间',
    phone: '手机',
    phone_charger: '手机充电器',
    chair: '椅子',
    tape: '胶带',
    flashlight: '手电筒',
    hanger: '衣架',
    mirror: '镜子',
    newspaper: '旧报纸',
    belt: '皮带',
    screwdriver: '螺丝刀',
    lighter: '打火机',
    bleach: '清洁剂',
    pen_paper: '纸笔',
    linyue: '林越',
    lin_yue: '林越',
    police_dispatch: '警方接线员',
    external_assistant: '手机助手',
    social_feed: '小红书',
    web_search: '浏览器',
    chen_huaimin: '陈怀民',
  };
  return labels[targetId] ?? '当前目标';
}

function appendStoryletClueCandidates(
  storylets: SimplifiedStoryletEvent[],
  appliedEvents: AppliedLowRiskAction[],
  candidates: KnowledgeClueProjectionCandidates,
  observedAt: { run: number; minute: number },
) {
  for (const [index, storylet] of storylets.entries()) {
    if (!storylet.clue) continue;
    const proposedEvent = appliedEvents[index].proposedEvent;
    const assertion = proposedEvent.assertions.find((candidate) => (
      candidate.subject === storylet.clue!.subject
      && candidate.predicate === storylet.clue!.predicate
    ));
    if (!assertion) throw new Error(`Storylet clue assertion missing: ${storylet.id}`);
    const factId = canonicalFactIdForAssertion(proposedEvent.id, assertion.id);
    const observationId = `observation.${proposedEvent.id}.${storylet.clue.id}`;
    candidates.observations.push({
      id: observationId,
      subject: storylet.clue.subject,
      predicate: storylet.clue.predicate,
      value: true,
      scope: 'confirmed_storylet',
      visibleFactIds: [factId],
      sourceEventIds: [proposedEvent.id],
      observedAt,
    });
    candidates.clues.push({
      id: storylet.clue.id,
      claims: [factId],
      basedOnObservationIds: [observationId],
    });
  }
}

function envelopeFromBrief(brief: TurnBrief): TurnEnvelope {
  return {
    loopId: brief.loopId,
    turnId: brief.turnId,
    inputStateVersion: brief.inputStateVersion,
    deadlineAt: brief.deadlineAt,
  };
}
