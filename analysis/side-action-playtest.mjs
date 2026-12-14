import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';

const base = process.env.PLAYTEST_BASE_URL ?? 'http://127.0.0.1:8788';
const gameSessionId = `side-action-${Date.now()}`;
const records = [];

async function waitForServer() {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try {
      if ((await fetch(`${base}/health`, { signal: AbortSignal.timeout(1000) })).ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('Server did not become ready');
}

async function post(input, state, inputStateVersion = 0) {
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
  records.push({
    input,
    status: response.status,
    time: body.time,
    route: body.coreState?.route,
    ending: body.ending,
    story: body.storyLog,
    fallback: body.coordination?.legacyMainPathExit,
    serviceTraces: body.storyletRuntime?.systemSelected,
  });
  console.log(JSON.stringify(records.at(-1), null, 2));
  assert.equal(response.status, 200);
  assert.ok(body.coreState);
  return body;
}

await waitForServer();
const bootstrap = await post('', undefined);
const secondLoop = { ...bootstrap.coreState, run: 2 };
const opened = await post('打开包裹，仔细看看里面有什么', secondLoop);
const before = opened.coreState;
const body = await post(
  '我打开手机豆包，把包裹里面的小药片拍给豆包，想知道这是什么东西',
  before,
  opened.outputStateVersion,
);

const visibleText = body.storyLog.map((node) => node.content).join('\n');
assert.doesNotMatch(visibleText, /行动尚未确认/);
assert.match(visibleText, /豆包/);
assert.match(visibleText, /泡罩包装|无法可靠识别|无法仅凭/);
assert.equal(body.coordination.legacyMainPathExit.status, 'committed');
assert.equal(body.coreState.route, before.route);
assert.equal(body.ending, null);
assert.deepEqual(body.coreState.killerKnowledge, before.killerKnowledge);
assert.ok(body.coreState.minute > before.minute, 'a completed side action consumes game time');
assert.ok(Object.values(body.coreState.assets).some((asset) => (
  asset.kind === 'image'
  && asset.sourceEntityIds.includes('package_medicine_blister')
  && asset.accessibleToActorIds.includes('external_assistant')
)), 'the pill photo must be created and delivered to the external service');
if (body.storyletRuntime) {
  assert.ok(body.storyletRuntime.systemSelected.some((id) => (
    id.startsWith('service.external_assistant.')
  )), 'the external response must be Host/system-owned');
  assert.ok(!body.storyletRuntime.directorSelected.some((id) => (
    id.startsWith('service.external_assistant.')
  )), 'the director must not own external-service responses');
}

await writeFile(new URL('./side-action-playtest.json', import.meta.url), JSON.stringify(records, null, 2));
console.log('side-action-playtest: all checks passed');
