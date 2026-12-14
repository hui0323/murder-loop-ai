import { readFile, writeFile } from 'node:fs/promises';

const clueSource = await readFile(new URL('../packages/content/src/clues.ts', import.meta.url), 'utf8');
const knowledgeSource = await readFile(new URL('../packages/game-core/src/knowledge/knowledgeDefinitions.ts', import.meta.url), 'utf8');
const clueIds = new Set([...clueSource.matchAll(/^  ([a-z0-9_]+): \{/gm)].map((match) => match[1]));
const referencedIds = [...new Set([...knowledgeSource.matchAll(/clue\('([^']+)'\)/g)].map((match) => match[1]))].sort();
const missing = referencedIds.filter((id) => !clueIds.has(id));
const available = referencedIds.filter((id) => clueIds.has(id));
const unused = [...clueIds].filter((id) => !referencedIds.includes(id)).sort();
const result = {
  clueTemplateCount: clueIds.size,
  knowledgeReferencedClueCount: referencedIds.length,
  availableReferencedClues: available,
  missingReferencedClues: missing,
  missingReferencedClueCount: missing.length,
  clueTemplatesNotUsedByKnowledge: unused,
};
await writeFile(new URL('./story-coverage.json', import.meta.url), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
