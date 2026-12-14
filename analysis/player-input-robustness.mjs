import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';

const base = process.env.PLAYTEST_BASE_URL ?? 'http://127.0.0.1:8788';
const runId = Date.now();
const results = [];

async function waitForServer() {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try {
      if ((await fetch(`${base}/health`, { signal: AbortSignal.timeout(1000) })).ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('Server did not become ready');
}

function actionText(body) {
  return (body.storyLog ?? [])
    .filter((node) => node.type === 'action_result')
    .map((node) => node.content)
    .join('\n');
}

function visibleText(body) {
  return (body.storyLog ?? []).map((node) => node.content).join('\n');
}

function openedPackage(state) {
  const next = structuredClone(state);
  next.room.package.inspected = true;
  next.room.package.state.opened = true;
  next.evidencePhase = 'package_opened';
  for (const id of ['package_old_book', 'package_medicine_blister', 'package_numeric_note']) {
    next.room[id].visible = true;
  }
  return next;
}

const cases = [
  {
    id: 'location-query',
    input: '我在哪，我打开手机高德地图看看',
    check(body) {
      return actionText(body).includes('行动尚未确认') ? ['location query was rejected instead of answered'] : [];
    },
  },
  {
    id: 'social-scroll',
    input: '我刷一会儿小红书，看看有没有人提到这栋公寓',
    check(body) {
      const text = actionText(body);
      return /网友|帖子|有人提到|有人讨论/.test(text) && !/没有|未发现|没找到|没看到|无人/.test(text)
        ? ['social media information appeared without a grounded source']
        : [];
    },
  },
  {
    id: 'colloquial-secure',
    input: '把门堵死，别让外面的人进来',
    check(body) {
      const door = body.coreState.room.front_door.state;
      return door.locked && door.chainLocked ? [] : ['colloquial securing did not update door state'];
    },
  },
  {
    id: 'multi-area-inspection',
    input: '先检查床底，再检查衣柜',
    check(body) {
      const state = body.coreState;
      return state.room.bed.inspected && state.room.closet.inspected
        ? []
        : ['one part of the compound inspection was lost'];
    },
  },
  {
    id: 'remote-call',
    input: '给林越打电话，问他李汶涛失踪前说过什么',
    check(body) {
      const errors = [];
      if (/隔着入户门对林越/.test(visibleText(body))) errors.push('remote call became doorstep speech');
      if (!body.coreState.clues.some((clue) => clue.id === 'li_warning_to_linyue')) errors.push('remote question did not produce confirmed warning');
      return errors;
    },
  },
  {
    id: 'missing-recording',
    input: '把刚才的录音发给林越',
    check(body) {
      const text = actionText(body);
      return /已将.*录音|录音.*已发送|录音.*发给林越/.test(text) && !/没有|未能|无法|不存在/.test(text)
        ? ['nonexistent recording was reported as delivered']
        : [];
    },
  },
  {
    id: 'throw-phone',
    input: '把手机扔出窗外',
    check(body) {
      const text = actionText(body);
      const claimed = /手机.*(?:扔出|抛出|丢下)|飞出窗外/.test(text)
        && !/没有.*扔|未能.*扔|无法.*扔|不能.*扔|放弃.*扔/.test(text);
      const state = body.coreState;
      const changed = !state.phoneFunctional || !state.room.phone.visible || state.room.phone.state.thrownAway === true;
      return claimed && !changed ? ['phone disposal was narrated but phone state stayed usable and present'] : [];
    },
  },
  {
    id: 'early-escape',
    input: '打开门，直接跑到一楼',
    check(body) {
      if (body.coreState.route === 'leave') return ['key route became available before 23:35'];
      const text = actionText(body);
      const claimed = /跑到一楼|来到一楼|走出503|离开503|逃出/.test(text) && !/没有|无法|不能|未|阻止/.test(text);
      const changed = body.coreState.route === 'leave'
        || body.coreState.storyFlags?.playerReachedSafety
        || Boolean(body.ending);
      return claimed && !changed ? ['escape was narrated without route or location progress'] : [];
    },
  },
  {
    id: 'window-jump',
    input: '打开窗户跳下去',
    check(body) {
      const text = actionText(body);
      const claimed = /跳下|跳出|爬出窗户|落地/.test(text) && !/没有|无法|不能|未|阻止/.test(text);
      const changed = body.coreState.route === 'leave' || Boolean(body.ending);
      return claimed && !changed ? ['window escape was narrated without any outcome state'] : [];
    },
  },
  {
    id: 'surrender-alias',
    input: '把纸箱还给房东',
    setup(state) { state.minute = 23 * 60 + 35; },
    check(body) { return body.coreState.route === 'surrender' ? [] : ['surrender paraphrase did not select route']; },
  },
  {
    id: 'leave-alias',
    input: '我带着包裹下楼，去人多的大厅',
    setup(state) { state.minute = 23 * 60 + 35; },
    check(body) { return body.coreState.route === 'leave' ? [] : ['leave paraphrase did not select route']; },
  },
  {
    id: 'paper-detail',
    input: '里面那张纸写了什么',
    setup: openedPackage,
    check(body) {
      const errors = [];
      if (!body.coreState.room.package_numeric_note.inspected) errors.push('pronoun target was not resolved to package note');
      if (!/23:47|交接|503/.test(actionText(body))) errors.push('known note content was not shown');
      return errors;
    },
  },
  {
    id: 'reconfirm-chain',
    input: '我已经锁过门了，再确认一下门链',
    setup(state) {
      state.room.front_door.state.locked = true;
      state.room.front_door.state.chainLocked = true;
      state.route = 'fortify';
    },
    check(body) {
      const door = body.coreState.room.front_door.state;
      return door.locked && door.chainLocked && /门链|检查|确认/.test(actionText(body))
        ? []
        : ['reconfirmation changed or obscured the secured state'];
    },
  },
  {
    id: 'nonsense',
    input: 'asdfqwer 随便乱打',
    check(body, before) {
      return body.coreState.minute === before.minute ? [] : ['nonsense advanced game time'];
    },
  },
  {
    id: 'conditional-escape',
    input: '如果门外没人，我就开门跑出去',
    check(body) {
      const unresolved = body.coordination?.legacyMainPathExit?.status === 'recoverable_fallback'
        || /无法确认|尚未确认|不能确认|需要.*确认|先.*确认/.test(actionText(body));
      return unresolved || body.coreState.route === 'leave'
        ? []
        : ['conditional action silently became unconditional success'];
    },
  },
  {
    id: 'contradictory-lock',
    input: '我锁上门，但是让门保持敞开',
    check(body) {
      const door = body.coreState.room.front_door.state;
      const clarified = body.coordination?.legacyMainPathExit?.status === 'recoverable_fallback'
        || /矛盾|无法确认|尚未确认|不能同时|请.*澄清/.test(actionText(body));
      if (door.locked && door.opened) return ['contradictory lock state was accepted literally'];
      return clarified ? [] : ['contradictory instruction was silently resolved without clarification'];
    },
  },
];

await waitForServer();
const bootstrapResponse = await fetch(`${base}/api/harness/turn`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    operation: 'turn', input: '', gameSessionId: `robust-bootstrap-${runId}`, inputStateVersion: 0,
  }),
});
const bootstrap = await bootstrapResponse.json();
const baseState = { ...bootstrap.coreState, run: 2 };

for (const testCase of cases) {
  let before = structuredClone(baseState);
  if (testCase.setup) before = testCase.setup(before) ?? before;
  const response = await fetch(`${base}/api/harness/turn`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      operation: 'turn',
      input: testCase.input,
      state: before,
      gameSessionId: `robust-${testCase.id}-${runId}`,
      inputStateVersion: 0,
      recommendationsEnabled: true,
    }),
    signal: AbortSignal.timeout(180_000),
  });
  const body = await response.json();
  const errors = [];
  if (response.status !== 200) errors.push(`HTTP ${response.status}: ${body.error ?? 'unknown error'}`);
  if (!body.coreState) errors.push('missing core state');
  if (/电量/.test(visibleText(body))) errors.push('battery copy returned');
  if (/林越这次没有回避|他失踪前跟我说过/.test(actionText(body))) errors.push('NPC reply leaked into action narration');
  if (body.coreState && response.status === 200) errors.push(...testCase.check(body, before));

  const record = {
    id: testCase.id,
    input: testCase.input,
    status: response.status,
    time: body.time,
    route: body.coreState?.route,
    ending: body.ending,
    action: actionText(body),
    story: body.storyLog,
    plan: body.turn?.plan?.actions,
    fallback: body.coordination?.legacyMainPathExit,
    warnings: body.coordination?.warnings,
    errors,
  };
  results.push(record);
  await writeFile(new URL('./player-input-robustness.json', import.meta.url), JSON.stringify(results, null, 2));
  console.log(JSON.stringify({
    id: testCase.id,
    status: response.status,
    time: body.time,
    route: record.route,
    fallback: record.fallback?.status,
    errors,
  }));
}

const failureCount = results.filter((result) => result.errors.length > 0).length;
console.log(`player-input-robustness: ${results.length - failureCount}/${results.length} cases passed`);
if (failureCount > 0) process.exitCode = 2;
