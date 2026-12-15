import { z } from 'zod';
import type { TurnBrief } from '@murder-loop-ai/ai-contracts';
import type { PreparedLowRiskTurn } from '@murder-loop-ai/game-core';
import { completeRoleWithTools } from '../ai/openaiClient';
import { createGameToolRuntime, listStoryletsForDomain } from './gameTools';
import { runToolAgent } from './runToolAgent';
import type { ToolCompletion, ToolTraceEntry } from './types';

const DirectorOutputSchema = z.object({
  selectedStoryletIds: z.array(z.string()).max(5),
  reason: z.string().max(300).optional(),
}).strict();

export interface DirectorSelection {
  selectedStoryletIds: string[];
  fallback: boolean;
  warnings: string[];
  modelCalls: number;
  traces: ToolTraceEntry[];
}

export async function selectDirectorStorylets(input: {
  prepared: PreparedLowRiskTurn;
  brief: TurnBrief;
  complete?: ToolCompletion;
  enabled?: boolean;
}): Promise<DirectorSelection> {
  const { prepared, brief } = input;
  const state = prepared.playerResult.state;
  const candidates = listStoryletsForDomain(state, brief, 'director');
  const allowed = new Set(candidates.map((candidate) => candidate.id));
  const traces: ToolTraceEntry[] = [];

  if (input.enabled === false || candidates.length === 0) {
    return {
      selectedStoryletIds: [...allowed],
      fallback: false,
      warnings: [],
      modelCalls: 0,
      traces,
    };
  }

  try {
    const result = await runToolAgent({
      role: 'director',
      instructions: [
        '你是文字悬疑游戏的非 Killer 导演。你只能从 story_list_eligible 返回的 ID 中选择剧情。',
        '你不得生成或选择任何 Killer／Chen／ending 事件，不得代演对手，不得修改状态或编写最终叙事。',
        '先查询当前允许的 storylet，选择后调用 turn_validate_candidate 干跑验证。',
        '最终只输出裸 JSON：{"selectedStoryletIds":["..."],"reason":"简短原因"}。',
        '如果没有候选，返回空数组；有候选时至少选择一个。',
      ].join('\n'),
      user: {
        input: brief.orderedActions.map((action) => action.originalSpan.text).join('；'),
        currentMinute: state.minute,
        route: state.route,
        note: '只能选择非 Killer 候选。',
      },
      context: {
        caller: 'director',
        gameSessionId: brief.loopId,
        loopId: brief.loopId,
        turnId: brief.turnId,
        stateVersion: prepared.envelope.inputStateVersion,
        traceId: `director-${brief.turnId}`,
        deadlineAt: Date.parse(brief.deadlineAt),
        remainingToolCalls: 4,
        state,
        committedProjection: { turnBrief: brief },
      },
      runtime: createGameToolRuntime(),
      complete: input.complete ?? completeRoleWithTools,
      parseOutput: (text) => DirectorOutputSchema.parse(JSON.parse(text)),
      maxModelCalls: 4,
      maxToolCalls: 4,
      temperature: 0.1,
    });
    traces.push(...result.traces);
    const selected = [...new Set(result.data.selectedStoryletIds)];
    const unknown = selected.filter((id) => !allowed.has(id));
    if (unknown.length > 0 || (allowed.size > 0 && selected.length === 0)) {
      throw new Error(`导演选择了非法或空剧情集合：${unknown.join(', ') || 'empty'}`);
    }
    return {
      selectedStoryletIds: selected,
      fallback: false,
      warnings: [],
      modelCalls: result.modelCalls,
      traces,
    };
  } catch (error) {
    return {
      selectedStoryletIds: [...allowed],
      fallback: true,
      warnings: [`Director tool agent failed; deterministic storylets used. ${error instanceof Error ? error.message : String(error)}`],
      modelCalls: 0,
      traces,
    };
  }
}
