import type { TurnBrief } from '@murder-loop-ai/ai-contracts';
import type { GameState } from '@murder-loop-ai/shared';
import { applySimplifiedStorylets, storyletDomain, type StoryletDomain, type SimplifiedStoryletEvent } from '@murder-loop-ai/game-core';
import { ToolRuntime } from './toolRuntime';
import type { ToolCallContext, ToolDefinition } from './types';

const EMPTY_OBJECT = { type: 'object', additionalProperties: false };
const STORYLET_IDS_SCHEMA = {
  type: 'object',
  properties: {
    storyletIds: {
      type: 'array',
      items: { type: 'string' },
      description: '希望提交的 storylet ID 列表。',
    },
  },
  required: ['storyletIds'],
  additionalProperties: false,
};

export function listStoryletsForDomain(
  state: GameState,
  brief: TurnBrief,
  domain: StoryletDomain,
): SimplifiedStoryletEvent[] {
  const preview = structuredClone(state);
  return applySimplifiedStorylets({ state: preview, brief })
    .filter((storylet) => storyletDomain(storylet.id) === domain);
}

export function createGameToolRuntime(): ToolRuntime {
  const definitions: ToolDefinition[] = [
    {
      name: 'player_get_visible_state',
      description: '读取玩家当前可见的有限状态，不包含 Killer 私有策略或未来剧情。',
      parameters: EMPTY_OBJECT,
      callers: ['director'],
      handler: (_args, context) => playerVisibleState(context.state),
    },
    {
      name: 'player_list_capabilities',
      description: '列出当前场景支持的基础行动与路线能力，不表示行动已经成功。',
      parameters: EMPTY_OBJECT,
      callers: ['director'],
      handler: (_args, context) => ({
        stateVersion: context.stateVersion,
        capabilities: [
          'inspect', 'preserve_evidence', 'record', 'communicate', 'secure_entry',
          'pick_up', 'use_item', 'wait', 'act',
        ],
        routeChoicesAvailable: context.state.minute >= 23 * 60 + 35,
        routes: ['fortify', 'leave', 'surrender'],
      }),
    },
    {
      name: 'world_get_snapshot',
      description: '按实体读取玩家可见状态。entityId 可选，禁止用于读取 Killer 私有计划。',
      parameters: {
        type: 'object',
        properties: { entityId: { type: 'string', description: '例如 front_door、package、phone。' } },
        additionalProperties: false,
      },
      callers: ['director'],
      handler: (args, context) => {
        const entityId = typeof args.entityId === 'string' ? args.entityId : undefined;
        if (!entityId) return playerVisibleState(context.state);
        const entity = context.state.room[entityId];
        if (!entity?.visible) return { found: false, entityId };
        return {
          found: true,
          entity,
          minute: context.state.minute,
          route: context.state.route,
          stateVersion: context.stateVersion,
        };
      },
    },
    {
      name: 'story_list_eligible',
      description: '列出当前允许导演选择的非 Killer storylet，只包含当前可执行候选，不包含 Killer 策略。',
      parameters: EMPTY_OBJECT,
      callers: ['director'],
      handler: (_args, context) => ({
        storylets: listStoryletsForDomain(context.state, currentBrief(context), 'director')
          .map(publicStorylet),
      }),
    },
    {
      name: 'turn_validate_candidate',
      description: '干跑校验导演选择的 storylet ID 是否属于当前合法集合，不修改任何状态。',
      parameters: STORYLET_IDS_SCHEMA,
      callers: ['director'],
      handler: (args, context) => {
        const requested = stringArray(args.storyletIds);
        const allowed = new Set(
          listStoryletsForDomain(context.state, currentBrief(context), 'director')
            .map((storylet) => storylet.id),
        );
        const unknown = requested.filter((id) => !allowed.has(id));
        return {
          valid: unknown.length === 0,
          unknownStoryletIds: unknown,
          allowedStoryletIds: [...allowed],
          stateVersion: context.stateVersion,
        };
      },
    },
    {
      name: 'turn_get_committed_projection',
      description: '读取 Host 已提交且当前叙事通道可见的事件投影，不能读取候选或隐藏事件。',
      parameters: EMPTY_OBJECT,
      callers: ['narrator'],
      handler: (_args, context) => context.committedProjection ?? {
        events: [],
        confirmedFacts: [],
      },
    },
    {
      name: 'narrative_get_event_detail',
      description: '按 ID 查看当前已提交投影中的单个事实，不能查询未提交或其他通道事件。',
      parameters: {
        type: 'object',
        properties: { eventId: { type: 'string' } },
        required: ['eventId'],
        additionalProperties: false,
      },
      callers: ['narrator'],
      handler: (args, context) => {
        const eventId = String(args.eventId ?? '');
        const projection = context.committedProjection as {
          confirmedFacts?: Array<Record<string, unknown>>;
        } | undefined;
        const fact = projection?.confirmedFacts?.find((candidate) => candidate.id === eventId);
        return fact ?? { found: false, eventId };
      },
    },
  ];
  return new ToolRuntime(definitions);
}

function currentBrief(context: ToolCallContext): TurnBrief {
  const brief = context.committedProjection as { turnBrief?: TurnBrief } | undefined;
  if (brief?.turnBrief) return brief.turnBrief;
  return {
    loopId: context.loopId,
    turnId: context.turnId,
    inputStateVersion: context.stateVersion,
    deadlineAt: new Date(context.deadlineAt).toISOString(),
    compilerVersion: 'tool-runtime-v0',
    schemaVersion: 'world-model-v4',
    utteranceMode: 'command',
    resolvedReferences: [],
    orderedActions: [],
    globalConstraints: [],
    scopedConstraints: [],
    communications: [],
    candidateHandles: [],
    ambiguities: [],
  };
}

function publicStorylet(storylet: SimplifiedStoryletEvent) {
  return {
    id: storylet.id,
    operation: storylet.operation,
    subject: storylet.subject,
    summary: storylet.summary,
    facts: storylet.facts,
    channel: storylet.channel ?? 'room',
    riskClass: storylet.riskClass ?? 'reversible',
  };
}

function playerVisibleState(state: GameState) {
  return {
    run: state.run,
    minute: state.minute,
    route: state.route,
    phase: state.phase,
    room: Object.fromEntries(
      Object.values(state.room)
        .filter((object) => object.visible)
        .map((object) => [object.id, object]),
    ),
    clues: state.clues,
    playerHolding: state.playerHolding,
    phoneFunctional: state.phoneFunctional,
    ending: state.ending,
    endingReason: state.endingReason,
  };
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? [...new Set(value.filter((item): item is string => typeof item === 'string'))]
    : [];
}
