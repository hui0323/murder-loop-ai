import type { ProposedEvent, TurnBrief } from '@murder-loop-ai/ai-contracts';
import { DEADLINE_MINUTE, type GameState, type NarrationChannel, type RuleEvent } from '@murder-loop-ai/shared';
import { markEnding } from '../rules/endingRules';

export interface SimplifiedStoryletClue {
  id: 'li_warning_to_linyue' | 'handoff_recording';
  subject: string;
  predicate: string;
}

export interface SimplifiedStoryletEvent {
  id: string;
  eventType: string;
  kind: ProposedEvent['kind'];
  actorId: string;
  operation: string;
  targetIds: string[];
  subject: string;
  summary: string;
  facts: string[];
  ruleKind: RuleEvent['kind'];
  riskClass?: ProposedEvent['riskClass'];
  channel?: NarrationChannel;
  npcReply?: boolean;
  clue?: SimplifiedStoryletClue;
}

interface StoryletInput {
  state: GameState;
  brief: TurnBrief;
  aiPlayerOutcomes?: ProposedEvent[];
}

export function simplifiedRouteChoiceFromText(text: string): 'leave' | 'surrender' | undefined {
  if (/一楼|公共区域|离开\s*503|离开房间|逃到楼下|下楼|大厅|大堂|人多的地方/.test(text)) {
    return 'leave';
  }
  if (/包裹|纸箱/.test(text) && /交给|递给|还给|交出/.test(text) && /陈怀民|房东/.test(text)) {
    return 'surrender';
  }
  return undefined;
}

const CLUE = {
  wrongPackage: 'wrong_package',
  packageContents: 'package_contents',
  doorScratch: 'door_scratch',
  linYueWarning: 'li_warning_to_linyue',
  handoffRecording: 'handoff_recording',
} as const;

/**
 * Deterministic director for the three-loop, five-clue vertical slice.
 * It only emits events after the player's actions and time have been resolved.
 */
export function applySimplifiedStorylets(input: StoryletInput): SimplifiedStoryletEvent[] {
  const { state, brief } = input;
  const events: SimplifiedStoryletEvent[] = [];
  const flags = state.storyFlags ??= {};
  const aiOutcomes = input.aiPlayerOutcomes ?? [];

  const hasClue = (id: string) => state.clues.some((clue) => clue.id === id) || flags[`clue.${id}`] === true;
  const hasC1 = () => hasClue(CLUE.wrongPackage) || state.room.package.inspected;
  const hasC2 = () => hasClue(CLUE.packageContents) || state.room.package.state.opened === true;
  const hasC4 = () => hasClue(CLUE.linYueWarning);
  const isDoorSecured = () => Boolean(
    state.room.front_door.state.locked
    && state.room.front_door.state.chainLocked,
  );
  const currentRoute = () => state.route && state.route !== 'undecided'
    ? state.route
    : isDoorSecured() ? 'fortify' : 'undecided';
  const isCompletedAct = (action: TurnBrief['orderedActions'][number]) => {
    if (action.operation === 'communicate' && state.minute >= 23 * 60 + 35 && currentRoute() === 'undecided') {
      const text = `${action.originalSpan.text} ${action.method ?? ''} ${action.desiredOutcome ?? ''}`;
      if (/包裹|纸箱/.test(text) && /交给|递给|还给|交出/.test(text) && /陈怀民|房东/.test(text)) return true;
    }
    if (action.operation !== 'act') return false;
    if (state.minute >= 23 * 60 + 35 && currentRoute() === 'undecided') {
      const text = `${action.originalSpan.text} ${action.method ?? ''} ${action.desiredOutcome ?? ''}`;
      if (simplifiedRouteChoiceFromText(text)) return true;
    }
    return aiOutcomes.some((event) => (
      event.status === 'completed'
      && event.sourceActionIds.includes(action.actionId)
    ));
  };

  const push = (
    id: string,
    event: Omit<SimplifiedStoryletEvent, 'id'>,
    apply?: () => void,
  ) => {
    const flagId = `storylet.${id}`;
    if (flags[flagId]) return;
    flags[flagId] = true;
    apply?.();
    events.push({ id, ...event });
  };

  // Communication replies are grounded in the exact delivered message, not NPC omniscience.
  const linYueMessages = brief.communications.filter((communication) => (
    communication.recipientIds.some((id) => id === 'lin_yue' || id === 'linyue')
  ));
  const linYueActionIds = new Set(linYueMessages.map((message) => message.actionId));
  const linYueText = [
    ...linYueMessages.map((message) => message.contentSummary),
    ...brief.orderedActions
      .filter((action) => linYueActionIds.has(action.actionId))
      .map((action) => `${action.originalSpan.text} ${action.method ?? ''} ${action.desiredOutcome ?? ''}`),
  ].join(' ');
  if (state.run >= 2 && !hasC4() && /撤回|李汶涛|警告/.test(linYueText)) {
    push('linyue.shared_warning', {
      eventType: 'linyue_warning_shared',
      kind: 'information_transfer',
      actorId: 'lin_yue',
      operation: 'communicate',
      targetIds: ['lin_yue'],
      subject: 'lin_yue',
      summary: '林越这次没有回避：“他失踪前跟我说过，如果他出事，东西别交给陈怀民。我当时不知道他说的是什么。”',
      facts: ['fact.lin_yue.warning.li_warning_to_linyue'],
      ruleKind: 'message',
      channel: 'phone',
      npcReply: true,
      clue: {
        id: 'li_warning_to_linyue',
        subject: 'lin_yue',
        predicate: 'warning.li_warning_to_linyue',
      },
    }, () => {
      flags[`clue.${CLUE.linYueWarning}`] = true;
      if (state.linYuePhase === 'unaware') state.linYuePhase = 'worried';
    });
  }

  const receivedPackagePhoto = Object.values(state.assets).some((asset) => (
    asset.sourceEntityIds.includes('package')
    && asset.kind === 'image'
    && (asset.accessibleToActorIds.includes('linyue') || asset.accessibleToActorIds.includes('lin_yue'))
  ));
  if (receivedPackagePhoto) flags.evidenceExternalized = true;

  if (linYueMessages.length > 0 && /别上楼|不要上楼|留在楼下|安全位置/.test(linYueText) && /报警|110/.test(linYueText)) {
    push('linyue.brief_safe_assist', {
      eventType: 'linyue_safe_assist_confirmed',
      kind: 'information_transfer',
      actorId: 'lin_yue',
      operation: 'communicate',
      targetIds: ['lin_yue'],
      subject: 'lin_yue',
      summary: '林越回复：“好，我不上楼。我留在楼下报警，照片和聊天记录都留着。”',
      facts: ['linyue_safe_assist:true'],
      ruleKind: 'message',
      channel: 'phone',
      npcReply: true,
    }, () => {
      flags.linYueBriefed = true;
      state.linYuePhase = 'calling_police';
    });
  }

  if ((state.route ?? 'undecided') === 'undecided'
    && brief.orderedActions.some((action) => action.operation === 'secure_entry')) {
    state.route = 'fortify';
  }

  // Generic completed acts can produce only two explicitly modeled outcomes.
  for (const action of brief.orderedActions) {
    if (!isCompletedAct(action)) continue;
    const text = `${action.originalSpan.text} ${action.method ?? ''} ${action.desiredOutcome ?? ''}`;
    const routeChoice = state.minute >= 23 * 60 + 35 && currentRoute() === 'undecided'
      ? simplifiedRouteChoiceFromText(text)
      : undefined;
    if (routeChoice === 'leave') {
      flags.playerReachedSafety = true;
      state.route = 'leave';
      if (state.room.package.state.opened || state.room.package.state.photographed || flags.evidenceExternalized) {
        flags.evidenceExternalized = true;
      }
    }
    if (routeChoice === 'surrender') {
      flags.packageSurrendered = true;
      state.route = 'surrender';
    }
  }

  const doorAudienceMessages = brief.communications.filter((communication) => (
    communication.recipientIds.includes('chen_huaimin')
    || communication.situatedAudience?.anchorEntityIds.includes('front_door')
  ));
  const chenActionIds = new Set(doorAudienceMessages.map((message) => message.actionId));
  const chenText = [
    ...doorAudienceMessages.map((message) => `${message.channel} ${message.contentSummary}`),
    ...brief.orderedActions
      .filter((action) => chenActionIds.has(action.actionId))
      .map((action) => action.originalSpan.text),
  ].join(' ');
  const spokeToChenAtDoor = doorAudienceMessages.length > 0
    && (doorAudienceMessages.some((message) => message.channel === 'local_voice')
      || /门外|门口|隔门|大声|质问/.test(chenText));
  if (spokeToChenAtDoor && !flags.packageSurrendered) {
    const asksIdentity = /你是谁|谁在外面|干什么|做什么|为什么|质问/.test(chenText);
    push('chen.doorstep_reply', {
      eventType: 'chen_doorstep_reply',
      kind: 'information_transfer',
      actorId: 'chen_huaimin',
      operation: 'communicate',
      targetIds: ['front_door'],
      subject: 'chen_huaimin',
      summary: asksIdentity
        ? '陈怀民在门外停了一下：“我是房东。你先把纸箱收好，别动里面的东西。”'
        : '陈怀民在门外回答：“行，那你先休息。包裹的事我明天再来确认。”',
      facts: ['chen_doorstep_reply:true'],
      ruleKind: 'message',
      channel: 'doorstep',
      npcReply: true,
    });
  }

  // A time jump may cross both pressure thresholds. The final warning takes precedence
  // so a single turn never narrates the same door attempt as two separate beats.
  const finalWarningDue = state.minute >= 23 * 60 + 40
    && state.minute < DEADLINE_MINUTE
    && !flags.packageSurrendered;

  // At most one Chen pressure beat per turn; terminal endings are handled separately below.
  if (!finalWarningDue && state.minute < DEADLINE_MINUTE && !flags.packageSurrendered) {
    if (state.minute >= 23 * 60 + 35) {
      push(isDoorSecured() ? 'chen.test_locked_door' : 'chen.test_unlocked_door', {
        eventType: 'chen_door_tested',
        kind: 'action',
        actorId: 'chen_huaimin',
        operation: 'enter',
        targetIds: ['front_door'],
        subject: 'front_door',
        summary: isDoorSecured()
          ? '钥匙在锁芯里转了一下。门链随即绷紧，椅子脚在地板上挪出很轻的一声。门外的人停住了。'
          : '门把手被慢慢压到底，又轻轻放回去。门外的人已经确认，这扇门没有挡住他。',
        facts: [`front_door_tested:${isDoorSecured() ? 'blocked' : 'openable'}`],
        ruleKind: 'threat',
        channel: 'doorstep',
      });
    } else if (state.run >= 2 && state.minute >= 23 * 60 + 25) {
      push('chen.package_pressure', {
        eventType: 'chen_package_pressure',
        kind: 'information_transfer',
        actorId: 'chen_huaimin',
        operation: 'communicate',
        targetIds: ['front_door'],
        subject: 'chen_huaimin',
        summary: '陈怀民再次敲门：“纸箱放门口就行，别给自己惹麻烦。”这一次，他没有再提“替别人保管”。',
        facts: ['chen_package_pressure:true'],
        ruleKind: 'message',
        channel: 'doorstep',
      });
    } else if (state.run === 1 && state.minute >= 23 * 60 + 12) {
      push('chen.first_claim', {
        eventType: 'chen_package_claimed',
        kind: 'information_transfer',
        actorId: 'chen_huaimin',
        operation: 'communicate',
        targetIds: ['front_door'],
        subject: 'chen_huaimin',
        summary: '敲门声响起。陈怀民在门外说：“以前住户是不是落了个箱子？我替他拿回去。”',
        facts: ['chen_package_claim:true'],
        ruleKind: 'message',
        channel: 'doorstep',
      });
    }
  }

  if (finalWarningDue) {
    push(currentRoute() === 'leave'
      ? 'chen.final_warning_leave'
      : isDoorSecured() ? 'chen.final_warning_blocked' : 'chen.final_warning_open_path', {
      eventType: 'chen_final_warning',
      kind: 'information_transfer',
      actorId: 'chen_huaimin',
      operation: 'communicate',
      targetIds: ['front_door'],
      subject: 'chen_huaimin',
      summary: currentRoute() === 'leave'
        ? '陈怀民在门外说：“我最后问一次，纸箱交不交？”随后，他进入已经空下来的503。你带着包裹或照片，仍在公共区域。'
        : isDoorSecured()
          ? '陈怀民在门外说：“我最后问一次，纸箱交不交？”门链随即绷紧，但门仍被扣住。你已经知道，他接下来还会继续尝试，却暂时不能把门推开。'
          : '陈怀民在门外说：“我最后问一次，纸箱交不交？”锁芯再次响起。门没有门链和物理阻挡，他下一步就能直接进入房间。',
      facts: [`chen_final_warning:${isDoorSecured() ? 'blocked' : 'entry_possible'}`],
      ruleKind: 'threat',
      channel: 'doorstep',
    });
  }

  if (currentRoute() === 'fortify' && state.run >= 2 && state.minute >= DEADLINE_MINUTE && state.room.phone.state.recording && !flags.packageSurrendered && !flags.handoffRecorded) {
    push('handoff.record_failure', {
      eventType: 'handoff_failure_recorded',
      kind: 'information_transfer',
      actorId: 'chen_huaimin',
      operation: 'communicate',
      targetIds: ['front_door'],
      subject: 'chen_huaimin',
      summary: isDoorSecured()
        ? '23:47。陈怀民在门外压低声音：“里面锁死了。”另一个人回答：“货没回去，你自己想办法交代。”手机完整录下了这段对话。'
        : '23:47。陈怀民在门外压低声音：“门没锁。”另一个人回答：“那就把货拿出来，别留东西。”手机完整录下了这段对话。',
      facts: ['fact.chen_huaimin.handoff.failure_recorded'],
      ruleKind: 'message',
      channel: 'doorstep',
      clue: {
        id: 'handoff_recording',
        subject: 'chen_huaimin',
        predicate: 'handoff.failure_recorded',
      },
    }, () => {
      flags[`clue.${CLUE.handoffRecording}`] = true;
      flags.handoffRecorded = true;
    });
  }

  if (state.minute >= DEADLINE_MINUTE && !state.ending) {
    const safe = currentRoute() !== 'undecided'
      || Boolean(flags.playerReachedSafety || flags.packageSurrendered || isDoorSecured());
    const evidenceExternalized = Boolean(flags.evidenceExternalized);
    const completeTruth = currentRoute() === 'fortify'
      && evidenceExternalized
      && hasC1()
      && hasC2()
      && hasC4()
      && flags.handoffRecorded === true;

    if (!safe) {
      const deathText = !state.room.front_door.state.locked && !state.room.front_door.state.chainLocked
        ? '你一直没有反锁，也没有扣门链。锁芯转动后，陈怀民直接推门进来。此前试锁和最后警告已经发生，这一次他没有再给你离开的时间。雨声再次响起时，你重新看见了23:00。'
        : '你没有同时完成门锁和门链，也没有离开房间。陈怀民在最后一次警告后获得了进入路径，你仍留在房间里，也没有安全去向。雨声再次响起时，你重新看见了23:00。';
      const ending = markEnding(
        state,
        'death',
        'deadline_murder',
        '23:47',
        deathText,
      );
      push('ending.loop_death', {
        eventType: 'ending_reached',
        kind: 'ending',
        actorId: 'system',
        operation: 'resolve_ending',
        targetIds: ['death'],
        subject: 'death',
        summary: ending.text,
        facts: ['ending:death', 'ending_reason:deadline_murder'],
        ruleKind: 'ending',
        riskClass: 'irreversible',
      });
    } else if (completeTruth) {
      const ending = markEnding(
        state,
        'escaped_with_evidence',
        'police_arrived_with_evidence',
        '23:47 的完整记录',
        '账页证明包裹里有什么，林越的证词解释它从何而来，23:47的录音则证明陈怀民为什么必须把它拿回去。这一次，证据比你更早抵达了安全的地方。雨声停下时，手机屏幕越过23:47，没有再跳回23:00。',
      );
      push('ending.truth', {
        eventType: 'ending_reached',
        kind: 'ending',
        actorId: 'system',
        operation: 'resolve_ending',
        targetIds: ['escaped_with_evidence'],
        subject: 'escaped_with_evidence',
        summary: ending.text,
        facts: ['ending:escaped_with_evidence', 'ending_reason:police_arrived_with_evidence'],
        ruleKind: 'ending',
        riskClass: 'irreversible',
      });
    } else if (evidenceExternalized) {
      const ending = markEnding(
        state,
        'escaped_with_evidence',
        'deadline_survived_with_evidence',
        '证据已经离开房间',
        '林越保存的照片被交给警方。面单、账页和那个被圈起的23:47，终于不再只存在于你的记忆里。陈怀民开始接受调查，只是李汶涛为什么留下包裹，仍缺少最后的回答。',
      );
      push('ending.evidence', {
        eventType: 'ending_reached',
        kind: 'ending',
        actorId: 'system',
        operation: 'resolve_ending',
        targetIds: ['escaped_with_evidence'],
        subject: 'escaped_with_evidence',
        summary: ending.text,
        facts: ['ending:escaped_with_evidence', 'ending_reason:deadline_survived_with_evidence'],
        ruleKind: 'ending',
        riskClass: 'irreversible',
      });
    } else {
      const ending = markEnding(
        state,
        'escaped_no_evidence',
        'escaped_without_evidence',
        '活着，但没人知道',
        '你活到了雨停。包裹不在你手里，也没有第二份账页留在别处。你知道那扇门后发生过什么，但除了你的记忆，没有别的东西能把它重新拼出来。',
      );
      push('ending.escape', {
        eventType: 'ending_reached',
        kind: 'ending',
        actorId: 'system',
        operation: 'resolve_ending',
        targetIds: ['escaped_no_evidence'],
        subject: 'escaped_no_evidence',
        summary: ending.text,
        facts: ['ending:escaped_no_evidence', 'ending_reason:escaped_without_evidence'],
        ruleKind: 'ending',
        riskClass: 'irreversible',
      });
    }
  }

  if (events.length === 0 && !state.ending && brief.orderedActions.some((action) => action.operation === 'wait')) {
    push('world.quiet_guidance', {
      eventType: 'quiet_turn_confirmed',
      kind: 'state_transition',
      actorId: 'system',
      operation: 'advance_time',
      targetIds: ['clock'],
      subject: 'clock',
      summary: '等待没有改变门外的状态，但23:47仍在逼近。你可以根据当前线索继续行动；如果暂时没有方向，输入“我不知道怎么办”。',
      facts: ['quiet_turn_guidance:true'],
      ruleKind: 'state_change',
      channel: 'room',
    });
  }

  return events;
}
