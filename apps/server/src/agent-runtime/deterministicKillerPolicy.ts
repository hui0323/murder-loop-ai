import type { TurnBrief } from '@murder-loop-ai/ai-contracts';
import type { GameState } from '@murder-loop-ai/shared';
import { listStoryletsForDomain } from './gameTools';

/**
 * V0 deterministic opponent. It owns Killer/Chen storylets only and never
 * delegates its counter-strategy to the director or the narrator.
 */
export function selectKillerPolicyStorylets(state: GameState, brief: TurnBrief): string[] {
  return listStoryletsForDomain(state, brief, 'killer_policy')
    .map((storylet) => storylet.id);
}

export function selectSystemStorylets(state: GameState, brief: TurnBrief): string[] {
  return listStoryletsForDomain(state, brief, 'system')
    .map((storylet) => storylet.id);
}
