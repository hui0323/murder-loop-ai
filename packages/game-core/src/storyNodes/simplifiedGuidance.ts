import type { GameState, RecommendedAction, TurnResolution } from '@murder-loop-ai/shared';
import { evaluateSimplifiedRouteChoice } from './simplifiedStorylets';

export function isSimplifiedGuidanceRequest(input: string): boolean {
  return /不知道怎么办|不知道做什么|不知道该|接下来怎么办|接下来做什么|现在怎么办|我该怎么办|该做什么|怎么做才好|没头绪/.test(input.trim());
}

export function isSimplifiedLocationQuery(input: string): boolean {
  return /我在哪(?:里|儿)?|这里是哪|这是哪里|当前位置|所在位置/.test(input.trim());
}

export function isSimplifiedInformationRequest(input: string): boolean {
  return isSimplifiedGuidanceRequest(input) || isSimplifiedLocationQuery(input);
}

function hasClue(state: GameState, id: string): boolean {
  return state.clues.some((clue) => clue.id === id) || state.storyFlags?.[`clue.${id}`] === true;
}

function doorSecured(state: GameState): boolean {
  return Boolean(state.room.front_door.state.locked && state.room.front_door.state.chainLocked);
}

function evidenceExternalized(state: GameState): boolean {
  if (state.storyFlags?.evidenceExternalized || hasClue(state, 'linyue_has_photo')) return true;
  return Object.values(state.assets).some((asset) => (
    asset.kind === 'image'
    && asset.sourceEntityIds.includes('package')
    && (asset.accessibleToActorIds.includes('linyue') || asset.accessibleToActorIds.includes('lin_yue'))
  ));
}

/** Grounded next actions derived from current goals, not generic unchecked objects. */
export function recommendSimplifiedActions(state: GameState): RecommendedAction[] {
  if (state.ending) return [];
  const route = state.route ?? (doorSecured(state) ? 'fortify' : 'undecided');
  if (route === 'undecided' && evaluateSimplifiedRouteChoice(state, 'leave').status === 'available') {
    return [
      {
        id: 'choice.fortify',
        label: '固守：锁好门锁和门链，用椅子抵住入户门，留到23:47。',
        rationale: '适合还想保存证据或录下交接对话的玩家。',
        intent: 'secure_entry',
        target: 'front_door',
      },
      {
        id: 'choice.leave',
        label: '离开：带上包裹或照片，前往一楼公共区域。',
        rationale: '不再留在这里冒险，但仍可保住已经取得的证据。',
        intent: 'act',
        target: 'player',
      },
      {
        id: 'choice.surrender',
        label: '交出包裹：放弃当前证据，换取生还机会。',
        rationale: '如果此前没有外部备份，将失去完整还原真相的机会。',
        intent: 'act',
        target: 'package',
      },
    ];
  }
  const actions: RecommendedAction[] = [];
  const add = (action: RecommendedAction) => {
    if (actions.length < 3 && !actions.some((existing) => existing.id === action.id)) actions.push(action);
  };

  if (!state.room.package.inspected) {
    add({
      id: 'guide.inspect-package',
      label: '先检查包裹面单，确认收件人和房间号。',
      rationale: '当前首先需要确认包裹是否属于你，而不是继续检查无关区域。',
      intent: 'inspect',
      target: 'package',
    });
  } else if (!state.room.package.state.opened) {
    add({
      id: 'guide.open-package',
      label: '打开包裹，查看旧笔记本夹层里的账页。',
      rationale: '面单已经确认，下一步是取得能解释23:47的内部证据。',
      intent: 'inspect',
      target: 'package',
    });
  } else if (!state.room.package.state.photographed) {
    add({
      id: 'guide.photograph-ledger',
      label: '把面单、旧笔记本和账页一起拍清楚。',
      rationale: '只有先形成可外传的照片，后续才能建立独立证据。',
      intent: 'preserve_evidence',
      target: 'package',
    });
  } else if (!evidenceExternalized(state)) {
    add({
      id: 'guide.externalize-photo',
      label: '把包裹照片发给林越，让他保存并留在楼下报警。',
      rationale: '证据仍在房间里。林越需要同时承担外部备份和报警接应。',
      intent: 'communicate',
      target: 'linyue',
    });
  } else if (state.run >= 2 && !hasClue(state, 'li_warning_to_linyue')) {
    add({
      id: 'guide.ask-linyue-warning',
      label: '追问林越，李汶涛失踪前到底留下过什么警告。',
      rationale: '照片已经有外部备份，下一步可以用林越的证词补齐包裹来源。',
      intent: 'communicate',
      target: 'linyue',
    });
  }

  if (route === 'undecided' && !doorSecured(state)) {
    add({
      id: 'guide.secure-door',
      label: '锁好门锁和门链，用椅子抵住入户门。',
      rationale: '陈怀民有备用钥匙。仅锁门不够时，物理阻挡能避免他被直接写入房间。',
      intent: 'secure_entry',
      target: 'front_door',
    });
  }

  if (state.run >= 2 && state.linYuePhase !== 'calling_police') {
    add({
      id: 'guide.keep-linyue-safe',
      label: '明确告诉林越不要上楼，留在楼下报警并保存证据。',
      rationale: '林越收到消息不等于他知道如何安全接应，需要把任务说清楚。',
      intent: 'communicate',
      target: 'linyue',
    });
  }

  if (!state.room.phone.state.recording && state.minute >= 23 * 60 + 20) {
    add({
      id: 'guide.record-handoff',
      label: '把手机放在门边打开录音，准备保存23:47的交接对话。',
      rationale: '交接文字只能被听见一次，录音才能成为可核验的证据。',
      intent: 'record',
      target: 'phone',
    });
  }

  if (!hasClue(state, 'door_scratch')) {
    add({
      id: 'guide.inspect-door',
      label: '检查锁芯，确认此前是否已经有人尝试进入。',
      rationale: '门锁痕迹可以解释陈怀民的进入方式，也能帮助你判断防守是否充分。',
      intent: 'inspect',
      target: 'front_door',
    });
  }

  add({
    id: 'guide.wait-or-help',
    label: '保持防守并观察下一次门外动静；没有方向时输入“我不知道怎么办”。',
    rationale: '等待不会暂停23:47。系统会根据你已经完成的证据和防守步骤继续给出选择。',
    intent: 'wait',
    target: 'player',
  });
  return actions.slice(0, 3);
}

export function resolveSimplifiedGuidanceTurn(state: GameState, input: string): TurnResolution {
  const finalState = structuredClone(state) as GameState;
  const recommendedActions = recommendSimplifiedActions(finalState);
  const locationQuery = isSimplifiedLocationQuery(input);
  const text = locationQuery
    ? /地图|高德|定位/.test(input)
      ? '你打开手机地图。它能提供大致地理位置，但不能证明你具体在哪个房间。你当前仍在青荷公寓503室。'
      : '你当前在青荷公寓503室。'
    : recommendedActions.length > 0
      ? `现在不用继续乱翻。按你目前的进度，可以先做这几件事：${recommendedActions.map((action, index) => `${index + 1}. ${action.label}`).join(' ')}`
      : '当前主线已经抵达结局，不需要继续行动。';
  const title = locationQuery ? '当前位置已确认' : '当前可以先做这几件事';
  const id = `${locationQuery ? 'location' : 'guidance'}-${state.run}-${state.minute}-${state.log.length}`;
  finalState.log.push({
    id,
    run: state.run,
    minute: state.minute,
    title,
    text,
    tone: 'neutral',
    channel: 'action',
  });
  const plan = {
    id: `${id}-plan`,
    raw: input,
    summary: locationQuery ? '根据已确认状态回答当前位置。' : '根据当前证据、威胁和已完成步骤提供行动引导。',
    actions: [],
    confidence: 1,
    warnings: [],
  };
  const result = {
    title,
    text,
    tone: 'neutral' as const,
    addedClues: [],
    timePassed: 0,
    threatDelta: 0,
    events: [],
    state: finalState,
  };
  return {
    plan,
    playerResult: result,
    killerStrategy: {
      id: `${id}-guide`,
      type: locationQuery ? 'simplified_location' : 'simplified_guidance',
      title: locationQuery ? '当前位置已确认' : '当前目标已确认',
      rationale: '信息回答只读取已确认状态，不新增世界事件。',
      visibleToPlayer: false,
      risk: 'low',
    },
    killerResult: { ...result, title: '', text: '', events: [] },
    narration: { title: result.title, text },
    actionNarration: { title: result.title, text },
    ambientNarration: { title: '', text: '' },
    npcReply: null,
    recommendedActions,
    finalState,
  };
}
