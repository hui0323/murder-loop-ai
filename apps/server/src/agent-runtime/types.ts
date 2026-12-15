import type OpenAI from 'openai';
import type { GameState } from '@murder-loop-ai/shared';
import type { AiRole } from '../ai/roleConfig';

export type AgentCaller = 'semantic_compiler' | 'director' | 'narrator' | 'killer_policy' | 'host' | 'eval';

export interface ToolCallContext {
  caller: AgentCaller;
  gameSessionId: string;
  loopId: string;
  turnId: string;
  stateVersion: number;
  traceId: string;
  deadlineAt: number;
  remainingToolCalls: number;
  state: GameState;
  committedProjection?: unknown;
}

export interface ToolResult<T = unknown> {
  ok: boolean;
  data?: T;
  error?: {
    code: string;
    message: string;
    retryable: boolean;
    actionHint?: string;
  };
  meta: {
    stateVersion: number;
    visibility: AgentCaller | 'committed';
    truncated: boolean;
    cached: boolean;
    durationMs: number;
  };
}

export interface ToolTraceEntry {
  traceId: string;
  caller: AgentCaller;
  toolName: string;
  arguments: unknown;
  ok: boolean;
  errorCode?: string;
  cached: boolean;
  durationMs: number;
  stateVersion: number;
}

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  callers: ReadonlyArray<AgentCaller>;
  authorize?: (context: ToolCallContext) => string | undefined;
  handler: (args: Record<string, unknown>, context: ToolCallContext) => unknown | Promise<unknown>;
}

export interface ToolInvocation {
  result: ToolResult;
  trace: ToolTraceEntry;
}

export type ToolCompletion = (
  role: AiRole,
  messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[],
  tools: OpenAI.Chat.Completions.ChatCompletionTool[],
  options: {
    temperature: number;
    maxTokens?: number;
    signal?: AbortSignal;
  },
) => Promise<OpenAI.Chat.Completions.ChatCompletionMessage>;

export interface AgentRunResult<T> {
  data: T;
  rawText: string;
  modelCalls: number;
  toolCalls: number;
  traces: ToolTraceEntry[];
}
