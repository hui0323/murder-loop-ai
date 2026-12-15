import { NarrationSchema } from '@murder-loop-ai/ai-contracts';
import { minuteLabel, type Narration, type NarrationContext } from '@murder-loop-ai/shared';
import { completeRoleWithTools } from '../ai/openaiClient';
import { normalizeNarrationOptionalFields } from '../ai/harnessAiAdapters';
import { createGameToolRuntime } from './gameTools';
import { runToolAgent } from './runToolAgent';
import type { ToolCompletion, ToolTraceEntry } from './types';

export interface NarratorToolResult {
  narration: Narration;
  modelCalls: number;
  traces: ToolTraceEntry[];
}

export async function narrateWithTools(
  context: NarrationContext,
  slot: 'action' | 'ambient',
  complete: ToolCompletion = completeRoleWithTools,
): Promise<NarratorToolResult> {
  const projection = {
    run: context.run,
    minute: context.minute,
    confirmedFacts: context.confirmedFacts,
    confirmedTitles: context.confirmedTitles,
    events: context.events,
  };
  const result = await runToolAgent({
    role: 'narrator',
    instructions: [
      '你是确认后叙事 Agent，只能描述 Host 已提交且当前通道可见的事实。',
      '必须调用 turn_get_committed_projection 获取事实，不得猜测背景、人物、物品、线索、时间或结局。',
      slot === 'action'
        ? '只写玩家行动及直接结果，不写独立的门外、手机或 NPC 事件。'
        : '只写当前环境或 NPC 事件，不复述玩家行动。',
      '可以按需调用 narrative_get_event_detail 查看单个事实，不得调用其他工具。',
      '最终只输出裸 JSON：{"title":"简短标题","text":"简体中文叙事"}。',
      `默认不要写具体钟点，也不要写“时间到了/现在是/时间悄然流逝”。只有已确认事件形成关键时间节点（如23:47交接、警方到达）时才允许提及，且只能使用 ${minuteLabel(context.minute)}；不得输出“第 N 分钟”等内部计数。`,
    ].join('\n'),
    user: {
      slot,
      minute: context.minute,
      instruction: '先读取已提交投影，再生成叙事。',
    },
    context: {
      caller: 'narrator',
      gameSessionId: `run-${context.run}`,
      loopId: `run-${context.run}`,
      turnId: `narration-${context.turnIndex}-${slot}`,
      stateVersion: context.turnIndex,
      traceId: `narration-${context.turnIndex}-${slot}`,
      deadlineAt: Date.now() + 20_000,
      remainingToolCalls: 2,
      state: {} as never,
      committedProjection: projection,
    },
    runtime: createGameToolRuntime(),
    complete,
    parseOutput: (text) => NarrationSchema.parse(normalizeNarrationOptionalFields(JSON.parse(text))),
    maxModelCalls: 3,
    maxToolCalls: 3,
    temperature: slot === 'action' ? 0.25 : 0.45,
  });
  assertNarrationTime(result.data, context);
  return {
    narration: result.data,
    modelCalls: result.modelCalls,
    traces: result.traces,
  };
}

function assertNarrationTime(narration: Narration, context: NarrationContext) {
  const allowed = minuteLabel(context.minute);
  const text = `${narration.title}\n${narration.text}`;
  if (/第\s*\d+\s*分钟/.test(text)) {
    throw new Error('Narration leaked the internal minute counter.');
  }
  const clockMatches = [...text.matchAll(/\b(?:[01]?\d|2[0-3]):[0-5]\d/g)];
  const significantTimeNode = context.minute >= 23 * 60 + 47
    || context.events.some((event) => /警方.*到达|巡逻车.*到达|23:47|交接/.test(event.summary));
  if (clockMatches.length > 0 && !significantTimeNode) {
    throw new Error('Narration includes routine clock time.');
  }
  const invalidClock = clockMatches.some((match) => match[0] !== allowed);
  if (invalidClock) {
    throw new Error(`Narration contains a time other than ${allowed}.`);
  }
}
