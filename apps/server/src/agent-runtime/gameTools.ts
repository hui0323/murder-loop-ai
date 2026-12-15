import type { TurnBrief } from '@murder-loop-ai/ai-contracts';
import type { GameState } from '@murder-loop-ai/shared';
import { applySimplifiedStorylets, evaluateSimplifiedRouteChoice, prepareLowRiskTurn, storyletDomain, type StoryletDomain, type SimplifiedStoryletEvent } from '@murder-loop-ai/game-core';
import { ToolRuntime } from './toolRuntime';
import { dialogueGetRecentContext, eventGetRecent, referenceListCandidates, worldGetEntity } from './referenceTools';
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
      description: '当需要判断玩家当前能感知哪些物品、线索、路线和手机状态时调用。只返回玩家可见状态，不包含 Killer 私有策略、未来剧情或隐藏事实；只读，不修改状态，也不能据此认定某个动作已经成功。',
      parameters: EMPTY_OBJECT,
      callers: ['director', 'semantic_compiler'],
      handler: (_args, context) => playerVisibleState(context.state),
    },
    {
      name: 'player_list_capabilities',
      description: '当导演需要选择当前可执行的基础动作，或判断 leave 路线是否开放时调用。返回能力列表和路线可用性，不表示动作已经成功；只读，不修改状态。不要用于查询具体物品状态或生成玩家输入。',
      parameters: EMPTY_OBJECT,
      callers: ['director'],
      handler: (_args, context) => ({
        stateVersion: context.stateVersion,
        capabilities: [
          'inspect', 'preserve_evidence', 'record', 'communicate', 'secure_entry',
          'pick_up', 'use_item', 'wait', 'act',
        ],
        routeChoicesAvailable: evaluateSimplifiedRouteChoice(context.state, 'leave').status === 'available',
        routes: ['fortify', 'leave', 'surrender'],
      }),
    },
    {
      name: 'world_get_snapshot',
      description: '当需要查询某个房间物品的公开状态，或获取玩家整体可见状态时调用。entityId 省略时返回整体可见状态，物品不可见时返回 found=false；只读，不返回 Killer 私有计划，不用于解析对话指代。',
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
      description: '当非 Killer 导演需要选择剧情片段时调用，返回当前规则允许选择的 storylet。只读，不包含 Killer、Chen 或 ending 事件；候选不代表已经提交，选择后还需使用 turn_validate_candidate 验证。',
      parameters: EMPTY_OBJECT,
      callers: ['director'],
      handler: (_args, context) => ({
        storylets: listStoryletsForDomain(context.state, currentBrief(context), 'director')
          .map(publicStorylet),
      }),
    },
    {
      name: 'turn_validate_candidate',
      description: '选择 storylet 后、正式应用前调用，检查所选 ID 是否都属于当前合法集合。只读，不修改状态；valid=false 时 unknownStoryletIds 列出非法 ID，不能强行提交。不要用于生成新剧情或验证玩家自然语言动作。',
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
      name: 'reference_list_candidates',
      description: '当物体、地点、人物别名或“那个箱子/门外的人”等指代不清，且选择错误可能改变状态时调用。返回有证据支持的候选及可见性，不替模型决定答案；对于“他/她/他们”等通用代词会返回 needs_dialogue_context，应继续调用 dialogue_get_recent_context。只读，不修改状态。',
      parameters: {
        type: 'object',
        properties: {
          mention: { type: 'string', description: '需要解析的原文，例如“他”或“那个箱子”。' },
          span: {
            type: 'object',
            properties: { start: { type: 'number' }, end: { type: 'number' } },
            required: ['start', 'end'],
            additionalProperties: false,
          },
        },
        required: ['mention'],
        additionalProperties: false,
      },
      callers: ['semantic_compiler'],
      handler: referenceListCandidates,
    },
    {
      name: 'dialogue_get_recent_context',
      description: '当玩家输入需要结合最近对话才能理解时调用，例如“他/她/他们”、回复对方、听从先前建议、确认承诺、继续刚才的话题或判断通信接收人。返回最近玩家可见对话及最近说话者/接收者；limit 为 1～5，默认 3。只读，不修改状态，不用于查询物品位置、NPC 位置或世界事件。只有唯一候选才能直接确定，多候选需要澄清，无候选不得编造。',
      parameters: {
        type: 'object',
        properties: {
          limit: { type: 'number', minimum: 1, maximum: 5 },
        },
        additionalProperties: false,
      },
      callers: ['semantic_compiler'],
      handler: dialogueGetRecentContext,
    },
    {
      name: 'event_get_recent',
      description: '当需要核对某人物或地点最近发生的公开事件时调用，可按 actorId、location 过滤，limit 为 1～5，默认 3。只返回玩家可见且已经发生的事件，不含隐藏事件、未来剧情或私有效果；只读。不要用于判断“他”指谁，对话指代应使用 dialogue_get_recent_context。',
      parameters: {
        type: 'object',
        properties: {
          actorId: { type: 'string' },
          location: { type: 'string' },
          limit: { type: 'number', minimum: 1, maximum: 5 },
        },
        additionalProperties: false,
      },
      callers: ['semantic_compiler'],
      handler: eventGetRecent,
    },
    {
      name: 'world_get_entity',
      description: '当需要查询指定人物或物品的公开状态、别名、最近可见位置和证据时调用。只读，不修改状态，不包含 Killer 私有计划；未找到或不可见时返回 found=false。不要用于读取最近对话或判断通信接收人。',
      parameters: {
        type: 'object',
        properties: { entityId: { type: 'string' } },
        required: ['entityId'],
        additionalProperties: false,
      },
      callers: ['semantic_compiler'],
      handler: worldGetEntity,
    },
    {
      name: 'action_plan_dry_run',
      description: '在正式执行玩家行动前，检查行动计划是否符合当前规则。工具会在状态副本上运行正式规则，返回是否接受、结构化拒绝原因和预计耗时；不会推进真实时间，不会改变真实物品、人物、路线或结局。输入必须是完整 TurnBrief，不能只传一句自然语言，也不能用于生成新剧情。',
      parameters: {
        type: 'object',
        properties: {
          brief: { type: 'object', description: '候选 TurnBrief，包含 orderedActions 和依赖关系。' },
        },
        required: ['brief'],
        additionalProperties: false,
      },
      callers: ['semantic_compiler'],
      handler: actionPlanDryRun,
    },
    {
      name: 'turn_get_committed_projection',
      description: '生成叙事前必须调用，读取 Host 已提交且当前叙事通道可见的事实。只读，不能读取候选或未提交、隐藏事件；返回内容是叙事事实边界，不得据此新增人物、物品、线索、时间或结局。',
      parameters: EMPTY_OBJECT,
      callers: ['narrator'],
      handler: (_args, context) => context.committedProjection ?? {
        events: [],
        confirmedFacts: [],
      },
    },
    {
      name: 'narrative_get_event_detail',
      description: '当叙事需要核对某个已提交事实的细节时调用，eventId 必须来自 turn_get_committed_projection 返回的内容。只读，不能查询未提交或其他通道事件；找不到时返回 found=false，不得自行猜测。',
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

function actionPlanDryRun(args: Record<string, unknown>, context: ToolCallContext) {
  const brief = args.brief as TurnBrief | undefined;
  if (!brief || !Array.isArray(brief.orderedActions)) {
    return {
      ok: false,
      issues: [{ code: 'invalid_brief', message: '必须提供包含 orderedActions 的候选 TurnBrief。' }],
      stateVersion: context.stateVersion,
    };
  }
  const result = prepareLowRiskTurn({
    state: structuredClone(context.state),
    brief,
    allowHighRiskContinuation: true,
    deferStorylets: true,
  });
  if (result.status === 'not_eligible') {
    return {
      ok: false,
      issues: [{
        code: result.reason,
        message: dryRunMessage(result.reason),
      }],
      stateVersion: context.stateVersion,
    };
  }
  return {
    ok: true,
    plan: result.plan,
    timePassed: result.playerResult.timePassed,
    ending: result.playerResult.state.ending,
    stateVersion: context.stateVersion,
  };
}

function dryRunMessage(reason: string): string {
  const messages: Record<string, string> = {
    unsupported_target: '目标在当前状态或前置动作完成后仍不可见、不可用，请检查目标和依赖。',
    clarification_required: '当前输入仍有未消除的歧义，请提供明确目标或补充上下文。',
    unsupported_state_transition: '动作不能被当前规则安全执行，请改变操作方式或目标。',
    ai_outcome_required: '该开放动作需要玩家行动裁决结果，不能仅凭叙述声明成功。',
    unsupported_operation: '当前操作类型不受支持，请使用已注册的基础动作。',
    unsupported_actor: '当前动作只能由玩家发起。',
    high_risk_boundary: '当前动作需要额外的高风险裁决，不能按普通行动直接提交。',
  };
  return messages[reason] ?? `动作计划未通过规则校验：${reason}`;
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
