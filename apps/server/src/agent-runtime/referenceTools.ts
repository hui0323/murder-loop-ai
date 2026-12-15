import type { CharacterId, DialogueExchange } from '@murder-loop-ai/shared';
import type { ToolCallContext } from './types';

const CHARACTER_IDS: CharacterId[] = ['chen_huaimin', 'lin_yue', 'real_police', 'fake_police'];
const CHARACTER_ALIASES: Record<CharacterId, string[]> = {
  player: ['我', '玩家', '自己'],
  chen_huaimin: ['陈怀民', '房东', '陈老板', '门外的人', '那个人', '他', '对方'],
  lin_yue: ['林越', '维修工', '那个人', '他', '对方'],
  real_police: ['警察', '警方', '民警', '他们', '对方'],
  fake_police: ['假警察', '警察', '警方', '民警', '他们', '对方'],
};
const PACKAGE_ALIASES = ['包裹', '纸箱', '箱子', '那个箱子'];

export function referenceListCandidates(
  args: Record<string, unknown>,
  context: ToolCallContext,
) {
  const mention = String(args.mention ?? '').trim();
  const world = context.state.world;
  const candidates = [];

  if (context.state.room.package.visible && matchesMention(mention, PACKAGE_ALIASES)) {
    candidates.push({
      entityId: 'package',
      label: '桌上的包裹',
      aliases: PACKAGE_ALIASES,
      visibleLocation: context.state.room.package.location,
      presence: 'currently_visible',
      lastSeenAt: { run: context.state.run, minute: context.state.minute },
      recentEvidenceEventIds: [],
      visibility: 'player',
    });
  }

  const genericPersonMention = /^(他|她|对方|那个人|他们)$/.test(mention);
  if (genericPersonMention) {
    return {
      resolution: 'needs_dialogue_context',
      mention,
      candidates: [],
      stateVersion: context.stateVersion,
    };
  }
  for (const characterId of CHARACTER_IDS) {
    const character = world?.characters[characterId];
    if (!character || !matchesMention(mention, CHARACTER_ALIASES[characterId])) continue;
    const evidence = (world?.events ?? []).filter((event) => (
      event.actors.includes(characterId)
      && (event.visibility === 'public' || event.visibility === 'player')
      && event.minute <= context.state.minute
    ));
    const latest = evidence.at(-1);
    const inactive = ['dead', 'arrested', 'fled'].includes(character.status);
    const currentlyVisible = !inactive && character.visibility !== 'hidden';
    if (character.visibility === 'hidden' && !latest) continue;
    candidates.push({
      entityId: characterId,
      label: character.name,
      aliases: CHARACTER_ALIASES[characterId],
      visibleLocation: latest?.location ?? character.location,
      presence: inactive ? 'historical' : currentlyVisible ? 'currently_visible' : 'recently_observed',
      lastSeenAt: latest ? { run: world!.run, minute: latest.minute } : undefined,
      recentEvidenceEventIds: latest ? [latest.id] : [],
      speakerRole: character.faction,
      visibility: character.visibility === 'hidden' ? 'partially_visible' : character.visibility,
    });
  }

  return {
    resolution: candidates.length === 1 ? 'unique' : candidates.length > 1 ? 'ambiguous' : 'none',
    mention,
    candidates,
    stateVersion: context.stateVersion,
  };
}

export function dialogueGetRecentContext(
  args: Record<string, unknown>,
  context: ToolCallContext,
) {
  const limit = Math.max(1, Math.min(5, Number(args.limit) || 3));
  const dialogue = context.state.dialogue?.length
    ? context.state.dialogue
    : legacyDialogue(context);
  const items = dialogue.slice(-limit).map((exchange, index) => ({
    sequence: index + 1,
    exchangeId: exchange.id,
    turnId: exchange.turnId,
    minute: exchange.minute,
    speakerId: exchange.speakerId,
    speakerLabel: exchange.speakerLabel,
    recipientIds: [...exchange.recipientIds],
    channel: exchange.channel,
    text: exchange.text,
  }));
  const latest = dialogue.at(-1);
  const participantIds = latest
    ? latest.speakerId === 'player' ? latest.recipientIds : [latest.speakerId]
    : [];
  const recentSpeakerCandidates = [...new Set(participantIds)]
    .filter((entityId) => !['player', 'system'].includes(entityId))
    .map((entityId) => ({
      entityId,
      label: entityId === latest?.speakerId
        ? latest.speakerLabel
        : dialogueSpeakerLabel(entityId),
    }));
  return {
    resolution: recentSpeakerCandidates.length === 1
      ? 'unique'
      : recentSpeakerCandidates.length > 1 ? 'ambiguous' : 'none',
    items,
    recentSpeakerCandidates,
    stateVersion: context.stateVersion,
  };
}

export function eventGetRecent(
  args: Record<string, unknown>,
  context: ToolCallContext,
) {
  const actorId = typeof args.actorId === 'string' ? args.actorId : undefined;
  const location = typeof args.location === 'string' ? args.location : undefined;
  const limit = Math.max(1, Math.min(5, Number(args.limit) || 3));
  const events = (context.state.world?.events ?? [])
    .filter((event) => (
      (event.visibility === 'public' || event.visibility === 'player')
      && event.minute <= context.state.minute
    ))
    .filter((event) => !actorId || event.actors.includes(actorId as CharacterId))
    .filter((event) => !location || event.location === location)
    .slice(-limit)
    .map((event) => ({
      eventId: event.id,
      minute: event.minute,
      actors: event.actors,
      location: event.location,
      facts: event.facts,
      visibility: event.visibility,
      narrationHint: event.narrationHint,
    }));
  return { events, stateVersion: context.stateVersion };
}

export function worldGetEntity(
  args: Record<string, unknown>,
  context: ToolCallContext,
) {
  const entityId = String(args.entityId ?? '');
  const roomEntity = context.state.room[entityId];
  if (roomEntity?.visible) {
    return {
      found: true,
      entityId,
      label: roomEntity.name,
      location: roomEntity.location,
      visible: true,
      inspected: roomEntity.inspected,
      state: roomEntity.state,
      stateVersion: context.stateVersion,
    };
  }
  const character = context.state.world?.characters[entityId as CharacterId];
  if (character) {
    const recentEvidence = (context.state.world?.events ?? []).filter((event) => (
      event.actors.includes(character.id)
      && (event.visibility === 'public' || event.visibility === 'player')
      && event.minute <= context.state.minute
    )).at(-1);
    if (character.visibility !== 'hidden' || recentEvidence) {
      return {
        found: true,
        entityId: character.id,
        label: character.name,
        aliases: CHARACTER_ALIASES[character.id],
        location: recentEvidence?.location ?? character.location,
        status: character.status,
        visibility: character.visibility,
        recentEvidenceEventIds: recentEvidence ? [recentEvidence.id] : [],
        stateVersion: context.stateVersion,
      };
    }
  }
  return { found: false, entityId, stateVersion: context.stateVersion };
}

function legacyDialogue(context: ToolCallContext): DialogueExchange[] {
  const speakers = [
    { id: 'police_dispatch', label: '接线员', pattern: /接线员|警方|民警|警察/, channel: 'phone' as const },
    { id: 'lin_yue', label: '林越', pattern: /林越|林悦/, channel: 'phone' as const },
    { id: 'chen_huaimin', label: '陈怀民', pattern: /陈怀民|房东/, channel: 'doorstep' as const },
  ];
  return context.state.log.slice(-12).flatMap((entry) => (
    speakers
      .filter((speaker) => speaker.pattern.test(entry.text))
      .map((speaker) => ({
        id: `legacy-dialogue.${entry.id}.${speaker.id}`,
        turnId: entry.id,
        run: entry.run,
        minute: entry.minute,
        speakerId: speaker.id,
        speakerLabel: speaker.label,
        recipientIds: ['player'],
        channel: entry.presentationChannel ?? speaker.channel,
        text: entry.text,
      }))
  ));
}

function dialogueSpeakerLabel(entityId: string): string {
  return {
    chen_huaimin: '陈怀民',
    lin_yue: '林越',
    linyue: '林越',
    police_dispatch: '接线员',
    real_police: '警察',
    fake_police: '自称警察的人',
  }[entityId] ?? entityId;
}

function matchesMention(mention: string, aliases: string[]): boolean {
  if (!mention) return false;
  const normalized = mention.toLowerCase();
  return aliases.some((alias) => normalized.includes(alias.toLowerCase()));
}
