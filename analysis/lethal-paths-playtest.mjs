import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';

const base = process.env.PLAYTEST_BASE_URL ?? 'http://127.0.0.1:8788';
const results = [];
const runId = Date.now();

async function waitForServer() {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try {
      if ((await fetch(`${base}/health`, { signal: AbortSignal.timeout(1000) })).ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('Server did not become ready');
}

async function post({ scenario, input, state, version = 0 }) {
  const response = await fetch(`${base}/api/harness/turn`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      operation: 'turn', input, state, gameSessionId: `${scenario}-${runId}`,
      inputStateVersion: version, recommendationsEnabled: true,
    }),
    signal: AbortSignal.timeout(180_000),
  });
  const body = await response.json();
  const record = {
    scenario, input, status: response.status, time: body.time,
    ending: body.ending, reason: body.coreState?.endingReason,
    policePhase: body.coreState?.policePhase,
    story: body.storyLog?.map((node) => ({ type: node.type, content: node.content })),
    warnings: body.coordination?.warnings,
  };
  results.push(record);
  await writeFile(new URL('./lethal-paths-playtest.json', import.meta.url), JSON.stringify(results, null, 2));
  console.log(JSON.stringify(record, null, 2));
  assert.equal(response.status, 200, `${scenario}: HTTP ${response.status}`);
  assert.ok(body.coreState, `${scenario}: missing state`);
  return body;
}

await waitForServer();
let bootstrap = await post({ scenario: 'lethal-bootstrap', input: '', state: undefined });
const initial = bootstrap.coreState;

function lockedState(barricaded) {
  const state = structuredClone(initial);
  state.run = 2;
  state.minute = 23 * 60 + 40;
  state.route = 'fortify';
  state.room.front_door.state.locked = true;
  state.room.front_door.state.chainLocked = true;
  state.room.front_door.state.barricaded = barricaded;
  state.storyFlags = { 'storylet.chen.final_warning_blocked': true };
  return state;
}

{
  const scenario = 'technical-unlock';
  let body = await post({ scenario, input: '继续等待', state: lockedState(false) });
  assert.equal(body.ending, null);
  assert.match(body.storyLog.map((node) => node.content).join('\n'), /拨动声|锁舌/);
  body = await post({ scenario, input: '继续等待', state: body.coreState, version: body.outputStateVersion });
  assert.equal(body.ending, 'death');
  assert.match(body.storyLog.map((node) => node.content).join('\n'), /门链被隔门割断/);
}

{
  const scenario = 'barricaded-survive';
  let body = await post({ scenario, input: '继续等待', state: lockedState(true) });
  assert.equal(body.ending, null);
  assert.match(body.storyLog.map((node) => node.content).join('\n'), /派出所|接警编号/);
  body = await post({ scenario, input: '继续等待', state: body.coreState, version: body.outputStateVersion });
  assert.notEqual(body.ending, 'death');
}

{
  const scenario = 'fake-police-opened';
  const state = lockedState(true);
  state.policePhase = 'misled';
  state.room.front_door.state.opened = true;
  state.storyFlags['storylet.chen.fake_police_probe'] = true;
  let body = await post({ scenario, input: '继续等待', state });
  assert.equal(body.ending, null);
  body = await post({ scenario, input: '继续等待', state: body.coreState, version: body.outputStateVersion });
  assert.equal(body.ending, 'death');
  assert.match(body.storyLog.map((node) => node.content).join('\n'), /自称警察|接警编号/);
}

{
  const scenario = 'verify-police';
  const state = lockedState(true);
  state.storyFlags['storylet.chen.fake_police_probe'] = true;
  let body = await post({ scenario, input: '我拨打110，核验接警编号和门外警察身份', state });
  assert.equal(body.coreState.policePhase, 'real_police_en_route');
  assert.notEqual(body.ending, 'death');
  body = await post({ scenario, input: '继续等待', state: { ...body.coreState, minute: body.coreState.policeEtaMinute }, version: body.outputStateVersion });
  assert.equal(body.coreState.policePhase, 'arrived');
  assert.notEqual(body.ending, 'death');
}

{
  const scenario = 'dispatch-confirmed';
  const state = structuredClone(initial);
  state.run = 2;
  state.minute = 23 * 60 + 20;
  let body = await post({
    scenario,
    input: '我拨打110，告诉接线员我在青荷公寓503，陈怀民在门外威胁我',
    state,
  });
  assert.equal(body.coreState.policePhase, 'real_police_en_route');
  body = await post({ scenario, input: '继续等待', state: { ...body.coreState, minute: body.coreState.policeEtaMinute }, version: body.outputStateVersion });
  assert.equal(body.coreState.policePhase, 'arrived');
  assert.notEqual(body.ending, 'death');
}

console.log('lethal-paths-playtest: all checks passed');
