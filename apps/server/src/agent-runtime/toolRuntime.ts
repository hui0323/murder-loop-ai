import type {
  ToolCallContext,
  ToolDefinition,
  ToolInvocation,
  ToolResult,
  ToolTraceEntry,
} from './types';

export class ToolRuntime {
  private readonly definitions = new Map<string, ToolDefinition>();
  private readonly cache = new Map<string, ToolResult>();
  private readonly traces: ToolTraceEntry[] = [];

  constructor(definitions: ToolDefinition[], private readonly maxResultChars = 5_000) {
    for (const definition of definitions) {
      if (this.definitions.has(definition.name)) throw new Error(`Duplicate tool: ${definition.name}`);
      this.definitions.set(definition.name, definition);
    }
  }

  listForCaller(caller: ToolCallContext['caller']): ToolDefinition[] {
    return [...this.definitions.values()].filter((definition) => definition.callers.includes(caller));
  }

  getTraces(): ToolTraceEntry[] {
    return [...this.traces];
  }

  async invoke(
    name: string,
    args: Record<string, unknown>,
    context: ToolCallContext,
  ): Promise<ToolInvocation> {
    const startedAt = performance.now();
    const definition = this.definitions.get(name);
    const trace = (ok: boolean, errorCode?: string, cached = false): ToolTraceEntry => ({
      traceId: context.traceId,
      caller: context.caller,
      toolName: name,
      arguments: summarize(args),
      ok,
      errorCode,
      cached,
      durationMs: Math.round(performance.now() - startedAt),
      stateVersion: context.stateVersion,
    });

    const fail = (code: string, message: string, actionHint?: string): ToolInvocation => {
      const result: ToolResult = {
        ok: false,
        error: { code, message, retryable: false, actionHint },
        meta: {
          stateVersion: context.stateVersion,
          visibility: context.caller,
          truncated: false,
          cached: false,
          durationMs: Math.round(performance.now() - startedAt),
        },
      };
      const entry = trace(false, code);
      this.traces.push(entry);
      return { result, trace: entry };
    };

    if (!definition) return fail('TOOL_NOT_FOUND', `未注册工具：${name}`, '请从当前可用工具列表中选择。');
    if (!definition.callers.includes(context.caller)) {
      return fail('TOOL_FORBIDDEN', `${context.caller} 无权调用 ${name}。`);
    }
    if (Date.now() > context.deadlineAt) return fail('DEADLINE_EXPIRED', '本次工具调用已超过截止时间。');
    if (context.remainingToolCalls <= 0) return fail('BUDGET_EXHAUSTED', '本回合工具调用预算已耗尽。');
    const authorizationError = definition.authorize?.(context);
    if (authorizationError) return fail('RESOURCE_FORBIDDEN', authorizationError);

    const fingerprint = `${context.loopId}:${context.turnId}:${context.stateVersion}:${context.caller}:${name}:${JSON.stringify(args)}`;
    const cached = this.cache.get(fingerprint);
    if (cached) {
      const result = {
        ...cached,
        meta: { ...cached.meta, cached: true, durationMs: Math.round(performance.now() - startedAt) },
      };
      const entry = trace(result.ok, result.error?.code, true);
      this.traces.push(entry);
      return { result, trace: entry };
    }

    context.remainingToolCalls -= 1;
    try {
      const remainingMs = Math.max(1, context.deadlineAt - Date.now());
      const timeoutMs = Math.min(3_000, remainingMs);
      const data = await withTimeout(definition.handler(args, context), timeoutMs);
      const capped = capToolData(data, this.maxResultChars);
      const result: ToolResult = {
        ok: true,
        data: capped.data,
        meta: {
          stateVersion: context.stateVersion,
          visibility: context.caller,
          truncated: capped.truncated,
          cached: false,
          durationMs: Math.round(performance.now() - startedAt),
        },
      };
      this.cache.set(fingerprint, result);
      const entry = trace(true);
      this.traces.push(entry);
      return { result, trace: entry };
    } catch (error) {
      return fail(
        error instanceof ToolTimeoutError ? 'TOOL_TIMEOUT' : 'TOOL_EXECUTION_ERROR',
        error instanceof Error ? error.message : String(error),
      );
    }
  }
}

class ToolTimeoutError extends Error {}

async function withTimeout<T>(value: Promise<T> | T, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.resolve(value),
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new ToolTimeoutError(`工具执行超过 ${timeoutMs}ms。`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function capToolData(data: unknown, maxChars: number): { data: unknown; truncated: boolean } {
  const serialized = JSON.stringify(data);
  if (!serialized || serialized.length <= maxChars) return { data, truncated: false };
  return {
    data: {
      truncated: true,
      preview: serialized.slice(0, maxChars),
    },
    truncated: true,
  };
}

function summarize(value: unknown): unknown {
  const serialized = JSON.stringify(value);
  if (!serialized || serialized.length <= 500) return value;
  return { preview: serialized.slice(0, 500), truncated: true };
}
