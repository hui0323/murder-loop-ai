import assert from 'node:assert/strict';
import { NarrationSchema } from '@murder-loop-ai/ai-contracts';
import { normalizeNarrationOptionalFields } from './harnessAiAdapters';

const narrationWithStringClue = {
  title: '照片和消息已送达',
  text: '你拍下包裹照片并发送给林越。',
  clue: '包裹照片已经备份',
};
const normalized = NarrationSchema.safeParse(
  normalizeNarrationOptionalFields(narrationWithStringClue),
);
assert.equal(normalized.success, true, 'a malformed optional clue must not discard valid narration');
if (normalized.success) assert.equal(normalized.data.clue, undefined);

for (const malformedClue of [
  ['包裹照片已经备份'],
  { title: '包裹照片', detail: '缺少 ID 和权重。' },
]) {
  const result = NarrationSchema.safeParse(normalizeNarrationOptionalFields({
    ...narrationWithStringClue,
    clue: malformedClue,
  }));
  assert.equal(result.success, true, 'every malformed optional clue shape must be isolated');
  if (result.success) assert.equal(result.data.clue, undefined);
}

const validClue = {
  id: 'package_photo',
  title: '包裹照片',
  detail: '包裹面单已经拍入照片。',
  weight: 6,
};
const preserved = NarrationSchema.safeParse(normalizeNarrationOptionalFields({
  ...narrationWithStringClue,
  clue: validClue,
}));
assert.equal(preserved.success, true);
if (preserved.success) assert.deepEqual(preserved.data.clue, validClue);

assert.equal(normalizeNarrationOptionalFields(null), null);
assert.equal(normalizeNarrationOptionalFields('invalid'), 'invalid');
console.log('harnessAiAdapters: narration optional-field normalization passed');
