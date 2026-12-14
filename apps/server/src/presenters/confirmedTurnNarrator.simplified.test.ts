import assert from 'node:assert/strict';
import type { GameState, NarrationContext, TurnResolution } from '@murder-loop-ai/shared';
import { createInitialGameState } from '@murder-loop-ai/game-core';
import { narrateConfirmedTurn } from './confirmedTurnNarrator';
import { applyConfirmedTurnNarration, type FrontendStoryNode } from './frontendTurnPresenter';

function resolution(state: GameState): TurnResolution {
  const plan = {
    id: 'plan-open-inspect',
    raw: '打开包裹，再检查里面',
    summary: '打开并检查包裹',
    actions: [
      {
        id: 'act-open', raw: '打开包裹', intent: 'act', target: 'package',
        method: '打开包裹', confidence: 1, timeCost: 1, noise: 0, risk: 'low' as const,
      },
      {
        id: 'inspect-inside', raw: '检查里面', intent: 'inspect', target: 'package',
        method: 'interior.contents', confidence: 1, timeCost: 1, noise: 0, risk: 'low' as const,
      },
    ],
    confidence: 1,
    warnings: [],
  };
  const result = {
    title: '行动已确认',
    text: '包裹已打开并检查。',
    tone: 'neutral' as const,
    addedClues: [],
    timePassed: 2,
    threatDelta: 0,
    events: [{
      kind: 'action' as const,
      subject: 'package',
      summary: '你打开并检查了包裹。',
      sensoryHints: [],
      visibility: 'player' as const,
    }],
    state,
  };
  return {
    plan,
    playerResult: {
      ...result,
      domainEvents: [{
        id: 'domain-package-opened', kind: 'domain_event', source: 'rule',
        createdAt: { run: 1, minute: state.minute }, eventType: 'package_opened',
        authority: 'game', subject: 'package', summary: '包裹已打开',
        facts: ['fact.package.interior.contents_revealed'], visibility: 'player', payload: {},
      }],
    } as TurnResolution['playerResult'],
    killerStrategy: {
      id: 'none', type: 'none', title: '', rationale: '', visibleToPlayer: false, risk: 'low',
    },
    killerResult: { ...result, title: '', text: '', events: [] },
    narration: { title: '', text: '' },
    actionNarration: { title: '', text: '' },
    ambientNarration: { title: '', text: '' },
    npcReply: null,
    recommendedActions: [],
    finalState: state,
  };
}

async function testNoAmbientCallWithoutConfirmedAmbientFacts() {
  const state = createInitialGameState();
  let ambientCalls = 0;
  const result = await narrateConfirmedTurn(resolution(state), {
    narrateAction: async () => ({ title: '行动结果', text: '你检查了包裹。' }),
    narrateAmbient: async () => {
      ambientCalls += 1;
      return { title: '不应出现', text: '不应出现的外部事件。' };
    },
  });
  assert.equal(ambientCalls, 0);
  assert.equal(result.ambientNarration, undefined);
  console.log('confirmedTurnNarrator: empty ambient skipped passed');
}

async function testOpeningAndInspectionAreNotDuplicated() {
  const result = await narrateConfirmedTurn(resolution(createInitialGameState()), {});
  assert.ok(result.actionNarration);
  assert.ok(!result.actionNarration.text.includes('然后你打开'));
  assert.ok(result.actionNarration.text.includes('账页'));
  console.log('confirmedTurnNarrator: duplicate action fallback passed');
}

function testEmptyAmbientDoesNotCreateFrontendNode() {
  const nodes: FrontendStoryNode[] = [{
    id: 'action-1', type: 'action_result', content: '行动结果',
  }];
  const presented = applyConfirmedTurnNarration(nodes, {
    turnId: 'turn-1',
    timestamp: '23:02',
    actionNarration: { text: '新的行动结果' },
    ambientNarration: { text: '' },
  });
  assert.equal(presented.length, 1);
  assert.equal(presented[0].content, '新的行动结果');
  console.log('frontendTurnPresenter: empty ambient node skipped passed');
}

async function testConfirmedStoryletReplyOverridesImprovisedNpcReply() {
  const state = createInitialGameState();
  const value = resolution(state);
  value.plan.actions = [{
    id: 'message-linyue', raw: '问林越李汶涛的警告', intent: 'communicate', target: 'linyue',
    method: '追问警告', confidence: 1, timeCost: 1, noise: 0, risk: 'low',
  }];
  value.playerResult = {
    ...value.playerResult,
    domainEvents: [{
      id: 'domain-message', kind: 'domain_event', source: 'rule',
      createdAt: { run: 1, minute: state.minute }, eventType: 'message_delivered',
      authority: 'game', subject: 'linyue', summary: '消息已送达',
      facts: ['message_delivered:linyue'], visibility: 'player', payload: {},
    }],
  } as TurnResolution['playerResult'];
  value.killerResult.events = [{
    kind: 'message', subject: 'lin_yue',
    summary: '林越确认：“李汶涛说过，东西别交给陈怀民。”',
    sensoryHints: [], visibility: 'player', npcReply: true,
  }];
  let improvisedCalls = 0;
  const result = await narrateConfirmedTurn(value, {
    npcReply: async () => {
      improvisedCalls += 1;
      throw new Error('improvised reply must not replace confirmed storylet dialogue');
    },
  });
  assert.equal(improvisedCalls, 0);
  assert.match(result.npcReply?.text ?? '', /东西别交给陈怀民/);
  console.log('confirmedTurnNarrator: storylet NPC reply priority passed');
}

async function testAuthoredStoryletAmbientIsNotRewritten() {
  const value = resolution(createInitialGameState());
  value.killerStrategy.type = 'simplified_storylet_result';
  value.ambientNarration = {
    title: '交接失败',
    text: '陈怀民在门外说：“货没回去。”',
  };
  value.killerResult.events = [{
    kind: 'message', subject: 'chen_huaimin', summary: '陈怀民在门外说：“货没回去。”',
    sensoryHints: [], visibility: 'player',
  }];
  let ambientCalls = 0;
  const result = await narrateConfirmedTurn(value, {
    narrateAmbient: async () => {
      ambientCalls += 1;
      return { title: '额外人物', text: '门外突然又出现两个人。' };
    },
  });
  assert.equal(ambientCalls, 0);
  assert.equal(result.ambientNarration?.text, '陈怀民在门外说：“货没回去。”');
  console.log('confirmedTurnNarrator: authored ambient preserved passed');
}

async function testActionAndAmbientUseDisjointFactProjections() {
  const state = createInitialGameState();
  state.clues.push({
    id: 'li_warning_to_linyue',
    title: '林越转述的警告',
    detail: '李汶涛说过，东西别交给陈怀民。',
    source: 'player_discovered',
    weight: 10,
    discoveredAt: { run: 1, minute: state.minute },
    isPersistent: true,
  });
  const value = resolution(state);
  value.plan.actions = [{
    id: 'secure-front-door', raw: '锁好门锁和门链', intent: 'secure_entry', target: 'front_door',
    method: '锁门并扣门链', confidence: 1, timeCost: 1, noise: 0, risk: 'low',
  }];
  value.playerResult = {
    ...value.playerResult,
    text: '你锁好门锁并扣上了门链。',
    events: [{
      kind: 'action', subject: 'front_door', summary: '你锁好门锁并扣上了门链。',
      sensoryHints: [], visibility: 'player',
    }],
    domainEvents: [],
  } as TurnResolution['playerResult'];
  value.killerStrategy.type = 'confirmed_shadow_result';
  value.killerResult = {
    ...value.killerResult,
    title: '门外动静',
    text: '钥匙转动后，陈怀民在门外最后质问。',
    events: [{
      kind: 'threat', subject: 'front_door', summary: '钥匙在锁芯里转了一下，门链随即绷紧。',
      sensoryHints: [], visibility: 'player',
    }, {
      kind: 'message', subject: 'chen_huaimin', summary: '陈怀民在门外说：“我最后问一次，纸箱交不交？”',
      sensoryHints: [], visibility: 'player',
    }],
  };

  let actionContext: NarrationContext | undefined;
  let ambientContext: NarrationContext | undefined;
  const result = await narrateConfirmedTurn(value, {
    narrateAction: async (context) => {
      actionContext = context;
      return {
        title: '行动结果',
        text: [
          ...context.confirmedFacts.map((fact) => fact.summary),
          ...context.stateSnapshot.clues.map((clue) => clue.detail),
        ].join(' '),
      };
    },
    narrateAmbient: async (context) => {
      ambientContext = context;
      return {
        title: '门外动静',
        text: context.confirmedFacts.map((fact) => fact.summary).join(' '),
      };
    },
  });

  assert.ok(actionContext);
  assert.ok(ambientContext);
  assert.ok(actionContext.confirmedFacts.every((fact) => fact.origin === 'player' || fact.origin === 'rule'));
  assert.equal(actionContext.stateSnapshot.clues.length, 0, 'final-state NPC clues must not leak into action narration');
  assert.equal(actionContext.knownClueTitles.length, 0);
  assert.ok(ambientContext.confirmedFacts.every((fact) => fact.origin === 'killer' || fact.origin === 'world'));
  assert.doesNotMatch(result.actionNarration?.text ?? '', /钥匙在锁芯|陈怀民|最后问一次/);
  assert.match(result.ambientNarration?.text ?? '', /钥匙在锁芯/);
  assert.match(result.ambientNarration?.text ?? '', /最后问一次/);

  const presented = applyConfirmedTurnNarration([
    { id: 'action-1', type: 'action_result', content: '原始行动' },
    { id: 'ambient-1', type: 'narrative', content: '原始门外事件' },
  ], {
    turnId: 'turn-disjoint-slots',
    timestamp: '23:40',
    actionNarration: result.actionNarration,
    ambientNarration: result.ambientNarration,
  });
  const visibleText = presented.map((node) => node.content).join('\n');
  assert.equal((visibleText.match(/最后问一次/g) ?? []).length, 1);
  assert.equal((visibleText.match(/钥匙在锁芯/g) ?? []).length, 1);
  console.log('confirmedTurnNarrator: disjoint action and ambient projections passed');
}

async function testUnconfirmedEnvironmentalAbsenceIsRejected() {
  const state = createInitialGameState();
  const value = resolution(state);
  value.plan.actions = [{
    id: 'wait-at-door', raw: '保持安静', intent: 'wait', target: 'self',
    method: '等待', confidence: 1, timeCost: 1, noise: 0, risk: 'low',
  }];
  value.playerResult = {
    ...value.playerResult,
    text: '你保持安静，继续关注周围。',
    events: [{
      kind: 'action', subject: 'player', summary: '你保持安静，继续关注周围。',
      sensoryHints: [], visibility: 'player',
    }],
    domainEvents: [],
  } as TurnResolution['playerResult'];
  value.killerStrategy.type = 'simplified_storylet_result';
  value.killerResult.events = [{
    kind: 'message', subject: 'chen_huaimin', summary: '陈怀民在门外最后质问。',
    sensoryHints: [], visibility: 'player',
  }];
  value.ambientNarration = { title: '门外动静', text: '陈怀民在门外最后质问。' };

  const result = await narrateConfirmedTurn(value, {
    narrateAction: async () => ({
      title: '行动结果',
      text: '你保持安静，此后约十分钟里，门外没有传来新的声响。',
    }),
  });
  assert.equal(result.actionNarration?.text, '你保持安静，继续关注周围。');
  assert.ok(result.warnings.some((warning) => warning.includes('unconfirmed environmental absence')));

  const withBatteryCopy = await narrateConfirmedTurn(value, {
    narrateAction: async () => ({
      title: '行动结果',
      text: '你保持安静，手机电量还有。',
    }),
  });
  assert.equal(withBatteryCopy.actionNarration?.text, '你保持安静，继续关注周围。');
  assert.ok(withBatteryCopy.warnings.some((warning) => warning.includes('irrelevant phone battery narration')));

  const taintedResolution = structuredClone(value);
  taintedResolution.playerResult.text = '玩家把功能正常、电量充足的手机移到门边，随后保持安静。';
  const taintedFallback = await narrateConfirmedTurn(taintedResolution, {
    narrateAction: async () => ({
      title: '行动结果',
      text: '玩家把功能正常、电量充足的手机移到门边。',
    }),
  });
  assert.equal(taintedFallback.actionNarration?.text, '你保持安静并继续观察。');
  assert.doesNotMatch(taintedFallback.actionNarration?.text ?? '', /电量|电池/);

  const falseSilence = await narrateConfirmedTurn(value, {
    narrateAction: async () => ({
      title: '行动结果',
      text: '你发出了询问，暂时没有新的回复。',
    }),
  });
  assert.equal(falseSilence.actionNarration?.text, '你保持安静，继续关注周围。');
  assert.ok(falseSilence.warnings.some((warning) => warning.includes('unconfirmed communication silence')));
  console.log('confirmedTurnNarrator: environmental absence and battery copy rejected passed');
}

await testNoAmbientCallWithoutConfirmedAmbientFacts();
await testUnconfirmedEnvironmentalAbsenceIsRejected();
await testActionAndAmbientUseDisjointFactProjections();
await testAuthoredStoryletAmbientIsNotRewritten();
await testOpeningAndInspectionAreNotDuplicated();
await testConfirmedStoryletReplyOverridesImprovisedNpcReply();
testEmptyAmbientDoesNotCreateFrontendNode();
console.log('confirmedTurnNarrator.simplified.test.ts passed');
