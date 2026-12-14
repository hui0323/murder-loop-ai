import type { ProposedEvent, TurnBrief } from '@murder-loop-ai/ai-contracts';
import { applyStoryletsToPreparedTurn, type PreparedLowRiskTurn } from '@murder-loop-ai/game-core';
import { selectDirectorStorylets } from './directorAgent';
import { selectKillerPolicyStorylets, selectSystemStorylets } from './deterministicKillerPolicy';
import type { ToolCompletion, ToolTraceEntry } from './types';

export interface StoryletResolverInput {
  prepared: PreparedLowRiskTurn;
  brief: TurnBrief;
  aiPlayerOutcomes?: ProposedEvent[];
}

export interface StoryletRuntimeSummary {
  directorSelected: string[];
  killerSelected: string[];
  systemSelected: string[];
  directorFallback: boolean;
  modelCalls: number;
  traces: ToolTraceEntry[];
  warnings: string[];
}

export function createStoryletResolver(input: {
  complete?: ToolCompletion;
  enabled?: boolean;
} = {}) {
  return async ({ prepared, brief, aiPlayerOutcomes }: StoryletResolverInput): Promise<StoryletRuntimeSummary> => {
    const state = prepared.playerResult.state;
    const director = await selectDirectorStorylets({
      prepared,
      brief,
      complete: input.complete,
      enabled: input.enabled,
    });
    const killerSelected = selectKillerPolicyStorylets(state, brief);
    const systemSelected = selectSystemStorylets(state, brief);
    const selectedStoryletIds = new Set([
      ...director.selectedStoryletIds,
      ...killerSelected,
      ...systemSelected,
    ]);

    applyStoryletsToPreparedTurn({
      prepared,
      brief,
      aiPlayerOutcomes,
      allowedStoryletIds: selectedStoryletIds,
    });

    return {
      directorSelected: director.selectedStoryletIds,
      killerSelected,
      systemSelected,
      directorFallback: director.fallback,
      modelCalls: director.modelCalls,
      traces: director.traces,
      warnings: director.warnings,
    };
  };
}
