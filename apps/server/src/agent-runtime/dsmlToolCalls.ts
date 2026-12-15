import type OpenAI from 'openai';

export type ParsedDsmlToolCall = NonNullable<
  OpenAI.Chat.Completions.ChatCompletionMessage['tool_calls']
>[number];

export function parseDsmlToolCalls(text: string): ParsedDsmlToolCall[] {
  if (!text.includes('DSML')) return [];
  const normalized = text.replace(/｜/g, '|');
  const calls: ParsedDsmlToolCall[] = [];
  const invokePattern = /<\|+DSML\|+\s*invoke\s+name="([^"]+)"\s*>([\s\S]*?)<\/\|+DSML\|+\s*invoke>/g;

  for (const match of normalized.matchAll(invokePattern)) {
    const [, name, body] = match;
    const parameters: Record<string, unknown> = {};
    const parameterPattern = /<\|+DSML\|+\s*parameter\s+name="([^"]+)"(?:\s+string="(true|false)")?\s*>([\s\S]*?)<\/\|+DSML\|+\s*parameter>/g;
    for (const parameter of body.matchAll(parameterPattern)) {
      const [, parameterName, stringFlag, rawValue] = parameter;
      parameters[parameterName] = parseParameterValue(parameterName, stringFlag, rawValue);
    }
    calls.push({
      id: `dsml-call-${calls.length + 1}`,
      type: 'function',
      function: {
        name,
        arguments: JSON.stringify(parameters),
      },
    });
  }
  return calls;
}

function parseParameterValue(
  name: string,
  stringFlag: string | undefined,
  rawValue: string,
): unknown {
  if (stringFlag === 'true') return rawValue;
  try {
    return JSON.parse(rawValue) as unknown;
  } catch (error) {
    if (stringFlag === undefined) return rawValue;
    throw new Error(
      `Invalid DSML parameter "${name}": ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
