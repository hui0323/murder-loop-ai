import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';

const base = 'http://127.0.0.1:8790';
const session = `repeat-${Date.now()}`;
const results = [];
for (let attempt = 0; attempt < 40; attempt += 1) {
  try {
    if ((await fetch(`${base}/health`, { signal: AbortSignal.timeout(1000) })).ok) break;
  } catch {}
  await new Promise((resolve) => setTimeout(resolve, 250));
}
let state;
let version = 0;
for (const input of ['打开包裹，仔细看看里面有什么', '包裹里面只有账单吗？我想看看除了这个还有什么']) {
  const response = await fetch(`${base}/api/harness/turn`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ operation: 'turn', input, state, gameSessionId: session, inputStateVersion: version }),
    signal: AbortSignal.timeout(180_000),
  });
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.ok(body.coreState);
  state = body.coreState;
  version = body.outputStateVersion;
  results.push({ input, story: body.storyLog, coreState: state });
}
const secondText = results[1].story.map((node) => node.content).join('\n');
assert.ok(/已经知道|没有(?:其他|别的)[^。\n]*(?:物品|东西)/.test(secondText), secondText);
assert.ok(!secondText.includes('获得线索'), secondText);
assert.ok(!secondText.includes('旧笔记本夹层里藏着'), secondText);
await writeFile(new URL('./repeated-inspection.json', import.meta.url), JSON.stringify(results, null, 2));
console.log(JSON.stringify(results.map((result) => ({ input: result.input, story: result.story })), null, 2));
