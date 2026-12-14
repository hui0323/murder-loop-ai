import { writeFile } from 'node:fs/promises';

const base = 'http://127.0.0.1:8788';
const gameSessionId = `analysis-real-${Date.now()}`;
const inputs = [
  '打开包裹，仔细看看里面有什么',
  '给包裹拍张照片，把照片发给林越，让他不要上楼，留在楼下报警',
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

async function getJson(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  return response.json();
}

await waitForServer();
let state;
let inputStateVersion = 0;
const results = [];

for (const input of inputs) {
  const startedAt = Date.now();
  const response = await fetch(`${base}/api/harness/turn`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      operation: 'turn',
      input,
      state,
      gameSessionId,
      inputStateVersion,
      recommendationsEnabled: true,
    }),
    signal: AbortSignal.timeout(180_000),
  });
  const body = await response.json();
  const turnId = body.coordination?.shadowRun?.turnId;
  let shadow;
  if (turnId) {
    await new Promise((resolve) => setTimeout(resolve, 750));
    const record = await getJson(`${base}/api/debug/shadow-runs/${turnId}`);
    const report = record.report ?? record;
    shadow = {
      semantic: report.replay?.semantic,
      calls: report.replay?.callRecords,
      selectedProposalIds: report.replay?.arbitration?.selectedProposalIds,
      rejectedProposals: report.replay?.arbitration?.rejectedProposals,
      advisories: report.replay?.arbitration?.advisories,
      fallbackDomains: report.replay?.arbitration?.transition?.fallbackDomains,
      highRiskDecisions: report.replay?.arbitration?.highRiskDecisions,
    };
  }
  results.push({
    input,
    httpStatus: response.status,
    wallMs: Date.now() - startedAt,
    error: body.error,
    outputStateVersion: body.outputStateVersion,
    time: body.time,
    story: body.storyLog?.map((node) => ({ type: node.type, content: node.content })),
    turn: body.turn,
    plan: body.turn?.plan,
    coordination: body.coordination ? {
      warnings: body.coordination.warnings,
      lowRiskTakeover: body.coordination.lowRiskTakeover,
      highRiskTakeover: body.coordination.highRiskTakeover,
      legacyMainPathExit: body.coordination.legacyMainPathExit,
      turnTiming: body.coordination.turnTiming,
    } : undefined,
    clues: body.clues?.map((clue) => clue.title ?? clue.id),
    ending: body.ending,
    shadow,
  });
  if (!response.ok || !body.coreState) break;
  state = body.coreState;
  inputStateVersion = body.outputStateVersion;
}

await writeFile(new URL('./real-playtest.json', import.meta.url), JSON.stringify({ gameSessionId, results }, null, 2));
console.log(JSON.stringify({ gameSessionId, results }, null, 2));
