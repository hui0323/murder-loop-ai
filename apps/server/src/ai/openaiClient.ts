import OpenAI from 'openai';
import { env } from '../env';
import { createKeyPicker } from './apiKeyPool';
import { configForRole, type AiProvider, type AiRole } from './roleConfig';
import { extractJson } from './unwrapJsonObject';
import { errorLogStore } from '../logging/errorLogStore';

export interface CompletionOptions {
  modelOverride?: string;
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
  thinking?: 'enabled' | 'disabled';
}

const pickApiKey = createKeyPicker(env.deepseekApiKeys);

function configFor(provider: AiProvider, modelOverride?: string) {
  if (provider === 'deepseek') return { apiKey: pickApiKey(provider, env.deepseekApiKey), baseURL: env.deepseekBaseUrl, model: modelOverride || env.deepseekModel };
  if (provider === 'deepseek_killer') return { apiKey: pickApiKey(provider, env.deepseekKillerApiKey || env.deepseekApiKey), baseURL: env.deepseekKillerBaseUrl, model: modelOverride || env.deepseekKillerModel };
  if (provider === 'deepseek_narrator') return { apiKey: pickApiKey(provider, env.deepseekNarratorApiKey || env.deepseekApiKey), baseURL: env.deepseekNarratorBaseUrl, model: modelOverride || env.deepseekNarratorModel };
  if (provider === 'deepseek_npc') return { apiKey: pickApiKey(provider, env.deepseekNpcApiKey || env.deepseekApiKey), baseURL: env.deepseekNpcBaseUrl, model: modelOverride || env.deepseekNpcModel };
  if (provider === 'deepseek_recap') return { apiKey: pickApiKey(provider, env.deepseekRecapApiKey || env.deepseekApiKey), baseURL: env.deepseekRecapBaseUrl, model: modelOverride || env.deepseekRecapModel };
  if (provider === 'duckingmind') return { apiKey: env.duckingmindApiKey || env.openaiApiKey, baseURL: env.duckingmindBaseUrl, model: modelOverride || env.duckingmindModel };
  return { apiKey: env.openaiApiKey, baseURL: env.openaiBaseUrl, model: modelOverride || env.openaiModel };
}

function defaultTemperature(provider: AiProvider) {
  if (provider === 'deepseek' || provider === 'deepseek_killer' || provider === 'deepseek_narrator' || provider === 'deepseek_npc' || provider === 'deepseek_recap') return 0.35;
  return 0.68;
}

export async function completeJson<T>(provider: AiProvider, system: string, user: unknown, options: CompletionOptions = {}): Promise<T | null> {
  const config = configFor(provider, options.modelOverride);
  if (!config.apiKey) return null;

  const client = new OpenAI({ apiKey: config.apiKey, baseURL: config.baseURL });
  const request = {
    model: config.model,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: JSON.stringify(user, null, 2) },
    ],
    response_format: { type: 'json_object' },
    temperature: options.temperature ?? defaultTemperature(provider),
    max_tokens: options.maxTokens,
    ...(options.thinking ? { thinking: { type: options.thinking } } : {}),
  } as OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming;
  try {
    const completion = await client.chat.completions.create(
      request,
      options.signal ? { signal: options.signal } : undefined,
    );

    const content = completion.choices[0]?.message?.content;
    if (!content) return null;

    // 先用 extractJson 裁剪出合法 JSON，避免 AI 在 JSON 外包裹 markdown 或说明文字
    const json = extractJson(content);
    if (!json) return null;
    return JSON.parse(json) as T;
  } catch (error) {
    errorLogStore.error({
      event: 'ai.completion_failed',
      stage: 'ai_completion',
      message: 'AI completion or response parsing failed.',
      error,
      details: {
        provider,
        model: config.model,
      },
    });
    throw error;
  }
}

export async function completeRoleJson<T>(role: AiRole, system: string, user: unknown, options: Omit<CompletionOptions, 'modelOverride'> = {}): Promise<T | null> {
  const config = configForRole(role);
  return completeJson<T>(config.provider, system, user, {
    ...options,
    modelOverride: config.modelOverride,
  });
}

export async function completeRoleWithTools(
  role: AiRole,
  messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[],
  tools: OpenAI.Chat.Completions.ChatCompletionTool[],
  options: {
    temperature: number;
    maxTokens?: number;
    signal?: AbortSignal;
  },
): Promise<OpenAI.Chat.Completions.ChatCompletionMessage> {
  const roleConfig = configForRole(role);
  const config = configFor(roleConfig.provider, roleConfig.modelOverride);
  if (!config.apiKey) throw new Error(`No API key configured for ${roleConfig.provider}.`);
  const client = new OpenAI({ apiKey: config.apiKey, baseURL: config.baseURL });
  try {
    const completion = await client.chat.completions.create({
      model: config.model,
      messages,
      tools,
      tool_choice: 'auto',
      parallel_tool_calls: false,
      temperature: options.temperature,
      max_tokens: options.maxTokens,
    }, options.signal ? { signal: options.signal } : undefined);
    const message = completion.choices[0]?.message;
    if (!message) throw new Error(`${role} returned no assistant message while using tools.`);
    return message;
  } catch (error) {
    errorLogStore.error({
      event: 'ai.tool_completion_failed',
      stage: 'ai_tool_completion',
      message: 'AI tool completion failed.',
      error,
      details: {
        role,
        provider: roleConfig.provider,
        model: config.model,
      },
    });
    throw error;
  }
}
