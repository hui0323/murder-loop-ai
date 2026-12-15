import { clueBook } from '@murder-loop-ai/content';
import { createInitialGameState, normalizeLoopMemory } from '@murder-loop-ai/game-core';
import type { GameState } from '@murder-loop-ai/shared';

const PACKAGE_CHILD_IDS = [
  'package_old_book',
  'package_medicine_blister',
  'package_numeric_note',
] as const;

export function coerceClues(rawClues: unknown, fallback: GameState): GameState['clues'] {
  if (!Array.isArray(rawClues)) return fallback.clues;
  return rawClues.flatMap((clue, index) => {
    if (typeof clue === 'object' && clue !== null && 'id' in clue && 'title' in clue && 'detail' in clue) {
      return [{
        ...(clue as GameState['clues'][number]),
        discoveredAt: (clue as GameState['clues'][number]).discoveredAt ?? { run: fallback.run, minute: fallback.minute },
        isPersistent: (clue as GameState['clues'][number]).isPersistent ?? true,
        source: (clue as GameState['clues'][number]).source ?? 'ai_generated',
        weight: (clue as GameState['clues'][number]).weight ?? 6,
      }];
    }

    if (typeof clue !== 'string') return [];
    const template = clueBook[clue];
    if (template) {
      return [{
        ...template,
        discoveredAt: { run: fallback.run, minute: fallback.minute },
      }];
    }

    return [{
      id: normalizeDynamicClueId(clue || `legacy_clue_${index}`),
      title: clue || `旧线索 ${index + 1}`,
      detail: '这是旧版本存档中的线索，已自动转为文字情报。',
      source: 'ai_generated' as const,
      weight: 4,
      discoveredAt: { run: fallback.run, minute: fallback.minute },
      isPersistent: true,
    }];
  });
}

export function coerceGameState(rawState: unknown): GameState {
  const fallback = createInitialGameState();
  if (!rawState || typeof rawState !== 'object') return fallback;

  const raw = rawState as Partial<GameState>;
  const state: GameState = {
    ...fallback,
    ...raw,
    player: {
      ...fallback.player,
      ...(raw.player ?? {}),
    },
    room: coerceRoom(raw.room, fallback.room),
    killerKnowledge: {
      ...fallback.killerKnowledge,
      ...(raw.killerKnowledge ?? {}),
    },
    memory: normalizeLoopMemory(raw.memory ?? fallback.memory),
    log: Array.isArray(raw.log) ? raw.log : fallback.log,
    dialogue: Array.isArray(raw.dialogue) ? raw.dialogue : fallback.dialogue,
    clues: coerceClues(raw.clues, { ...fallback, run: raw.run ?? fallback.run, minute: raw.minute ?? fallback.minute }),
    observations: Array.isArray(raw.observations) ? raw.observations : fallback.observations,
    assets: coerceAssets(raw.assets, fallback.assets),
    killerStatus: raw.killerStatus ?? fallback.killerStatus,
    playerHolding: raw.playerHolding ?? fallback.playerHolding,
    combatTriggered: raw.combatTriggered ?? fallback.combatTriggered,
    phoneBattery: raw.phoneBattery ?? ((raw.room?.phone?.state?.battery as number | undefined) ?? fallback.phoneBattery),
    phoneFunctional: raw.phoneFunctional ?? fallback.phoneFunctional,
    endingReason: raw.endingReason ?? fallback.endingReason,
    route: raw.route ?? fallback.route,
    activatedKnowledge: Array.isArray(raw.activatedKnowledge)
      ? structuredClone(raw.activatedKnowledge)
      : fallback.activatedKnowledge,
    currentRunKnowledge: Array.isArray(raw.currentRunKnowledge)
      ? structuredClone(raw.currentRunKnowledge)
      : fallback.currentRunKnowledge,
    discoveredClueIds: Array.isArray(raw.discoveredClueIds)
      ? [...new Set(raw.discoveredClueIds.filter((id): id is string => typeof id === 'string'))]
      : fallback.discoveredClueIds,
  };

  if (state.world?.characters.player) {
    state.world = structuredClone(state.world);
    state.world.characters.player.capabilities = [
      ...new Set([...state.world.characters.player.capabilities, 'act']),
    ];
  }

  return state;
}

function coerceAssets(
  rawAssets: unknown,
  fallbackAssets: GameState['assets'],
): GameState['assets'] {
  if (!rawAssets || typeof rawAssets !== 'object' || Array.isArray(rawAssets)) {
    return structuredClone(fallbackAssets);
  }

  const assets: GameState['assets'] = structuredClone(fallbackAssets);
  for (const [id, value] of Object.entries(rawAssets)) {
    if (!value || typeof value !== 'object') continue;
    const candidate = value as Partial<GameState['assets'][string]>;
    if (
      candidate.id !== id
      || !['physical', 'image', 'audio', 'document'].includes(candidate.kind ?? '')
      || typeof candidate.label !== 'string'
      || typeof candidate.ownerId !== 'string'
      || typeof candidate.location !== 'string'
    ) continue;
    assets[id] = {
      id,
      kind: candidate.kind as GameState['assets'][string]['kind'],
      label: candidate.label,
      ownerId: candidate.ownerId,
      location: candidate.location,
      aliases: Array.isArray(candidate.aliases)
        ? candidate.aliases.filter((alias): alias is string => typeof alias === 'string')
        : [],
      sourceEntityIds: Array.isArray(candidate.sourceEntityIds)
        ? candidate.sourceEntityIds.filter((entityId): entityId is string => typeof entityId === 'string')
        : [],
      accessibleToActorIds: Array.isArray(candidate.accessibleToActorIds)
        ? candidate.accessibleToActorIds.filter((actorId): actorId is string => typeof actorId === 'string')
        : [candidate.ownerId],
      createdAt: candidate.createdAt
        && Number.isInteger(candidate.createdAt.run)
        && Number.isInteger(candidate.createdAt.minute)
        ? candidate.createdAt
        : { run: fallbackAssets['asset.physical.phone'].createdAt.run, minute: 0 },
      createdByActionId: typeof candidate.createdByActionId === 'string'
        ? candidate.createdByActionId
        : 'migrated',
      createdByEventId: typeof candidate.createdByEventId === 'string'
        ? candidate.createdByEventId
        : 'event.migrated.asset',
      flags: candidate.flags
        && typeof candidate.flags === 'object'
        && !Array.isArray(candidate.flags)
        ? structuredClone(candidate.flags)
        : {},
    };
  }
  return assets;
}

function coerceRoom(rawRoom: unknown, fallbackRoom: GameState['room']): GameState['room'] {
  const room = structuredClone(fallbackRoom);
  if (rawRoom && typeof rawRoom === 'object') {
    for (const [id, value] of Object.entries(rawRoom)) {
      if (!value || typeof value !== 'object') continue;
      const rawObject = value as GameState['room'][string];
      const fallbackObject = fallbackRoom[id];
      room[id] = fallbackObject
        ? {
            ...fallbackObject,
            ...rawObject,
            state: {
              ...fallbackObject.state,
              ...(rawObject.state ?? {}),
            },
          }
        : structuredClone(rawObject);
    }
  }

  if (room.package?.state.opened === true) {
    for (const childId of PACKAGE_CHILD_IDS) room[childId].visible = true;
  }
  return room;
}

export function normalizeDynamicClueId(value: string) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48) || 'key_info';
}
