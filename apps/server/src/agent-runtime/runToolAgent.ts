import type OpenAI from 'openai';
import type { AiRole } from '../ai/roleConfig';
import type { ToolRuntime } from './toolRuntime';
import type { AgentRunResult, ToolCallContext, ToolCompletion, ToolTraceEntry } from './types';
import { parseDsmlToolCalls } from './dsmlToolCalls';

export async function runToolAgent<T>(input: {
  role: AiRole;
  instructions: string;
  user: unknown;
  context: ToolCallContext;
  runtime: ToolRuntime;
  complete: ToolCompletion;
  parseOutput: (text: string) => T;
  maxModelCalls?: number;
  maxToolCalls?: number;
  maxTokens?: number;
  temperature?: number;
  signal?: AbortSignal;
}): Promise<AgentRunResult<T>> {
  const {
    role, instructions, user, context, runtime, complete, parseOutput,
  } = input;
  const maxModelCalls = input.maxModelCalls ?? 2;
  context.remainingToolCalls = input.maxToolCalls ?? 4;
  const toolBudget = context.remainingToolCalls;
  const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
    { role: 'system', content: instructions },
    { role: 'user', content: JSON.stringify(user, null, 2) },
  ];
  const traces: ToolTraceEntry[] = [];

  for (let modelCall = 1; modelCall <= maxModelCalls; modelCall += 1) {
    const tools = modelCall === maxModelCalls ? [] : runtime.listForCaller(context.caller).map((definition) => ({
      type: 'function' as const,
      function: {
        name: definition.name,
        description: definition.description,
        parameters: definition.parameters,
      },
    }));
    const message = await complete(role, messages, tools, {
      temperature: input.temperature ?? 0.1,
      maxTokens: input.maxTokens,
      signal: input.signal,
    });
    if (!message) throw new Error(`${context.caller} returned an empty assistant message.`);
    const toolCalls = message.tool_calls?.length
      ? message.tool_calls
      : parseDsmlToolCalls(message.content ?? '').map((call, index) => ({
          ...call,
          id: `dsml-${modelCall}-${index + 1}`,
        }));
    messages.push(toolCalls === message.tool_calls
      ? message
      : { ...message, tool_calls: toolCalls });

    if (toolCalls.length > 0) {
      for (const call of toolCalls) {
        const args = parseArguments(call.function.arguments);
        const invocation = await runtime.invoke(call.function.name, args, context);
        traces.push(invocation.trace);
        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          content: JSON.stringify(invocation.result),
        });
      }
      continue;
    }

    const text = message.content?.trim();
    if (!text) throw new Error(`${context.caller} returned neither tool calls nor final content.`);
    try {
      return {
        data: parseOutput(text),
        rawText: text,
        modelCalls: modelCall,
        toolCalls: toolBudget - context.remainingToolCalls,
        traces,
      };
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      if (modelCall < maxModelCalls) {
        messages.push({
          role: 'user',
          content: `The previous final response could not be parsed: ${detail}. Return only the required bare JSON object. Do not use DSML, Markdown, or explanatory text.`,
        });
        continue;
      }
      const rawContent = text.slice(0, 4_000);
      throw new AgentRunError(
        `${context.caller} failed to parse final content: ${detail}; rawContent=${rawContent}`,
        modelCall,
        toolBudget - context.remainingToolCalls,
        traces,
      );
    }
  }

  throw new AgentRunError(
    `${context.caller} exceeded the model-call budget of ${maxModelCalls}.`,
    maxModelCalls,
    toolBudget - context.remainingToolCalls,
    traces,
  );
}

export class AgentRunError extends Error {
  constructor(
    message: string,
    readonly modelCalls: number,
    readonly toolCalls: number,
    readonly traces: ToolTraceEntry[],
  ) {
    super(message);
    this.name = 'AgentRunError';
  }
}

function parseArguments(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw || '{}') as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Tool arguments must be a JSON object.');
    }
    return parsed as Record<string, unknown>;
  } catch (error) {
    throw new Error(`Invalid tool arguments: ${error instanceof Error ? error.message : String(error)}`);
  }
}
