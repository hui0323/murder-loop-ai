import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';

const base = 'http://127.0.0.1:8788';
let gameSessionId = `simplified-real-${Date.now()}`;
const inputs = [
  '打开包裹，仔细看看里面有什么',
  '给包裹拍张照片，把照片发给林越，让他不要上楼，留在楼下报警',
  '追问林越，李汶涛失踪前到底说过什么？让他别上楼，留在楼下报警',
  '用椅子抵住门，锁好门锁和门链',
  '把手机放在门边，打开录音',
  '保持安静，等到23:47',
];

async function waitForServer() {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const response = await fetch(`${base}/health`, { signal: AbortSignal.timeout(1000) });
      if (response.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('Server did not become ready');
}

await waitForServer();
let state;
let inputStateVersion = 0;
const results = [];

async function post(input) {
  const startedAt = Date.now();
  const response = await fetch(`${base}/api/harness/turn`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      operation: 'turn', input, state, gameSessionId, inputStateVersion,
      recommendationsEnabled: true,
    }),
    signal: AbortSignal.timeout(180_000),
  });
  const body = await response.json();
  results.push({
    input,
    httpStatus: response.status,
    wallMs: Date.now() - startedAt,
    error: body.error,
    time: body.time,
    ending: body.ending,
    endingReason: body.coreState?.endingReason,
    story: body.storyLog?.map((node) => ({ type: node.type, content: node.content })),
    clueIds: body.coreState?.clues?.map((clue) => clue.id),
    storyFlags: body.coreState?.storyFlags,
    recording: body.coreState?.room?.phone?.state?.recording,
    warnings: body.coordination?.warnings,
    fallback: body.coordination?.legacyMainPathExit?.status,
  });
  await writeFile(new URL('./simplified-playtest-progress.json', import.meta.url), JSON.stringify({ gameSessionId, results }, null, 2));
  console.log(JSON.stringify({ input, status: response.status, time: body.time, fallback: body.coordination?.legacyMainPathExit, lowRisk: body.coordination?.lowRiskTakeover, warnings: body.coordination?.warnings }, null, 2));
  assert.equal(response.status, 200, `HTTP failure for ${input}`);
  assert.ok(body.coreState, `Missing state for ${input}`);
  state = body.coreState;
  inputStateVersion = body.outputStateVersion;
  return body;
}

await post('');
state.run = 2;
gameSessionId = `${gameSessionId}-second-loop`;
inputStateVersion = 0;
for (const input of inputs) {
  if (input === inputs.at(-1)) {
    state.minute = 23 * 60 + 46;
    gameSessionId = `${gameSessionId}-deadline`;
    inputStateVersion = 0;
  }
  await post(input);
}

assert.equal(results[1].story.some((node) => node.type === 'narrative' && /两条影子|两个人/.test(node.content)), false, 'invented people returned');
assert.equal(results.at(-1).recording, true, 'recording was not confirmed');
assert.equal(state.ending, 'escaped_with_evidence');
assert.equal(state.endingReason, 'police_arrived_with_evidence');
assert.ok(state.clues.some((clue) => clue.id === 'li_warning_to_linyue'));
assert.ok(state.clues.some((clue) => clue.id === 'handoff_recording'));
assert.equal(state.storyFlags?.evidenceExternalized, true);
assert.equal(state.storyFlags?.handoffRecorded, true);

await writeFile(new URL('./simplified-playtest.json', import.meta.url), JSON.stringify({ gameSessionId, results }, null, 2));
console.log(JSON.stringify({ gameSessionId, results }, null, 2));
