import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';

const base = process.env.FOUNDATION_BASE_URL ?? 'http://127.0.0.1:8788';
const results = [];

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

async function post({ session, input, state, version }) {
  const response = await fetch(`${base}/api/harness/turn`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      operation: 'turn', input, state,
      gameSessionId: session,
      inputStateVersion: version,
      recommendationsEnabled: true,
    }),
    signal: AbortSignal.timeout(180_000),
  });
  const body = await response.json();
  const result = {
    session, input, status: response.status,
    time: body.time,
    story: body.storyLog?.map((node) => ({ type: node.type, content: node.content })),
    recommendations: body.storyLog?.flatMap((node) => node.recommendedActions ?? []).map((action) => action.label),
    ending: body.ending,
    endingReason: body.coreState?.endingReason,
    phoneBattery: body.coreState?.phoneBattery,
    storyFlags: body.coreState?.storyFlags,
    fallback: body.coordination?.legacyMainPathExit?.status,
  };
  results.push(result);
  await writeFile(new URL('./foundation-playtest-progress.json', import.meta.url), JSON.stringify(results, null, 2));
  console.log(JSON.stringify(result, null, 2));
  assert.equal(response.status, 200);
  assert.ok(body.coreState);
  return body;
}

await waitForServer();
const session = `foundation-${Date.now()}`;
let state;
let version = 0;
let body = await post({
  session,
  input: '我隔门质问门外的人，你是谁，你在我门外干什么',
  state,
  version,
});
const firstText = body.storyLog.map((node) => node.content).join('\n');
assert.ok(firstText.includes('门外'));
assert.ok(firstText.includes('我是房东'));
assert.ok(!firstText.includes('屏幕显示已发送'));
assert.ok(!firstText.includes('手机消息'));
assert.ok(!firstText.includes('电量'));
state = body.coreState;
version = body.outputStateVersion;

const previousTime = state.minute;
body = await post({ session, input: '我现在不知道怎么办', state, version });
assert.equal(body.coreState.minute, previousTime, 'guidance must not consume time');
assert.ok(body.storyLog.some((node) => node.content.includes('目前') || node.content.includes('进度')));
assert.ok(body.storyLog.some((node) => (node.recommendedActions?.length ?? 0) > 0));
state = body.coreState;
version = body.outputStateVersion;
state.minute = 23 * 60 + 40;
state.run = 1;
state.room.front_door.state.locked = false;
state.room.front_door.state.chainLocked = false;
state.room.front_door.state.barricaded = false;
state.ending = null;
state.endingReason = null;

body = await post({ session: `${session}-death`, input: '继续等待门外变化', state, version: 0 });
assert.ok(body.storyLog.some((node) => node.content.includes('最后问一次')));
assert.equal(body.ending, null);
state = body.coreState;
version = body.outputStateVersion;

body = await post({ session: `${session}-death`, input: '继续等待', state, version });
assert.equal(body.ending, 'death');
assert.ok(body.storyLog.some((node) => /一直没有反锁|没有同时完成门锁和门链/.test(node.content)));
assert.ok(!body.storyLog.some((node) => node.content.includes('电量')));

state.room.front_door.state.locked = true;
state.room.front_door.state.chainLocked = true;
state.room.front_door.state.barricaded = true;
state.ending = null;
state.endingReason = null;
state.phase = 'pre_2347_countdown';
body = await post({ session: `${session}-survive`, input: '继续保持防守直到23:47', state, version: 0 });
assert.notEqual(body.ending, 'death');
assert.equal(body.ending, 'escaped_no_evidence');

await writeFile(new URL('./foundation-playtest.json', import.meta.url), JSON.stringify(results, null, 2));
console.log('foundation-playtest: all checks passed');
