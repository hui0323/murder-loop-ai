import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';

const base = process.env.PLAYTEST_BASE_URL ?? 'http://127.0.0.1:8788';
const runId = Date.now();
const sessionId = (name) => `${name}-${runId}`;
const results = [];
async function waitForServer() {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try { if ((await fetch(`${base}/health`, { signal: AbortSignal.timeout(1000) })).ok) return; } catch {}
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('Server did not become ready');
}
async function post({ session, input, state, version = 0, operation = 'turn' }) {
  const response = await fetch(`${base}/api/harness/turn`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ operation, input, state, gameSessionId: session, inputStateVersion: version }),
    signal: AbortSignal.timeout(180_000),
  });
  const body = await response.json();
  results.push({ session, operation, input, status: response.status, route: body.coreState?.route, ending: body.ending, reason: body.coreState?.endingReason, story: body.storyLog });
  console.log(JSON.stringify(results.at(-1), null, 2));
  return { ...body, statusCode: response.status };
}
function routeState(baseState, route) {
  return {
    ...structuredClone(baseState),
    run: 2,
    minute: 23 * 60 + 35,
    route: 'undecided',
    ending: null,
    endingReason: null,
    storyFlags: {
      evidenceExternalized: route !== 'surrender',
      'clue.li_warning_to_linyue': route === 'fortify',
    },
  };
}

await waitForServer();
let state;
const bootstrap = await post({ session: `route-${Date.now()}`, input: '', state, version: 0 });
state = bootstrap.coreState;
state.room.package.inspected = true;
state.room.package.state.opened = true;
state.room.package.state.photographed = true;
state.room.phone.state.recording = true;
state.room.front_door.state.locked = false;
state.room.front_door.state.chainLocked = false;

const guidance = await post({ session: sessionId('route-guidance'), input: '我现在不知道怎么办', state: routeState(state, 'fortify'), version: 0 });
const choices = guidance.storyLog.flatMap((node) => node.recommendedActions ?? []).map((action) => action.id);
assert.deepEqual(choices, ['choice.fortify', 'choice.leave', 'choice.surrender']);

const leave = await post({ session: sessionId('route-leave'), input: '带上包裹离开503，前往一楼公共区域', state: routeState(state, 'leave'), version: 0 });
assert.equal(leave.coreState.route, 'leave');
assert.equal(leave.coreState.storyFlags.evidenceExternalized, true);
const leaveEnding = await post({ session: sessionId('route-leave-deadline'), input: '继续等待', state: { ...leave.coreState, minute: 23 * 60 + 46 }, version: 0 });
assert.equal(leaveEnding.ending, 'escaped_with_evidence');

const surrender = await post({ session: sessionId('route-surrender'), input: '把包裹交给陈怀民', state: routeState(state, 'surrender'), version: 0 });
assert.equal(surrender.coreState.route, 'surrender');
const surrenderEnding = await post({ session: sessionId('route-surrender-deadline'), input: '继续等待', state: { ...surrender.coreState, minute: 23 * 60 + 46 }, version: 0 });
assert.equal(surrenderEnding.ending, 'escaped_no_evidence');

const fortify = await post({ session: sessionId('route-fortify'), input: '锁好门锁和门链，用椅子抵住入户门', state: routeState(state, 'fortify'), version: 0 });
assert.equal(fortify.coreState.route, 'fortify');
const truth = await post({ session: sessionId('route-fortify-deadline'), input: '继续等待', state: { ...fortify.coreState, minute: 23 * 60 + 46 }, version: 0 });
assert.equal(truth.ending, 'escaped_with_evidence');
assert.equal(truth.coreState.endingReason, 'police_arrived_with_evidence');
assert.ok(truth.coreState.clues.some((clue) => clue.id === 'handoff_recording'));

const rewound = await post({ session: sessionId('route-leave-deadline'), operation: 'reset_loop', input: '', state: leaveEnding.coreState, version: 1 });
assert.equal(rewound.statusCode, 200);
assert.equal(rewound.coreState.run, 3);
assert.equal(rewound.coreState.route, 'undecided');

const noRewind = await post({ session: sessionId('route-fortify-deadline'), operation: 'reset_loop', input: '', state: truth.coreState, version: 1 });
assert.equal(noRewind.statusCode, 409);
assert.equal(noRewind.error, 'loop_reset_not_allowed');

await writeFile(new URL('./route-playtest.json', import.meta.url), JSON.stringify(results, null, 2));
console.log('route-playtest: all checks passed');
