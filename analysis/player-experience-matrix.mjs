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

async function save(final = false) {
  await writeFile(
    new URL(`./player-experience-matrix${final ? '' : '-progress'}.json`, import.meta.url),
    JSON.stringify(results, null, 2),
  );
}

function visibleText(body, type) {
  return (body.storyLog ?? [])
    .filter((node) => !type || node.type === type)
    .map((node) => node.content)
    .join('\n');
}

function assertNarrationInvariants(body, scenario, input) {
  const actionText = visibleText(body, 'action_result');
  const allText = visibleText(body);
  const narrativeTexts = (body.storyLog ?? [])
    .filter((node) => node.type === 'narrative')
    .map((node) => node.content.replace(/\s+/g, ''));

  assert.doesNotMatch(
    actionText,
    /钥匙在锁芯里转了一下|陈怀民在门外说：“我最后问一次|林越这次没有回避|他失踪前跟我说过|门外没有[^。！？\n]*声响/,
    `${scenario}: ambient event leaked into action narration for ${input}`,
  );
  assert.doesNotMatch(allText, /隔着入户门对林越/, `${scenario}: remote recipient became doorstep audience`);
  assert.doesNotMatch(allText, /电量/, `${scenario}: passive battery copy returned`);
  assert.ok(
    (allText.match(/我最后问一次，纸箱交不交/g) ?? []).length <= 1,
    `${scenario}: final warning repeated in one turn`,
  );
  assert.equal(
    new Set(narrativeTexts).size,
    narrativeTexts.length,
    `${scenario}: duplicate narrative nodes in one turn`,
  );
}

async function post({ scenario, input = '', state, version = 0, operation = 'turn' }) {
  const response = await fetch(`${base}/api/harness/turn`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      operation,
      input,
      state,
      gameSessionId: `${scenario}-${runId}`,
      inputStateVersion: version,
      recommendationsEnabled: true,
    }),
    signal: AbortSignal.timeout(180_000),
  });
  const body = await response.json();
  const record = {
    scenario,
    operation,
    input,
    status: response.status,
    time: body.time,
    route: body.coreState?.route,
    ending: body.ending,
    endingReason: body.coreState?.endingReason,
    story: body.storyLog,
    clues: body.coreState?.clues?.map((clue) => clue.id),
    warnings: body.coordination?.warnings,
  };
  results.push(record);
  await save();
  console.log(JSON.stringify({
    scenario,
    input,
    status: response.status,
    time: body.time,
    ending: body.ending,
    endingReason: body.coreState?.endingReason,
    warnings: body.coordination?.warnings,
  }));
  assert.equal(response.status, 200, `${scenario}: HTTP failure for ${input}: ${JSON.stringify(body)}`);
  assert.ok(body.coreState, `${scenario}: missing state for ${input}`);
  if (input) assertNarrationInvariants(body, scenario, input);
  return body;
}

async function secondLoopState(scenario) {
  const bootstrap = await post({ scenario: `${scenario}-bootstrap` });
  return { ...bootstrap.coreState, run: 2 };
}

await waitForServer();

// A complete second-loop investigation using only natural player input to advance time.
{
  const scenario = 'matrix-natural-truth';
  let state = await secondLoopState(scenario);
  let version = 0;
  const inputs = [
    '打开包裹，仔细看看里面有什么',
    '给包裹拍张照片，把照片发给林越，让他不要上楼，留在楼下报警',
    '追问林越，李汶涛失踪前到底说过什么？让他别上楼，留在楼下报警',
    '锁好门锁和门链，用椅子抵住入户门',
    '把手机放在门边，打开录音',
  ];

  let body;
  for (const input of inputs) {
    body = await post({ scenario, input, state, version });
    state = body.coreState;
    version = body.outputStateVersion;
    if (input === inputs[0]) {
      assert.equal(state.room.package.state.opened, true);
      assert.equal(state.minute, 23 * 60 + 2, 'opening plus inspection must use semantic action costs');
      assert.doesNotMatch(visibleText(body, 'action_result'), /再次检查/);
      assert.ok(state.clues.some((clue) => clue.id === 'package_contents'));
    }
  }

  for (let index = 0; !body.ending && index < 12; index += 1) {
    body = await post({ scenario, input: '保持安静，继续等待门外的变化', state, version });
    state = body.coreState;
    version = body.outputStateVersion;
  }
  assert.equal(body.ending, 'escaped_with_evidence');
  assert.equal(body.coreState.endingReason, 'police_arrived_with_evidence');
  assert.ok(body.coreState.clues.some((clue) => clue.id === 'handoff_recording'));
}

// Repeated inspection must use current knowledge rather than replay first discovery.
{
  const scenario = 'matrix-repeated-inspection';
  let state = await secondLoopState(scenario);
  let version = 0;
  let body = await post({ scenario, input: '打开包裹，看看里面有什么', state, version });
  state = body.coreState;
  version = body.outputStateVersion;
  const clueCount = state.clues.length;
  body = await post({ scenario, input: '包裹里除了账页还有什么', state, version });
  assert.equal(body.coreState.clues.length, clueCount);
  assert.doesNotMatch(visibleText(body, 'action_result'), /获得线索|再次获得/);
  assert.match(visibleText(body, 'action_result'), /已经知道|除此之外|没有发现其他|没有别的东西|没有新的线索/);
}

// Doorstep speech, remote messaging, non-action input, and guidance must stay distinct.
{
  const scenario = 'matrix-channels-and-guidance';
  let state = await secondLoopState(scenario);
  let version = 0;
  let body = await post({
    scenario,
    input: '我隔门质问门外的人，你是谁，你在我门外干什么',
    state,
    version,
  });
  assert.match(visibleText(body), /【门外动静】[\s\S]*我是房东/);
  assert.doesNotMatch(visibleText(body), /【手机消息】/);
  state = body.coreState;
  version = body.outputStateVersion;

  body = await post({
    scenario,
    input: '追问林越，李汶涛失踪前到底说过什么',
    state,
    version,
  });
  assert.match(visibleText(body, 'action_result'), /发送|发给|消息|送达/);
  assert.match(visibleText(body), /【手机消息】/);
  assert.doesNotMatch(visibleText(body), /隔着入户门对林越/);
  state = body.coreState;
  version = body.outputStateVersion;

  const minuteBeforeGuidance = state.minute;
  body = await post({ scenario, input: '我现在不知道怎么办', state, version });
  assert.equal(body.coreState.minute, minuteBeforeGuidance);
  assert.ok(body.storyLog.some((node) => (node.recommendedActions?.length ?? 0) > 0));
  state = body.coreState;
  version = body.outputStateVersion;

  body = await post({ scenario, input: '？', state, version });
  assert.equal(body.coreState.minute, minuteBeforeGuidance, 'non-action input must not advance time');
  assert.match(visibleText(body, 'action_result'), /没有进行任何行动/);
}

await save(true);
console.log('player-experience-matrix: all checks passed');
