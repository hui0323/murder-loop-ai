import type { ProposalDomain } from '@murder-loop-ai/ai-contracts';

export interface CanonicalStoryMaterial {
  id: string;
  kind: 'canonical_beat' | 'phase_goal';
  phaseGoal: string;
  eligibilityRules: string[];
  allowedDomains: ProposalDomain[];
  forbiddenClaims: string[];
}

/** Authored possibilities for the simplified three-loop vertical slice. */
export const CANONICAL_STORY_MATERIAL: CanonicalStoryMaterial[] = [
  {
    id: 'material.package_identity_and_ledger',
    kind: 'canonical_beat',
    phaseGoal: 'The package belongs to Li Wentao and contains handwritten ledger pages tied to room 503 and the 23:47 handoff.',
    eligibilityRules: [
      'The player performs an exterior or interior package inspection.',
      'Interior contents are revealed only by an explicit open or interior inspection.',
    ],
    allowedDomains: ['player', 'clue'],
    forbiddenClaims: [
      'Do not introduce medicine, drugs, a USB drive, room 403, Zhao Hongyuan, or a police insider.',
      'Do not reveal ledger pages during an exterior-only inspection.',
    ],
  },
  {
    id: 'material.door_scratch',
    kind: 'canonical_beat',
    phaseGoal: 'A physical door inspection can reveal fresh scratches and a previous entry attempt.',
    eligibilityRules: ['A completed inspection targets front_door.'],
    allowedDomains: ['player', 'clue'],
    forbiddenClaims: ['Do not turn scratches into a confirmed current break-in or an additional person.'],
  },
  {
    id: 'material.linyue_warning',
    kind: 'canonical_beat',
    phaseGoal: 'From the second loop onward, Lin Yue can share Li Wentao’s warning not to give the package to Chen Huaimin.',
    eligibilityRules: [
      'run >= 2',
      'The player explicitly asks Lin Yue about the retracted message, Li Wentao, or the warning.',
    ],
    allowedDomains: ['npc', 'clue'],
    forbiddenClaims: [
      'Do not answer before the second loop.',
      'Do not imply Lin Yue knows the ledger contents or any unshared player action.',
    ],
  },
  {
    id: 'material.safe_external_assist',
    kind: 'phase_goal',
    phaseGoal: 'Lin Yue can preserve evidence and call police from downstairs only when the player explicitly tells him not to come upstairs.',
    eligibilityRules: [
      'A message to Lin Yue is confirmed.',
      'The message asks him to stay downstairs or in a safe position and to call police.',
    ],
    allowedDomains: ['npc'],
    forbiddenClaims: ['Receiving a photograph alone does not prove that Lin Yue has called police.'],
  },
  {
    id: 'material.handoff_recording',
    kind: 'canonical_beat',
    phaseGoal: 'At 23:47, a recording phone can preserve Chen Huaimin and an accomplice discussing the failed package handoff.',
    eligibilityRules: [
      'run >= 2',
      'world.minute >= 1427',
      'The phone is functional and recording was confirmed before the deadline.',
      'The package was not surrendered.',
    ],
    allowedDomains: ['world', 'killer', 'clue'],
    forbiddenClaims: [
      'Do not create a recording when recording was never started.',
      'Do not add people, dialogue, injuries, arrests, or deaths beyond the confirmed handoff event.',
    ],
  },
  {
    id: 'material.simplified_endings',
    kind: 'phase_goal',
    phaseGoal: 'Resolve escape, evidence survival, or complete truth from confirmed state; death requires a telegraphed physical entry path and is never mandatory in the first loop.',
    eligibilityRules: [
      'world.minute >= 1427',
      'Complete truth requires externalized package evidence, Li Wentao’s warning, and the handoff recording.',
    ],
    allowedDomains: ['world'],
    forbiddenClaims: [
      'Passive battery drain is disabled; phone failure requires an explicit confirmed event.',
      'Narration cannot choose a different ending from the deterministic storylet result.',
    ],
  },
];

export function canonicalStoryMaterial(): CanonicalStoryMaterial[] {
  return CANONICAL_STORY_MATERIAL.map((material) => ({
    ...material,
    eligibilityRules: [...material.eligibilityRules],
    allowedDomains: [...material.allowedDomains],
    forbiddenClaims: [...material.forbiddenClaims],
  }));
}
