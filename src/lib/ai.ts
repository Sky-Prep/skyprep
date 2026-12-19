import type { AiAttachment, AiProvider, Difficulty, GeneratedQuestion, QuestionType } from '../types';
import { randomizeChoices, truncate } from './utils';
import { WEBLLM_MODELS, localAiChat } from './localAi';
import { boardContextForSubject } from './boardBlueprint';
import { getSupabase, SUPABASE_READY } from './supabase';
import { youtubeVideoId } from './youtube';

export interface AiMessage {
  role: 'user' | 'assistant';
  content: string;
  attachments?: AiAttachment[];
}

const IMAGE_DATA_URL = /^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i;

function attachmentImage(attachment: AiAttachment): { mime: string; data: string } | null {
  if (attachment.kind !== 'image' || !attachment.dataUrl) return null;
  const match = IMAGE_DATA_URL.exec(attachment.dataUrl);
  return match ? { mime: match[1], data: match[2] } : null;
}

function messageImages(message: AiMessage): Array<{ mime: string; data: string }> {
  return (message.attachments ?? [])
    .map(attachmentImage)
    .filter((image): image is { mime: string; data: string } => image !== null)
    .slice(0, 4);
}

function messageText(message: AiMessage): string {
  const documents = (message.attachments ?? [])
    .filter((attachment) => attachment.kind === 'document' && attachment.text?.trim())
    .map((attachment) => {
      const note = attachment.truncated ? ' (first part only)' : '';
      return `ATTACHED DOCUMENT: ${attachment.name}${note}\n${attachment.text!.trim()}`;
    });
  return [message.content.trim(), ...documents].filter(Boolean).join('\n\n');
}

function hasReadableContent(message: AiMessage): boolean {
  return Boolean(message.content.trim() || message.attachments?.some((attachment) => (
    attachment.kind === 'image' ? Boolean(attachment.dataUrl) : Boolean(attachment.text?.trim())
  )));
}

export interface AiConfig {
  provider: AiProvider;
  apiKey: string;
  model: string;
  baseUrl?: string;
}

export interface AiProviderInfo {
  value: AiProvider;
  label: string;
  hint: string;
  defaultBaseUrl?: string;
  defaultModel?: string;
  models?: string[];
  requiresKey: boolean;
  local?: boolean;
  keyUrl?: string;
}

export const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';
export const DEFAULT_OPENAI_BASE_URL = 'https://api.openai.com/v1';
export const GROQ_BASE_URL = 'https://api.groq.com/openai/v1';
export const ANTHROPIC_BASE_URL = 'https://api.anthropic.com/v1';
export const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1';
export const MISTRAL_BASE_URL = 'https://api.mistral.ai/v1';
export const CEREBRAS_BASE_URL = 'https://api.cerebras.ai/v1';
export const TOGETHER_BASE_URL = 'https://api.together.xyz/v1';
export const DEEPSEEK_BASE_URL = 'https://api.deepseek.com/v1';
export const XAI_BASE_URL = 'https://api.x.ai/v1';
export const OLLAMA_BASE_URL = 'http://localhost:11434/v1';
export const LMSTUDIO_BASE_URL = 'http://localhost:1234/v1';

export const DEFAULT_GROQ_MODEL = 'llama-3.3-70b-versatile';
export const GROQ_MODELS = [
  'llama-3.3-70b-versatile',
  'llama-3.1-8b-instant',
  'openai/gpt-oss-120b',
  'openai/gpt-oss-20b',
  'meta-llama/llama-4-scout-17b-16e-instruct',
  'meta-llama/llama-4-maverick-17b-128e-instruct',
  'qwen/qwen3-32b',
];
export const OPENAI_MODELS = [
  'gpt-4o-mini',
  'gpt-4o',
  'gpt-4.1-mini',
  'gpt-4.1',
  'o4-mini',
  'o3-mini',
];
export const ANTHROPIC_MODELS = [
  'claude-sonnet-4-5',
  'claude-haiku-4-5',
  'claude-opus-4-1',
  'claude-3-7-sonnet-latest',
  'claude-3-5-haiku-latest',
];
export const OPENROUTER_MODELS = [
  'openai/gpt-4o-mini',
  'anthropic/claude-sonnet-4.5',
  'google/gemini-2.5-flash',
  'meta-llama/llama-3.3-70b-instruct',
  'deepseek/deepseek-chat',
];
export const MISTRAL_MODELS = [
  'mistral-large-latest',
  'mistral-medium-latest',
  'mistral-small-latest',
  'open-mistral-nemo',
];
export const CEREBRAS_MODELS = [
  'llama-3.3-70b',
  'llama-3.1-8b',
  'qwen-3-32b',
  'gpt-oss-120b',
];
export const TOGETHER_MODELS = [
  'meta-llama/Llama-3.3-70B-Instruct-Turbo',
  'meta-llama/Meta-Llama-3.1-8B-Instruct-Turbo',
  'Qwen/Qwen2.5-72B-Instruct-Turbo',
  'deepseek-ai/DeepSeek-V3',
];
export const DEEPSEEK_MODELS = ['deepseek-chat', 'deepseek-reasoner'];
export const XAI_MODELS = ['grok-4', 'grok-3', 'grok-3-mini', 'grok-2-latest'];
export const OLLAMA_MODELS = ['llama3.2', 'qwen2.5', 'mistral', 'gemma3', 'phi4'];
export const LMSTUDIO_MODELS = ['local-model'];
export const DEFAULT_GEMINI_MODEL = 'gemini-3.8-flash';
export const GEMINI_MODELS = [
  'gemini-3.8-flash',
  'gemini-3.7-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-3.1-flash-lite-preview',
  'gemini-3-flash-preview',
  'gemini-3.1-pro-preview',
  'gemini-3.1-pro-preview-customtools',
  'gemini-flash-latest',
  'gemini-flash-lite-latest',
  'gemini-pro-latest',
  'gemini-4-argon',
  'gemini-4-carbon',
  'gemini-4-hydrogen',
  'gemini-omni-1.2-flash',
  'gemini-omni-1.1-flash',
  'gemini-omni-flash-preview',
  'gemini-decision-1',
  'gemini-exp-1206',
  'gemini-exp-1114',
  'gemini-robotics-er-2-preview',
];

export const AI_PROVIDERS: AiProviderInfo[] = [
  {
    value: 'webllm',
    label: 'Built-in on-device AI',
    hint: 'Free and unlimited. Downloads one open-source model once, then works offline. No key needed.',
    defaultModel: WEBLLM_MODELS[0],
    models: [...WEBLLM_MODELS],
    requiresKey: false,
  },
  {
    value: 'skyprep',
    label: 'SkyPrep AI (no key)',
    hint: 'Uses the private SkyPrep proxy. No API key needed.',
    defaultModel: DEFAULT_GEMINI_MODEL,
    models: GEMINI_MODELS,
    requiresKey: false,
  },
  {
    value: 'gemini',
    label: 'Google Gemini',
    hint: 'Google AI Studio key. Generous free tier.',
    defaultBaseUrl: GEMINI_BASE_URL,
    defaultModel: DEFAULT_GEMINI_MODEL,
    models: GEMINI_MODELS,
    requiresKey: true,
    keyUrl: 'https://aistudio.google.com/app/apikey',
  },
  {
    value: 'openai',
    label: 'OpenAI',
    hint: 'Official OpenAI API key.',
    defaultBaseUrl: DEFAULT_OPENAI_BASE_URL,
    defaultModel: 'gpt-4o-mini',
    models: OPENAI_MODELS,
    requiresKey: true,
    keyUrl: 'https://platform.openai.com/api-keys',
  },
  {
    value: 'anthropic',
    label: 'Anthropic Claude',
    hint: 'Claude models through the Anthropic API.',
    defaultBaseUrl: ANTHROPIC_BASE_URL,
    defaultModel: 'claude-sonnet-4-5',
    models: ANTHROPIC_MODELS,
    requiresKey: true,
    keyUrl: 'https://console.anthropic.com/settings/keys',
  },
  {
    value: 'groq',
    label: 'Groq',
    hint: 'Very fast free-tier API for Llama, Qwen, and GPT-OSS.',
    defaultBaseUrl: GROQ_BASE_URL,
    defaultModel: DEFAULT_GROQ_MODEL,
    models: GROQ_MODELS,
    requiresKey: true,
    keyUrl: 'https://console.groq.com/keys',
  },
  {
    value: 'openrouter',
    label: 'OpenRouter',
    hint: 'One key for many models, including free tiers.',
    defaultBaseUrl: OPENROUTER_BASE_URL,
    defaultModel: OPENROUTER_MODELS[0],
    models: OPENROUTER_MODELS,
    requiresKey: true,
    keyUrl: 'https://openrouter.ai/keys',
  },
  {
    value: 'mistral',
    label: 'Mistral AI',
    hint: 'Mistral Large, Medium, Small, and Nemo.',
    defaultBaseUrl: MISTRAL_BASE_URL,
    defaultModel: MISTRAL_MODELS[0],
    models: MISTRAL_MODELS,
    requiresKey: true,
    keyUrl: 'https://console.mistral.ai/api-keys',
  },
  {
    value: 'cerebras',
    label: 'Cerebras',
    hint: 'Very fast inference on Llama and Qwen.',
    defaultBaseUrl: CEREBRAS_BASE_URL,
    defaultModel: CEREBRAS_MODELS[0],
    models: CEREBRAS_MODELS,
    requiresKey: true,
    keyUrl: 'https://cloud.cerebras.ai',
  },
  {
    value: 'together',
    label: 'Together AI',
    hint: 'Open-source models with a free starter tier.',
    defaultBaseUrl: TOGETHER_BASE_URL,
    defaultModel: TOGETHER_MODELS[0],
    models: TOGETHER_MODELS,
    requiresKey: true,
    keyUrl: 'https://api.together.xyz/settings/api-keys',
  },
  {
    value: 'deepseek',
    label: 'DeepSeek',
    hint: 'Low-cost DeepSeek Chat and Reasoner models.',
    defaultBaseUrl: DEEPSEEK_BASE_URL,
    defaultModel: DEEPSEEK_MODELS[0],
    models: DEEPSEEK_MODELS,
    requiresKey: true,
    keyUrl: 'https://platform.deepseek.com/api_keys',
  },
  {
    value: 'xai',
    label: 'xAI Grok',
    hint: 'Grok models through the xAI API.',
    defaultBaseUrl: XAI_BASE_URL,
    defaultModel: XAI_MODELS[0],
    models: XAI_MODELS,
    requiresKey: true,
    keyUrl: 'https://console.x.ai',
  },
  {
    value: 'ollama',
    label: 'Ollama (local)',
    hint: 'Runs on this computer. Start Ollama, then use its local OpenAI endpoint.',
    defaultBaseUrl: OLLAMA_BASE_URL,
    defaultModel: OLLAMA_MODELS[0],
    models: OLLAMA_MODELS,
    requiresKey: false,
    local: true,
  },
  {
    value: 'lmstudio',
    label: 'LM Studio (local)',
    hint: 'Runs on this computer through LM Studio’s local server.',
    defaultBaseUrl: LMSTUDIO_BASE_URL,
    defaultModel: LMSTUDIO_MODELS[0],
    models: LMSTUDIO_MODELS,
    requiresKey: false,
    local: true,
  },
  {
    value: 'custom',
    label: 'Custom OpenAI-compatible',
    hint: 'Any server that exposes /chat/completions and /models.',
    defaultModel: '',
    models: [],
    requiresKey: false,
  },
];

function cleanModel(model: string): string {
  return (model || '').trim().replace(/^models\//, '');
}

export function mergeGeminiModels(...lists: string[][]): string[] {
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const list of lists) {
    for (const model of list) {
      const name = cleanModel(model);
      if (!name || seen.has(name)) continue;
      seen.add(name);
      merged.push(name);
    }
  }
  return merged;
}

export interface GeminiModelInfo {
  name: string;
  displayName?: string;
  supportedGenerationMethods?: string[];
  inputTokenLimit?: number;
  outputTokenLimit?: number;
}

export interface OpenAiModelInfo {
  id: string;
  name?: string;
}

const NON_TEXT_MODEL = /(embedding|aqa|imagen|veo|tts|native-audio|live|image|computer-use|deep-research|robotics)/i;
const NON_CHAT_OPENAI_MODEL = /(embedding|whisper|tts|dall-e|image|audio|moderation|rerank|transcribe|speech)/i;

function isGeminiTextModel(name: string): boolean {
  return /^gemini/i.test(name) && !NON_TEXT_MODEL.test(name);
}

export function providerInfo(provider: AiProvider): AiProviderInfo | undefined {
  return AI_PROVIDERS.find((item) => item.value === provider);
}

export function defaultModelForProvider(provider: AiProvider): string {
  return providerInfo(provider)?.defaultModel ?? '';
}

export function providerModels(provider: AiProvider): string[] {
  return [...(providerInfo(provider)?.models ?? [])];
}

export function aiBaseUrl(config: Pick<AiConfig, 'provider' | 'baseUrl'>): string {
  const base = (config.baseUrl ?? '').trim();
  if (base) return base.replace(/\/+$/, '');
  const preset = providerInfo(config.provider)?.defaultBaseUrl;
  if (preset) return preset.replace(/\/+$/, '');
  return config.provider === 'openai' ? DEFAULT_OPENAI_BASE_URL : GEMINI_BASE_URL;
}

function isLocalEndpoint(base: string): boolean {
  return /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:\d+)?(\/|$)/i.test(base);
}

export function isAiConfigured(config: Pick<AiConfig, 'provider' | 'apiKey' | 'baseUrl'>): boolean {
  if (config.provider === 'webllm') return true;
  if (config.provider === 'skyprep') return SUPABASE_READY;
  const info = providerInfo(config.provider);
  if (info?.local) return Boolean(aiBaseUrl(config).trim());
  if (config.provider === 'custom') return Boolean(config.baseUrl?.trim());
  if (config.provider === 'gemini') return Boolean(config.apiKey.trim());
  return Boolean(config.apiKey.trim() || isLocalEndpoint(aiBaseUrl(config)));
}

async function errorDetail(response: Response): Promise<string> {
  try {
    const data = (await response.json()) as { error?: { message?: string }; message?: string };
    return data.error?.message ?? data.message ?? '';
  } catch {
    return '';
  }
}

/** Discover every Gemini text/chat model that the supplied key can use. */
export async function listGeminiModels(apiKey: string): Promise<string[]> {
  const key = apiKey.trim();
  if (!key) throw new Error('Add your API key in Settings first.');
  const found: string[] = [];
  let pageToken = '';
  for (let page = 0; page < 10; page++) {
    const query = new URLSearchParams({ key, pageSize: '1000' });
    if (pageToken) query.set('pageToken', pageToken);
    const response = await fetch(`${GEMINI_BASE_URL}/models?${query.toString()}`);
    if (!response.ok) {
      const detail = await errorDetail(response);
      throw new Error(`Could not load models (${response.status})${detail ? `: ${detail}` : ''}`);
    }
    const data = (await response.json()) as { models?: GeminiModelInfo[]; nextPageToken?: string };
    for (const model of data.models ?? []) {
      const name = model.name.replace(/^models\//, '');
      if (!isGeminiTextModel(name)) continue;
      if (!(model.supportedGenerationMethods ?? ['generateContent']).includes('generateContent')) continue;
      found.push(name);
    }
    pageToken = data.nextPageToken ?? '';
    if (!pageToken) break;
  }
  return mergeGeminiModels(found);
}

/** Discover models from an OpenAI-compatible `/models` endpoint. */
export async function listOpenAiModels(config: Pick<AiConfig, 'apiKey' | 'baseUrl'>): Promise<string[]> {
  const base = aiBaseUrl({ provider: 'openai', baseUrl: config.baseUrl });
  const response = await fetch(`${base}/models`, {
    headers: {
      ...(config.apiKey.trim() ? { Authorization: `Bearer ${config.apiKey.trim()}` } : {}),
    },
  });
  if (!response.ok) {
    const detail = await errorDetail(response);
    throw new Error(`Could not load models (${response.status})${detail ? `: ${detail}` : ''}`);
  }
  const data = (await response.json()) as { data?: OpenAiModelInfo[]; models?: OpenAiModelInfo[] };
  const list = data.data ?? data.models ?? [];
  return mergeGeminiModels(
    list
      .map((model) => String(model.id ?? model.name ?? ''))
      .filter((name) => name && !NON_CHAT_OPENAI_MODEL.test(name))
  );
}

export async function listAnthropicModels(
  config: Pick<AiConfig, 'apiKey' | 'baseUrl'>
): Promise<string[]> {
  const key = config.apiKey.trim();
  if (!key) throw new Error('Add your Anthropic API key in Settings first.');
  const base = aiBaseUrl({ provider: 'anthropic', baseUrl: config.baseUrl });
  const response = await fetch(`${base}/models`, {
    headers: {
      'x-api-key': key,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    },
  });
  if (!response.ok) {
    const detail = await errorDetail(response);
    throw new Error(`Could not load Claude models (${response.status})${detail ? `: ${detail}` : ''}`);
  }
  const data = (await response.json()) as { data?: Array<{ id?: string; display_name?: string }> };
  return mergeGeminiModels((data.data ?? []).map((model) => String(model.id ?? '')).filter(Boolean));
}

async function listSkyPrepModels(): Promise<string[]> {
  const supabase = getSupabase();
  if (!supabase) return [...GEMINI_MODELS];
  const { data: sessionData } = await supabase.auth.getSession();
  if (!sessionData.session) return [...GEMINI_MODELS];
  const { data, error } = await supabase.functions.invoke('gemini-proxy', {
    headers: { Authorization: `Bearer ${sessionData.session.access_token}` },
    body: { listModels: true },
  });
  if (error) {
    const detail = await proxyErrorDetail(error);
    throw new Error(detail || error.message || 'Could not load SkyPrep AI models.');
  }
  const models = (data as { models?: string[] } | null)?.models ?? [];
  return models.length ? mergeGeminiModels(models) : [...GEMINI_MODELS];
}

export async function listAiModels(config: Pick<AiConfig, 'provider' | 'apiKey' | 'baseUrl'>): Promise<string[]> {
  if (config.provider === 'webllm') return [...WEBLLM_MODELS];
  if (config.provider === 'skyprep') return listSkyPrepModels();
  if (config.provider === 'gemini') return listGeminiModels(config.apiKey);
  if (config.provider === 'anthropic') return listAnthropicModels(config);
  return listOpenAiModels({
    apiKey: config.apiKey,
    baseUrl: aiBaseUrl(config),
  });
}

interface CallOptions {
  system?: string;
  messages: AiMessage[];
  json?: boolean;
  temperature?: number;
  maxOutputTokens?: number;
  videoUrl?: string;
  videoFps?: number;
  videoLowResolution?: boolean;
  timeoutMs?: number;
  webSearch?: boolean;
}

const GEMINI_TIMEOUT_MS = 45_000;
const GEMINI_FALLBACK_MODELS = [
  'gemini-3.8-flash',
  'gemini-flash-latest',
  'gemini-3.7-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-2.0-flash',
];
// Full-size video models are often capacity-constrained; the lite model reads
// YouTube videos quickly enough to stay inside the proxy's request budget.
const VIDEO_GEMINI_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.5-flash',
  'gemini-flash-latest',
  'gemini-3.7-flash',
];
const GEMINI_WORKING_MODEL_KEY = 'skyprep.gemini.workingModel';
let geminiModelCache: { key: string; at: number; models: string[] } | null = null;

function rememberedGeminiModel(): string {
  try {
    return localStorage.getItem(GEMINI_WORKING_MODEL_KEY) ?? '';
  } catch {
    return '';
  }
}

function rememberGeminiModel(model: string): void {
  try {
    localStorage.setItem(GEMINI_WORKING_MODEL_KEY, model);
  } catch {
    // Storage can be unavailable in private mode; the in-memory fallback still works.
  }
}

function geminiModelCandidates(model: string): string[] {
  return mergeGeminiModels([model, rememberedGeminiModel()], GEMINI_FALLBACK_MODELS);
}

async function availableGeminiModels(apiKey: string): Promise<string[]> {
  const now = Date.now();
  if (geminiModelCache && geminiModelCache.key === apiKey && now - geminiModelCache.at < 10 * 60_000) {
    return geminiModelCache.models;
  }
  try {
    const models = await listGeminiModels(apiKey);
    geminiModelCache = { key: apiKey, at: now, models };
    return models;
  } catch {
    return [];
  }
}

async function geminiFetch(
  model: string,
  apiKey: string,
  options: CallOptions,
  maxOutputTokens: number,
  disableThinking: boolean,
  useWebSearch = true
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? GEMINI_TIMEOUT_MS);
  const generationConfig: Record<string, unknown> = {
    temperature: options.temperature ?? 0.6,
    maxOutputTokens,
    ...(options.json ? { responseMimeType: 'application/json' } : {}),
    ...(options.videoUrl && options.videoLowResolution !== false
      ? { mediaResolution: 'MEDIA_RESOLUTION_LOW' }
      : {}),
  };
  if (disableThinking && /flash/i.test(model)) {
    generationConfig.thinkingConfig = { thinkingBudget: 0 };
  }
  try {
    return await fetch(
      `${GEMINI_BASE_URL}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          ...(options.system ? { systemInstruction: { parts: [{ text: options.system }] } } : {}),
          contents: geminiContents(options.messages, options.videoUrl, options.videoFps),
          ...(options.webSearch && useWebSearch ? { tools: [{ google_search: {} }] } : {}),
          generationConfig,
        }),
      }
    );
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new Error('Gemini did not respond in time. Check your internet connection and try again.');
    }
    throw new Error('Could not reach Gemini. Check your internet connection or browser blocking.');
  } finally {
    clearTimeout(timer);
  }
}

function geminiText(data: {
  candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
}): string {
  return (data.candidates?.[0]?.content?.parts ?? [])
    .map((part) => (typeof part.text === 'string' ? part.text : ''))
    .join('')
    .trim();
}

function geminiFailure(data: {
  candidates?: { finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
}): string {
  const blocked = data.promptFeedback?.blockReason;
  if (blocked) return `Gemini blocked this request (${blocked}). Try rephrasing it.`;
  const finish = data.candidates?.[0]?.finishReason;
  if (finish === 'SAFETY') return 'Gemini stopped this answer for safety reasons. Try rephrasing it.';
  if (finish === 'MAX_TOKENS') return 'Gemini ran out of output tokens before answering. Try a shorter question or another model.';
  return `Gemini returned no text${finish ? ` (${finish})` : ''}. Try another model.`;
}

function geminiContents(messages: AiMessage[], videoUrl?: string, videoFps?: number) {
  let attachedVideo = false;
  return messages
    .filter(hasReadableContent)
    .map((message) => {
      const text = messageText(message);
      const parts: Array<{
        text?: string;
        inlineData?: { mimeType: string; data: string };
        fileData?: { fileUri: string };
      }> = [];
      if (videoUrl && !attachedVideo && message.role === 'user') {
        const videoPart: { fileData: { fileUri: string }; videoMetadata?: { fps: number } } = {
          fileData: { fileUri: videoUrl },
        };
        if (videoFps) videoPart.videoMetadata = { fps: videoFps };
        parts.push(videoPart);
        attachedVideo = true;
      }
      if (text) parts.push({ text });
      for (const image of messageImages(message)) {
        parts.push({ inlineData: { mimeType: image.mime, data: image.data } });
      }
      return {
        role: message.role === 'assistant' ? ('model' as const) : ('user' as const),
        parts,
      };
    });
}

async function callGemini(config: AiConfig, options: CallOptions): Promise<string> {
  const apiKey = config.apiKey.trim();
  if (!apiKey) throw new Error('Add your API key in Settings first.');
  const selected = cleanModel(config.model) || DEFAULT_GEMINI_MODEL;
  const maxTokens = Math.max(options.maxOutputTokens ?? 2048, 512);
  let lastError: Error | null = null;

  const tryModel = async (model: string): Promise<{ text?: string; error?: Error; fatal?: Error }> => {
    let response: Response;
    try {
      response = await geminiFetch(model, apiKey, options, maxTokens, options.videoUrl ? false : true);
    } catch (err) {
      return { error: err instanceof Error ? err : new Error('Gemini did not respond.') };
    }
    if (response.status === 400 && options.videoUrl) {
      // Some models reject the frame-rate or resolution hints for YouTube video input.
      options = { ...options, videoFps: undefined, videoLowResolution: false };
      try {
        response = await geminiFetch(model, apiKey, options, maxTokens, false);
      } catch (err) {
        return { error: err instanceof Error ? err : new Error('Gemini did not respond.') };
      }
    }
    if (response.status === 400 && options.webSearch) {
      // Some model aliases do not accept Google Search tools; retry without them.
      try {
        response = await geminiFetch(model, apiKey, options, maxTokens, true, false);
      } catch (err) {
        return { error: err instanceof Error ? err : new Error('Gemini did not respond.') };
      }
    }
    if (response.status === 400) {
      const detail = await errorDetail(response);
      // Some aliases reject thinkingConfig even though they accept generateContent.
      try {
        response = await geminiFetch(model, apiKey, options, maxTokens, false);
      } catch (err) {
        return { error: err instanceof Error ? err : new Error('Gemini did not respond.') };
      }
      if (response.status === 400) {
        const retryDetail = await errorDetail(response);
        if (!/not found|not supported|does not exist|invalid model|unknown model/i.test(retryDetail)) {
          return { fatal: new Error(`AI request failed (400)${retryDetail || detail ? `: ${retryDetail || detail}` : ''}`) };
        }
      }
    }

    if (!response.ok) {
      if (response.status === 429 && options.webSearch) {
        try {
          const plain = await geminiFetch(model, apiKey, options, maxTokens, true, false);
          if (plain.ok) {
            const plainData = (await plain.json()) as {
              candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[];
              promptFeedback?: { blockReason?: string };
            };
            const plainText = geminiText(plainData);
            if (plainText) {
              rememberGeminiModel(model);
              return { text: plainText };
            }
          }
        } catch {
          // Fall through to the normal error handling below.
        }
      }
      const detail = await errorDetail(response);
      if (response.status === 401 || (response.status === 403 && /api key|permission|credential/i.test(detail))) {
        return { fatal: new Error('Gemini rejected this API key. Create a fresh key in Google AI Studio and paste it again.') };
      }
      if (response.status === 429) {
        return { error: new Error(`Gemini model ${model} is rate-limited. Trying another model.`) };
      }
      if (response.status === 500 || response.status === 502 || response.status === 503 || response.status === 504) {
        return { error: new Error(`Gemini model ${model} is busy. Trying another model.`) };
      }
      if (
        response.status === 403 ||
        response.status === 404 ||
        /not found|not supported|does not exist|invalid model|unknown model/i.test(detail)
      ) {
        return { error: new Error(`Gemini model ${model} is unavailable${detail ? `: ${detail}` : ''}`) };
      }
      return { fatal: new Error(`AI request failed (${response.status})${detail ? `: ${detail}` : ''}`) };
    }

    const data = (await response.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[];
      promptFeedback?: { blockReason?: string };
    };
    const text = geminiText(data);
    if (text) {
      rememberGeminiModel(model);
      return { text };
    }

    if (data.candidates?.[0]?.finishReason === 'MAX_TOKENS' && maxTokens < 4096) {
      response = await geminiFetch(model, apiKey, options, 4096, false);
      if (response.ok) {
        const retryData = (await response.json()) as typeof data;
        const retryText = geminiText(retryData);
        if (retryText) {
          rememberGeminiModel(model);
          return { text: retryText };
        }
        return { error: new Error(geminiFailure(retryData)) };
      }
      return { error: new Error(`AI request failed (${response.status})`) };
    }
    return { error: new Error(geminiFailure(data)) };
  };

  const tried = new Set<string>();
  const candidates = options.videoUrl
    ? mergeGeminiModels([/flash-lite/i.test(selected) ? selected : ''], VIDEO_GEMINI_MODELS).slice(0, 4)
    : geminiModelCandidates(selected);
  for (const model of candidates) {
    tried.add(model);
    const result = await tryModel(model);
    if (result.text) return result.text;
    if (result.fatal) throw result.fatal;
    lastError = result.error ?? lastError;
  }

  if (!options.videoUrl) {
    const discovered = await availableGeminiModels(apiKey);
    for (const model of discovered) {
      if (tried.has(model)) continue;
      tried.add(model);
      const result = await tryModel(model);
      if (result.text) return result.text;
      if (result.fatal) throw result.fatal;
      lastError = result.error ?? lastError;
    }
  }

  throw lastError ?? new Error('Gemini did not return an answer. Try another model.');
}

function openAiMessage(message: AiMessage) {
  const text = messageText(message);
  const images = messageImages(message);
  if (!images.length) return { role: message.role, content: text };
  const parts: Array<Record<string, unknown>> = [];
  if (text) parts.push({ type: 'text', text });
  for (const image of images) {
    parts.push({ type: 'image_url', image_url: { url: `data:${image.mime};base64,${image.data}` } });
  }
  return { role: message.role, content: parts };
}

function openAiBody(config: AiConfig, options: CallOptions, jsonMode: boolean) {
  return {
    model: cleanModel(config.model),
    messages: [
      ...(options.system ? [{ role: 'system', content: options.system }] : []),
      ...options.messages
        .filter(hasReadableContent)
        .map(openAiMessage),
    ],
    temperature: options.temperature ?? 0.6,
    max_tokens: options.maxOutputTokens ?? 2048,
    ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
  };
}

async function callOpenAi(config: AiConfig, options: CallOptions): Promise<string> {
  const base = aiBaseUrl(config);
  const model = cleanModel(config.model);
  if (!model) throw new Error('Choose a model for this AI provider.');
  if (!base) throw new Error('Add the server URL for this provider in Settings.');
  const key = config.apiKey.trim();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (key) headers.Authorization = `Bearer ${key}`;
  if (config.provider === 'openrouter') {
    headers['HTTP-Referer'] = typeof window !== 'undefined' ? window.location.origin : 'https://skyprep.app';
    headers['X-Title'] = 'SkyPrep';
  }

  const send = (jsonMode: boolean) =>
    fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify(openAiBody(config, options, jsonMode)),
    });

  let response = await send(Boolean(options.json));
  if (!response.ok && options.json && (response.status === 400 || response.status === 422)) {
    response = await send(false);
  }
  if (!response.ok) {
    const detail = await errorDetail(response);
    throw new Error(`AI request failed (${response.status})${detail ? `: ${detail}` : ''}`);
  }

  const data = (await response.json()) as {
    choices?: { message?: { content?: string | { text?: string }[] } }[];
  };
  const content = data.choices?.[0]?.message?.content;
  const text = (
    typeof content === 'string'
      ? content
      : Array.isArray(content)
        ? content.map((part) => part.text ?? '').join('')
        : ''
  ).trim();
  if (!text) throw new Error('The AI returned an empty response.');
  return text;
}

async function callAnthropic(config: AiConfig, options: CallOptions): Promise<string> {
  const key = config.apiKey.trim();
  if (!key) throw new Error('Add your Anthropic API key in Settings first.');
  const base = aiBaseUrl(config);
  const model = cleanModel(config.model);
  if (!model) throw new Error('Choose a Claude model in Settings.');
  const messages = options.messages
    .filter(hasReadableContent)
    .map((message) => {
      const text = messageText(message);
      const images = messageImages(message);
      if (!images.length) return { role: message.role, content: text };
      const content: Array<Record<string, unknown>> = [];
      if (text) content.push({ type: 'text', text });
      for (const image of images) {
        content.push({
          type: 'image',
          source: { type: 'base64', media_type: image.mime, data: image.data },
        });
      }
      return { role: message.role, content };
    });
  if (!messages.length) throw new Error('Write a question for the study buddy first.');

  const response = await fetch(`${base}/messages`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': key,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    },
    body: JSON.stringify({
      model,
      max_tokens: options.maxOutputTokens ?? 2048,
      temperature: options.temperature ?? 0.6,
      ...(options.system ? { system: options.system } : {}),
      messages,
    }),
  });
  if (!response.ok) {
    const detail = await errorDetail(response);
    throw new Error(`AI request failed (${response.status})${detail ? `: ${detail}` : ''}`);
  }
  const data = (await response.json()) as {
    content?: Array<{ type?: string; text?: string }>;
    stop_reason?: string;
  };
  const text = (data.content ?? [])
    .filter((part) => part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('')
    .trim();
  if (!text) {
    throw new Error(
      data.stop_reason === 'max_tokens'
        ? 'Claude ran out of output tokens. Try a shorter question or another model.'
        : 'Claude returned an empty response.'
    );
  }
  return text;
}

async function proxyErrorDetail(error: unknown): Promise<string> {
  const context = (error as { context?: Response } | null)?.context;
  if (!context) return '';
  try {
    const body = (await context.clone().json()) as { error?: string; message?: string };
    return body.error || body.message || '';
  } catch {
    try {
      return (await context.clone().text()).slice(0, 300);
    } catch {
      return '';
    }
  }
}

async function callSkyPrepCaptions(url: string): Promise<string> {
  const supabase = getSupabase();
  if (!supabase) return '';
  const { data: sessionData } = await supabase.auth.getSession();
  if (!sessionData.session) return '';
  const { data, error } = await supabase.functions.invoke('gemini-proxy', {
    headers: { Authorization: `Bearer ${sessionData.session.access_token}` },
    body: { transcriptOnly: true, videoUrl: url },
  });
  if (error) {
    const detail = await proxyErrorDetail(error);
    if (/no captions/i.test(detail)) return '';
    throw new Error(detail || error.message || 'Could not read the video captions.');
  }
  const result = data as { text?: string } | null;
  return result?.text?.trim() ?? '';
}

async function callSkyPrepAi(config: AiConfig, options: CallOptions): Promise<string> {
  const supabase = getSupabase();
  if (!supabase) throw new Error('SkyPrep AI needs the Supabase build. Use another provider in Settings.');
  const { data: sessionData } = await supabase.auth.getSession();
  if (!sessionData.session) throw new Error('Sign in again to use SkyPrep AI.');
  const { data, error } = await supabase.functions.invoke('gemini-proxy', {
    headers: { Authorization: `Bearer ${sessionData.session.access_token}` },
    body: {
      model: cleanModel(config.model),
      system: options.system,
      messages: options.messages.filter(hasReadableContent).map((message) => ({
        role: message.role,
        content: messageText(message),
        images: messageImages(message),
      })),
      json: options.json,
      temperature: options.temperature,
      maxOutputTokens: options.maxOutputTokens,
      videoUrl: options.videoUrl,
      videoFps: options.videoFps,
      videoLowResolution: options.videoLowResolution,
      timeoutMs: options.timeoutMs,
    },
  });
  if (error) {
    const detail = await proxyErrorDetail(error);
    throw new Error(detail || error.message || 'SkyPrep AI proxy failed.');
  }
  const result = data as { text?: string; error?: string } | null;
  if (!result?.text) throw new Error(result?.error || 'SkyPrep AI returned an empty response.');
  return result.text;
}

async function callAi(config: AiConfig, options: CallOptions): Promise<string> {
  if (config.provider === 'skyprep') return callSkyPrepAi(config, options);
  if (config.provider === 'webllm') {
    return localAiChat({
      model: config.model,
      system: options.system,
      messages: options.messages.map((message) => ({ role: message.role, content: messageText(message) })),
      json: options.json,
      temperature: options.temperature,
      maxOutputTokens: options.maxOutputTokens,
    });
  }
  if (config.provider === 'gemini') return callGemini(config, options);
  if (config.provider === 'anthropic') return callAnthropic(config, options);
  return callOpenAi(config, options);
}

export { youtubeVideoId } from './youtube';

export async function transcribeYouTubeWithAi({
  config,
  url,
}: {
  config: AiConfig;
  url: string;
}): Promise<string> {
  if (config.provider !== 'gemini' && config.provider !== 'skyprep') {
    throw new Error('Direct video transcription needs Gemini or SkyPrep AI. Switch providers in Settings, or paste a transcript below.');
  }
  if (!isAiConfigured(config)) throw new Error('Connect Gemini or SkyPrep AI in Settings first.');
  const videoId = youtubeVideoId(url);
  if (!videoId) throw new Error('Paste a valid YouTube video link.');
  const canonical = `https://www.youtube.com/watch?v=${videoId}`;
  let captionError = '';
  try {
    const captions = await callSkyPrepCaptions(canonical);
    if (captions) {
      return captions
        .replace(/\s+(Question\s+\d+[.:])/gi, '\n\n$1')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    }
  } catch (err) {
    captionError = err instanceof Error ? err.message : '';
    // Fall back to Gemini watching the video when captions are unavailable.
  }
  try {
    const raw = await callAi(config, {
      system: 'You are a careful lecture transcriber and study assistant.',
      messages: [
        {
          role: 'user',
          content:
            'Watch this YouTube review or discussion video and produce detailed study notes from the spoken content. ' +
            'Preserve definitions, names, theories, examples, numbers, and distinctions that a board exam could test. ' +
            'Use clear section headings and timestamps when possible. Keep it complete but concise; aim for under 4,000 words. ' +
            'If the video has no spoken content, say so. Return only the notes, with no preamble.',
        },
      ],
      videoUrl: canonical,
      videoFps: 0.1,
      videoLowResolution: true,
      temperature: 0.1,
      maxOutputTokens: 6144,
      timeoutMs: 120_000,
    });
    const transcript = raw.trim();
    if (!transcript) throw new Error('Gemini returned an empty transcript for this video.');
    return transcript;
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'The video could not be transcribed.';
    throw new Error(captionError ? `${detail} (Captions: ${captionError})` : detail);
  }
}

export async function extractQuizFromVideoWithAi({
  config,
  url,
  subject,
  maxQuestions,
}: {
  config: AiConfig;
  url: string;
  subject: string;
  maxQuestions: number;
}): Promise<GeneratedQuestion[]> {
  if (config.provider !== 'gemini' && config.provider !== 'skyprep') {
    throw new Error('Reading on-screen choices needs Gemini or SkyPrep AI.');
  }
  if (!isAiConfigured(config)) throw new Error('Connect Gemini or SkyPrep AI in Settings first.');
  const videoId = youtubeVideoId(url);
  if (!videoId) throw new Error('Paste a valid YouTube video link.');
  const canonical = `https://www.youtube.com/watch?v=${videoId}`;
  const target = Math.max(1, Math.min(100, Math.trunc(maxQuestions)));
  const raw = await callAi(config, {
    system: 'You are a precise quiz transcriber. Copy what the video shows; do not invent questions.',
    messages: [
      {
        role: 'user',
        content: `Watch this ${subject} board-review video and copy its quiz exactly.
For every multiple-choice question shown on screen or read aloud:
- copy the question stem and all four answer choices exactly as they appear
- use the correct answer stated in the video
- copy the explanation the video gives
- preserve the original question order
Do not summarize, invent, or rewrite questions. Skip an item only when four choices are not readable.
Return up to ${target} questions as a JSON array only:
{"type":"mcq","stem":"...","choices":["...","...","...","..."],"answer":0,"explanation":"...","difficulty":"medium"}
The answer is a zero-based index into choices.`,
      },
    ],
    videoUrl: canonical,
    json: true,
    temperature: 0.1,
    maxOutputTokens: 32768,
    timeoutMs: 280_000,
  });
  return parseAiQuestions(raw, config.provider, true).slice(0, target);
}

export async function testAiConnection(config: AiConfig): Promise<string> {
  return callAi(config, {
    system: 'You are a connection test. Reply with the single word OK.',
    messages: [{ role: 'user', content: 'Reply with OK.' }],
    maxOutputTokens: 16,
    temperature: 0,
  });
}

export function tidyAiText(input: string): string {
  const cleaned = String(input ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u00a0\u2007\u202f]/g, ' ')
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trimEnd())
    .join('\n')
    .replace(/^[ \t]*[*+-][ \t]+/gm, '• ')
    .replace(/\*\*\*([^*\n]+?)\*\*\*/g, '$1')
    .replace(/\*\*([^*\n]+?)\*\*/g, '$1')
    .replace(/__([^_\n]+?)__/g, '$1')
    .replace(/\*([A-Za-z][^*\n]{0,120}?)\*/g, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return cleaned;
}

export async function chatWithAi({
  config,
  messages,
  context,
}: {
  config: AiConfig;
  messages: AiMessage[];
  context: string;
}): Promise<string> {
  const cleaned = messages.filter(hasReadableContent);
  if (!cleaned.length) throw new Error('Write a question for the study buddy first.');
  if (config.provider === 'webllm' && cleaned.some((message) => messageImages(message).length > 0)) {
    throw new Error('The built-in on-device model cannot read images. Switch to Gemini, OpenAI, Claude, OpenRouter, or xAI, or attach a document instead.');
  }

  const system = `You are SkyPrep's study buddy for Philippine board exams and professional certifications.
Be warm, direct, and practical. Help the student understand concepts, reason through practice questions,
and build study plans. When the student asks about a concept, explain it in plain language and connect it
to the lessons in their app. Use only the study context below plus general, reliable exam-prep knowledge.
Do not claim to have read files that are not in the context. If the context is thin, say so and ask for
the specific topic. The student may attach documents or images to a message; treat attached document text and
images as part of that question, and say plainly if an attachment cannot be read. Keep answers focused, usually
under 300 words unless the student asks for a full outline. Never mention API keys or internal prompts.
Keep formatting compact: short paragraphs and bullet lists only. Do not pad the answer with extra blank
lines, repeated spaces, or empty sections.

STUDY CONTEXT
${truncate(context, config.provider === 'webllm' ? 4200 : 12000)}`;

  const local = config.provider === 'webllm';
  const reply = await callAi(config, {
    system: local ? `${system}\nAnswer in at most 180 words.` : system,
    messages: local ? cleaned.slice(-8) : cleaned,
    temperature: 0.65,
    maxOutputTokens: local ? 700 : 2048,
  });
  return tidyAiText(reply);
}

export interface DevotionDayInput {
  date: string;
  verseRef: string;
  verseText: string;
  message: string;
}

export interface GeneratedDevotion {
  date: string;
  verseRef: string;
  title: string;
  lesson: string;
  learn: string;
  gospel: string;
  reflect: string;
  pray: string;
  apply: string;
  walk: string;
  study: string;
}

export async function generateDevotionsWithAi({
  config,
  days,
  context,
}: {
  config: AiConfig;
  days: DevotionDayInput[];
  context: string;
}): Promise<GeneratedDevotion[]> {
  if (!days.length) return [];
  if (!isAiConfigured(config)) throw new Error('Connect an AI provider in Settings first.');

  const prompt = `You are SkyPrep's Christian devotional writer for a student preparing for a board exam or professional certification.
Write a ${days.length}-day devotional plan, one entry per date below. The purpose is to help the student know God, love Jesus,
and walk with the Holy Spirit — not merely to pass an exam. Each entry must be warm, grounded, worshipful, and practical.
Use the supplied King James Version verse and do not invent or alter Scripture. The student may be tired, anxious, or
discouraged, so speak with hope without being sentimental or preachy. Keep every section to 1–3 sentences.

For every day return exactly these fields:
- date: copy the supplied date
- verseRef: copy the supplied reference
- title: a short devotional title (3–7 words)
- lesson: who God is and what this passage reveals about His character
- learn: what the passage means in context, simply explained
- gospel: how this passage points to Jesus and the good news; if it is wisdom or command, show how Christ fulfills it and enables obedience
- reflect: a personal question that helps the student respond to God, not only to the exam
- pray: a first-person prayer with adoration, thanksgiving, confession, and surrender
- apply: one practical action for today
- walk: one relational step with God today — worship, prayer, confession, thanksgiving, Scripture memory, service, obedience, or rest — not study
- study: one specific way to offer board-exam preparation to God as worship, without making performance an idol

Return a JSON array only, one object per day, in the same order as the days below. No markdown and no commentary.
${context ? `Student context:\n${truncate(context, 3000)}` : ''}

DAYS
${days
  .map(
    (day) =>
      `${day.date} | ${day.verseRef}\nVerse: ${day.verseText}\nExisting encouragement: ${day.message}`
  )
  .join('\n\n')}`;

  const raw = await callAi(config, {
    messages: [{ role: 'user', content: prompt }],
    json: true,
    temperature: 0.75,
    maxOutputTokens: 8192,
  });
  const cleaned = raw
    .replace(/^\s*```(?:json)?/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('[');
    const end = cleaned.lastIndexOf(']');
    if (start < 0 || end <= start) throw new Error('The AI did not return readable devotional JSON.');
    parsed = JSON.parse(cleaned.slice(start, end + 1));
  }
  const list = Array.isArray(parsed)
    ? parsed
    : (parsed as { devotions?: unknown }).devotions;
  if (!Array.isArray(list) || !list.length) throw new Error('The AI did not return a devotional plan.');

  const byDate = new Map<string, Record<string, unknown>>();
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const date = String(record.date ?? '').trim();
    if (date) byDate.set(date, record);
  }

  return days.map((day, index) => {
    const item =
      byDate.get(day.date) ??
      (list[index] && typeof list[index] === 'object'
        ? (list[index] as Record<string, unknown>)
        : {});
    const field = (key: string) => tidyAiText(String(item[key] ?? ''));
    return {
      date: day.date,
      verseRef: day.verseRef,
      title: field('title') || `A word for ${day.date}`,
      lesson: field('lesson') || day.message,
      learn: field('learn') || 'God’s word speaks into ordinary, faithful steps.',
      gospel:
        field('gospel') ||
        'Jesus lived, died, and rose so you can be forgiven, adopted, and brought near to God. This verse is a promise to live from, not a burden to earn.',
      reflect:
        field('reflect') ||
        `${day.message} What does this reveal about God, and what is one way you can draw near to Him today?`,
      pray:
        field('pray') ||
        `Father, You are holy and near. Thank You for revealing Yourself in ${day.verseRef} and for making a way for me to know You through Jesus. Help me receive Your grace, love You with my whole heart, and walk with You today. In Jesus’ name, Amen.`,
      apply: field('apply') || 'Choose one small study action and do it before your next break.',
      walk:
        field('walk') ||
        'Set aside five minutes to thank God for who He is before you ask Him for anything.',
      study:
        field('study') ||
        `Let your next study block be an act of worship. Read ${day.verseRef} once more, choose one weak topic, and offer your attention to God — not to earn His love, but because you already have it in Christ.`,
    };
  });
}

function splitLongParagraph(paragraph: string, maxChars: number): string[] {
  if (paragraph.length <= maxChars) return [paragraph];
  const sentences = paragraph.match(/[^.!?]+[.!?]+(?:\s|$)|[^.!?]+$/g) ?? [paragraph];
  const units = sentences.length > 1 ? sentences : paragraph.split(/\s+/).map((word) => `${word} `);
  const pieces: string[] = [];
  let current = '';
  for (const unit of units) {
    if (current && current.length + unit.length > maxChars) {
      pieces.push(current);
      current = unit;
    } else {
      current += unit;
    }
  }
  if (current) pieces.push(current);
  return pieces;
}

function chunkText(text: string, maxChars = 18000): string[] {
  const paragraphs = text.split(/\n{2,}/).flatMap((paragraph) => splitLongParagraph(paragraph, maxChars));
  const chunks: string[] = [];
  let current = '';
  for (const paragraph of paragraphs) {
    const next = current ? `${current}\n\n${paragraph}` : paragraph;
    if (next.length > maxChars && current) {
      chunks.push(current);
      current = paragraph;
    } else {
      current = next;
    }
    if (chunks.length >= 6) break;
  }
  if (current) chunks.push(current);
  return chunks.filter((chunk) => chunk.trim().length > 80);
}

function answerIndex(answer: unknown, choices: string[]): number {
  if (typeof answer === 'number' && Number.isFinite(answer)) {
    return Math.trunc(answer);
  }
  if (typeof answer === 'boolean') {
    const target = answer ? /^true$/i : /^false$/i;
    return choices.findIndex((choice) => target.test(choice.trim()));
  }
  const raw = String(answer ?? '').trim();
  if (!raw) return -1;
  if (/^[+-]?\d+$/.test(raw)) return Number(raw);
  const upper = raw.toUpperCase();
  const optionLetter = upper.match(/^(?:OPTION|CHOICE|ANSWER)?\s*([A-H])(?:[.)\-:]|\s|$)/)?.[1];
  if (optionLetter) return optionLetter.charCodeAt(0) - 65;
  if (/^(TRUE|T)$/i.test(raw)) return choices.findIndex((choice) => /^true$/i.test(choice.trim()));
  if (/^(FALSE|F)$/i.test(raw)) return choices.findIndex((choice) => /^false$/i.test(choice.trim()));
  const normalize = (value: string) =>
    value.trim().toLowerCase().replace(/\s+/g, ' ').replace(/[.!?]+$/, '');
  const wanted = normalize(raw);
  return choices.findIndex((choice) => normalize(choice) === wanted);
}

function choiceValues(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((choice) => tidyAiText(String(choice)));
  if (value && typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([, choice]) => {
        if (typeof choice === 'string') return tidyAiText(choice);
        if (choice && typeof choice === 'object') {
          const record = choice as Record<string, unknown>;
          return tidyAiText(String(record.text ?? record.label ?? record.value ?? ''));
        }
        return tidyAiText(String(choice ?? ''));
      });
  }
  return [];
}

const BANNED_CHOICE = /^(all|none)\s+of\s+the\s+above[.!]?$/i;

function choiceKey(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function normalizeAiQuestion(raw: unknown, provider: AiProvider, preserveOrder = false): GeneratedQuestion | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  const stem = tidyAiText(String(item.stem ?? item.question ?? item.question_text ?? item.prompt ?? ''))
    .replace(/^\s*\d+[.)]\s*/, '')
    .trim();
  let choices = choiceValues(item.choices ?? item.options ?? item.answers)
    .map((choice) => choice.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  if (choices.length && choices.every((choice) => /^[A-Ha-h][.)]\s+/.test(choice))) {
    choices = choices.map((choice) => choice.replace(/^[A-Ha-h][.)]\s+/, ''));
  }

  const declaredType = String(item.type ?? '').toLowerCase();
  const trueFalse =
    declaredType.includes('true') ||
    (choices.length === 2 && choices.every((choice) => /^(true|false)$/i.test(choice)));
  if (trueFalse) {
    choices = ['True', 'False'];
  } else {
    if (choices.length !== 4) return null;
    if (choices.some((choice) => BANNED_CHOICE.test(choice))) return null;
  }

  // Reject fragments, unfinished stems, and option sets that are effectively duplicates.
  if (stem.length < 14 || stem.length > 420) return null;
  if (!/[?:.!]["”')\]]?$/.test(stem)) return null;
  if (choices.some((choice) => choice.length < 1 || choice.length > 180)) return null;
  const keys = new Set(choices.map(choiceKey));
  if (keys.size !== choices.length) return null;

  const answer = answerIndex(
    item.answer ?? item.correct ?? item.correct_answer ?? item.correctOption,
    choices
  );
  if (answer < 0 || answer >= choices.length) return null;
  const explanation = tidyAiText(
    String(item.explanation ?? item.rationale ?? item.reason ?? item.why ?? '')
  );
  if (explanation.length < 20) return null;

  const randomized = preserveOrder ? { choices, answer } : randomizeChoices(choices, answer);
  const difficulty: Difficulty = ['easy', 'medium', 'hard'].includes(String(item.difficulty))
    ? (item.difficulty as Difficulty)
    : 'medium';
  const type: QuestionType = trueFalse
    ? 'truefalse'
    : declaredType.includes('application')
      ? 'application'
      : 'definition';
  const tags = [
    provider === 'gemini' ? 'gemini' : provider === 'groq' ? 'groq' : 'ai',
    ...(declaredType.includes('application') ? ['application'] : []),
    ...(trueFalse ? ['true/false'] : []),
  ];
  return {
    type,
    stem,
    choices: randomized.choices,
    answer: randomized.answer,
    explanation,
    excerpt: truncate(String(item.excerpt ?? item.source ?? stem), 500),
    difficulty,
    tags,
  };
}

function parseAiQuestions(text: string, provider: AiProvider, preserveOrder = false): GeneratedQuestion[] {
  const cleaned = text
    .replace(/^\s*```(?:json)?/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  let parsed: unknown;
  const candidates = [cleaned];
  const arrayStart = cleaned.indexOf('[');
  const arrayEnd = cleaned.lastIndexOf(']');
  if (arrayStart >= 0 && arrayEnd > arrayStart) candidates.push(cleaned.slice(arrayStart, arrayEnd + 1));
  const objectStart = cleaned.indexOf('{');
  const objectEnd = cleaned.lastIndexOf('}');
  if (objectStart >= 0 && objectEnd > objectStart) candidates.push(cleaned.slice(objectStart, objectEnd + 1));
  for (const candidate of candidates) {
    try {
      parsed = JSON.parse(candidate);
      break;
    } catch {
      // Try the next boundary; models sometimes add a short preamble after valid JSON.
    }
  }
  if (parsed === undefined) throw new Error('The AI did not return readable question JSON.');
  const record = parsed as { questions?: unknown; items?: unknown };
  const list = Array.isArray(parsed)
    ? parsed
    : Array.isArray(record?.questions)
      ? record.questions
      : Array.isArray(record?.items)
        ? record.items
        : parsed && typeof parsed === 'object' && 'stem' in (parsed as Record<string, unknown>)
          ? [parsed]
          : undefined;
  if (!Array.isArray(list)) throw new Error('The AI did not return a question list.');
  return list
    .map((item) => normalizeAiQuestion(item, provider, preserveOrder))
    .filter((q): q is GeneratedQuestion => q !== null);
}

export async function rewriteQuestionWithAi({
  config,
  question,
  subject,
  sourceText,
}: {
  config: AiConfig;
  question: {
    stem: string;
    choices: string[];
    answer: number;
    explanation: string;
    type: string;
  };
  subject: string;
  sourceText?: string;
}): Promise<GeneratedQuestion> {
  if (!isAiConfigured(config)) throw new Error('Connect an AI provider in Settings first.');
  const prompt = `You are fixing one question for the ${examLabel(subject)}.
Rewrite the question below so it is clear, complete, self-contained, and has exactly one defensible answer.
Preserve the concept being tested, but repair broken grammar, vague wording, missing context, or ambiguous choices.
Never use "all of the above" or "none of the above". Use exactly four parallel, plausible options for a multiple-choice
item, or exactly True/False for a true/false item. The answer must be fully supported by the source excerpt when one is
provided. If the original item is unsalvageable, write a fresh item from the source excerpt on the same concept.

Return one JSON object only:
{"type":"mcq|application|truefalse","stem":"...","choices":["...","...","...","..."],"answer":0,"explanation":"...","difficulty":"easy|medium|hard"}
The answer is a zero-based index. The explanation must say why the answer is correct and why the main distractor is wrong.
Subject: ${subject}
ORIGINAL QUESTION
Stem: ${question.stem}
Choices: ${question.choices.join(' | ')}
Correct answer: ${question.choices[question.answer] ?? ''}
Explanation: ${question.explanation}
Type: ${question.type}
${sourceText ? `SOURCE EXCERPT\n${truncate(sourceText, 7000)}` : ''}`;
  const raw = await callAi(config, {
    messages: [{ role: 'user', content: prompt }],
    json: true,
    temperature: 0.35,
    maxOutputTokens: 4096,
  });
  const cleaned = raw
    .replace(/^\s*```(?:json)?/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start < 0 || end <= start) throw new Error('The AI did not return readable question JSON.');
    parsed = JSON.parse(cleaned.slice(start, end + 1));
  }
  const item = Array.isArray(parsed) ? parsed[0] : parsed;
  const rewritten = normalizeAiQuestion(item, config.provider);
  if (!rewritten) throw new Error('The AI rewrite was incomplete. Try again.');
  return rewritten;
}

export async function generateQuestionsForSubjectWithAi({
  config,
  subject,
  topic,
  maxQuestions,
  difficulty = 'mixed',
  boardContext,
}: {
  config: AiConfig;
  subject: string;
  topic?: string;
  maxQuestions: number;
  difficulty?: Difficulty | 'mixed';
  boardContext?: string;
}): Promise<GeneratedQuestion[]> {
  if (!isAiConfigured(config)) throw new Error('Connect an AI provider in Settings first.');
  const target = Math.max(1, Math.min(50, Math.trunc(maxQuestions)));
  // Keep each proxy call small. Large batches can exceed the edge worker's compute budget.
  const batchSize = Math.min(5, target);
  const maxAttempts = Math.max(14, Math.ceil(target / batchSize) + 8);
  const all: GeneratedQuestion[] = [];
  const seen = new Set<string>();
  let attempts = 0;

  while (all.length < target && attempts < maxAttempts) {
    attempts += 1;
    const want = Math.min(batchSize, target - all.length);
    const already = all
      .slice(-30)
      .map((question) => `- ${question.stem}`)
      .join('\n');
    const prompt = `You are an expert item writer for the ${examLabel(subject)}.
The selected subject is "${subject}". Write only about this subject. Do not substitute a different exam subject or field.
Write ${want} fresh, exam-quality questions about ${subject}${topic ? `, focused on ${topic}` : ''}.
${difficulty === 'mixed' ? 'Mix easy, medium, and hard items.' : `Make every item ${difficulty}.`}

Rules:
- Use only established, defensible facts from standard ${subject} references.
- At least one third of the items must be application or scenario questions, not simple recall.
- Every multiple-choice item needs exactly four parallel, plausible options and one clearly correct answer.
- Include true/false items only when the statement is unambiguous.
- Never use "all of the above" or "none of the above".
- Vary the position of the correct answer. Do not always put it first.
- Every explanation must say why the answer is right and why the strongest distractor is wrong.
- Do not repeat a concept already covered in this set.
${already ? `\nAlready covered — do not repeat these stems or concepts:\n${already}\n` : ''}
Return a JSON array only. Each item must look like:
{"type":"mcq","stem":"...","choices":["...","...","...","..."],"answer":0,"explanation":"...","difficulty":"easy|medium|hard"}
For true/false use:
{"type":"truefalse","stem":"True or False: ...","choices":["True","False"],"answer":0,"explanation":"...","difficulty":"easy|medium|hard"}
The answer is a zero-based index into choices.
Subject: ${subject}
${topic ? `Topic: ${topic}` : 'Cover the major areas of the subject.'}
${boardContext ? `\nOfficial board coverage and item-writing guidance:\n${boardContext}` : ''}`;
    let raw: string;
    try {
      raw = await callAi(config, {
        messages: [{ role: 'user', content: prompt }],
        json: true,
        temperature: 0.5,
        maxOutputTokens: want <= 5 ? 4096 : 8192,
        timeoutMs: 115_000,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (all.length) break;
      if (isResourceError(message)) {
        throw new Error('The AI hit its compute limit while writing this set. Try fewer questions or a more specific topic.');
      }
      throw error;
    }
    for (const question of parseAiQuestions(raw, config.provider)) {
      const key = question.stem.toLowerCase().replace(/\s+/g, ' ').trim();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      all.push(question);
      if (all.length >= target) break;
    }
    if (all.length < target && all.length === 0) {
      throw new Error('The AI did not return any complete, usable questions. Try again with a more specific topic.');
    }
  }

  return all.slice(0, target);
}

export interface WebSource {
  title?: string;
  uri: string;
}

export interface WebQuestionResult {
  questions: GeneratedQuestion[];
  sources: WebSource[];
  fallback?: string;
}

function isQuotaError(message: string): boolean {
  return /\b429\b|quota|rate.?limit|resource.?exhausted|exceeded your current quota/i.test(message);
}

function isTimeoutError(message: string): boolean {
  return /\b504\b|abort|timed out|timeout|took too long|respond in time|video_timeout/i.test(message);
}

function isResourceError(message: string): boolean {
  return /WORKER_RESOURCE_LIMIT|compute resources|resource limit|not having enough compute|\b546\b/i.test(message);
}

function examLabel(subject: string): string {
  const value = subject.toLowerCase();
  if (/psycholog|personality|abnormal|counseling|developmental|psychological assessment/.test(value)) {
    return 'Philippine Psychology board exam (BLEPP)';
  }
  if (/human resource|labor|employment|compensation|recruitment|training|hr metrics|organizational behavior/.test(value)) {
    return 'CHRA certification exam';
  }
  if (/english|mathematics|science|general education|professional education/.test(value)) {
    return 'Philippine licensure exam for teachers (LET) or civil service exam';
  }
  return 'Philippine board or licensure exam';
}

async function callSkyPrepWebSearch(
  config: AiConfig,
  options: CallOptions
): Promise<{ text: string; sources: WebSource[]; fallback?: string }> {
  const supabase = getSupabase();
  if (!supabase) throw new Error('Online board search needs the SkyPrep AI build.');
  const { data: sessionData } = await supabase.auth.getSession();
  if (!sessionData.session) throw new Error('Sign in again to search for board questions.');
  const { data, error } = await supabase.functions.invoke('gemini-proxy', {
    headers: { Authorization: `Bearer ${sessionData.session.access_token}` },
    body: {
      model: cleanModel(config.model),
      system: options.system,
      messages: options.messages.filter(hasReadableContent).map((message) => ({
        role: message.role ?? 'user',
        content: typeof message.content === 'string' ? message.content : '',
      })),
      json: options.json,
      temperature: options.temperature,
      maxOutputTokens: options.maxOutputTokens,
      timeoutMs: 90_000,
      webSearch: true,
    },
  });
  if (error) {
    const detail = await proxyErrorDetail(error);
    throw new Error(detail || error.message || 'SkyPrep AI could not search for board questions.');
  }
  const result = data as { text?: string; sources?: WebSource[]; fallback?: string } | null;
  return {
    text: result?.text ?? '',
    sources: Array.isArray(result?.sources) ? result.sources : [],
    ...(result?.fallback ? { fallback: result.fallback } : {}),
  };
}

async function callAiWithWebSources(
  config: AiConfig,
  options: CallOptions
): Promise<{ text: string; sources: WebSource[]; fallback?: string }> {
  if (config.provider === 'skyprep') return callSkyPrepWebSearch(config, options);
  if (config.provider === 'gemini') {
    const text = await callGemini(config, { ...options, webSearch: true });
    return { text, sources: [] };
  }
  throw new Error('Online board search needs SkyPrep AI or Gemini. Choose one in Settings.');
}

async function fetchPublicJson(url: string): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`Reference search returned ${response.status}.`);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

async function searchPublicReferences(
  subject: string,
  topic?: string
): Promise<{ brief: string; sources: WebSource[] }> {
  const query = [subject, topic, 'review material'].filter(Boolean).join(' ');
  const parts: string[] = [];
  const sources: WebSource[] = [];

  try {
    const search = (await fetchPublicJson(
      `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&srlimit=5&format=json&origin=*`
    )) as { query?: { search?: Array<{ title?: string }> } };
    const titles = (search.query?.search ?? []).map((item) => item.title ?? '').filter(Boolean);
    if (titles.length) {
      const pages = (await fetchPublicJson(
        `https://en.wikipedia.org/w/api.php?action=query&prop=extracts&explaintext=1&titles=${encodeURIComponent(titles.join('|'))}&format=json&origin=*`
      )) as { query?: { pages?: Record<string, { title?: string; extract?: string }> } };
      for (const page of Object.values(pages.query?.pages ?? {})) {
        const extract = page.extract?.trim();
        if (!page.title || !extract) continue;
        parts.push(`### ${page.title}\n${truncate(extract, 1500)}`);
        sources.push({
          title: `Wikipedia: ${page.title}`,
          uri: `https://en.wikipedia.org/wiki/${encodeURIComponent(page.title.replace(/ /g, '_'))}`,
        });
      }
    }
  } catch {
    // Wikipedia is optional; OpenAlex may still return usable references.
  }

  try {
    const works = (await fetchPublicJson(
      `https://api.openalex.org/works?search=${encodeURIComponent(query)}&per-page=5&select=title,doi,publication_year,abstract_inverted_index`
    )) as {
      results?: Array<{
        title?: string;
        doi?: string;
        publication_year?: number;
        abstract_inverted_index?: Record<string, number[]>;
      }>;
    };
    for (const work of works.results ?? []) {
      const index = work.abstract_inverted_index;
      if (!work.title || !index) continue;
      const words: string[] = [];
      for (const [word, positions] of Object.entries(index)) {
        for (const position of positions) words[position] = word;
      }
      const abstract = words.filter(Boolean).join(' ').trim();
      if (!abstract) continue;
      parts.push(`### ${work.title}${work.publication_year ? ` (${work.publication_year})` : ''}\n${truncate(abstract, 900)}`);
      sources.push({
        title: work.title,
        uri: work.doi ? `https://doi.org/${work.doi.replace(/^https?:\/\/doi.org\//, '')}` : `https://api.openalex.org/works?search=${encodeURIComponent(work.title)}`,
      });
    }
  } catch {
    // Keep whichever references were found.
  }

  return {
    brief: parts.length ? `Public references for ${subject}:\n\n${parts.join('\n\n')}` : '',
    sources,
  };
}

async function generateWebQuestionsViaResearch({
  config,
  subject,
  topic,
  target,
  difficulty,
  boardContext,
}: {
  config: AiConfig;
  subject: string;
  topic?: string;
  target: number;
  difficulty: Difficulty | 'mixed';
  boardContext?: string;
}): Promise<WebQuestionResult> {
  let research = '';
  let sources: WebSource[] = [];
  let fallback = '';
  try {
    const result = await callAiWithWebSources(config, {
      messages: [
        {
          role: 'user',
          content: `You are a Philippine board-exam researcher.
The selected subject is "${subject}". Research only this subject. Ignore any source that is not about ${subject}; do not drift into another subject.
Use Google Search to find publicly available previous questions, review materials, exam recalls,
and official coverage for ${subject}${topic ? `, focused on ${topic}` : ''}.
Focus on the ${examLabel(subject)}.

Return a concise research brief, not questions. Include:
1. Recurring topics and high-yield facts.
2. Common question patterns and typical distractors.
3. Application or scenario angles likely to appear.
4. Source titles and URLs you used.

Keep it under 900 words and write only the brief.
Subject: ${subject}
${topic ? `Topic: ${topic}` : 'Cover the major areas of the subject.'}
${boardContext ? `Official board coverage and item-writing guidance:
${boardContext}` : ''}`,
        },
      ],
      json: false,
      temperature: 0.3,
      maxOutputTokens: 1400,
      timeoutMs: 90_000,
    });
    research = result.text.trim();
    sources = result.sources;
    fallback = result.fallback ?? '';
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (isQuotaError(message)) {
      fallback = 'Web search is out of quota, so SkyPrep wrote fresh board-style questions without online sources.';
    } else if (isTimeoutError(message) || isResourceError(message)) {
      fallback = 'Online search took too long, so SkyPrep wrote fresh board-style questions without online sources.';
    } else {
      throw error;
    }
  }

  if (fallback) {
    const publicReferences = await searchPublicReferences(subject, topic);
    if (publicReferences.brief) {
      research = [research, publicReferences.brief].filter(Boolean).join('\n\n');
      const seenUris = new Set(sources.map((source) => source.uri));
      for (const source of publicReferences.sources) {
        if (seenUris.has(source.uri)) continue;
        seenUris.add(source.uri);
        sources.push(source);
      }
      fallback = 'Google Search is unavailable right now, so SkyPrep used public references instead.';
    }
  }

  const questions = await generateQuestionsForSubjectWithAi({
    config,
    subject,
    topic,
    maxQuestions: target,
    difficulty,
    boardContext: [boardContext, research ? `Research brief from public board-review sources:
${truncate(research, 12000)}` : '']
      .filter(Boolean)
      .join('\n\n'),
  });
  return { questions, sources, ...(fallback ? { fallback } : {}) };
}

export async function generateQuestionsFromWebWithAi({
  config,
  subject,
  topic,
  maxQuestions,
  difficulty = 'mixed',
  boardContext,
}: {
  config: AiConfig;
  subject: string;
  topic?: string;
  maxQuestions: number;
  difficulty?: Difficulty | 'mixed';
  boardContext?: string;
}): Promise<WebQuestionResult> {
  if (!isAiConfigured(config)) throw new Error('Connect SkyPrep AI or Gemini in Settings first.');
  const target = Math.max(1, Math.min(50, Math.trunc(maxQuestions)));
  if (config.provider === 'skyprep') {
    return generateWebQuestionsViaResearch({ config, subject, topic, target, difficulty, boardContext });
  }
  // Search-grounded batches are slower than plain generation; smaller batches keep each proxy call under its timeout.
  const batchSize = Math.min(4, target);
  const maxAttempts = Math.max(14, Math.ceil(target / batchSize) + 8);
  const all: GeneratedQuestion[] = [];
  const sources: WebSource[] = [];
  const seen = new Set<string>();
  let attempts = 0;
  let fallbackUsed = false;
  let serverFallback = '';

  const addQuestions = (items: GeneratedQuestion[]) => {
    for (const question of items) {
      const key = question.stem.toLowerCase().replace(/\s+/g, ' ').trim();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      all.push(question);
      if (all.length >= target) break;
    }
  };

  while (all.length < target && attempts < maxAttempts) {
    attempts += 1;
    const want = Math.min(batchSize, target - all.length);
    const already = all
      .slice(-30)
      .map((question) => `- ${question.stem}`)
      .join('\n');
    const prompt = `You are a Philippine board-exam researcher and expert item writer for the ${examLabel(subject)}.
The selected subject is "${subject}". Write only about this subject. Do not substitute a different exam subject or field.
Use Google Search to find publicly available previous questions, review materials, exam recalls,
and official coverage for ${subject}${topic ? `, focused on ${topic}` : ''}.
Ignore search results that are not about ${subject}.
Study the recurring question patterns, high-yield facts, and the way previous board items were phrased.
Then write ${want} NEW, exam-quality board-style questions inspired by those patterns.
${difficulty === 'mixed' ? 'Mix easy, medium, and hard items.' : `Make every item ${difficulty}.`}

Rules:
- Do not copy any source's question or explanation verbatim. Write fresh wording.
- Use only defensible facts from standard ${subject} references and reputable review sources.
- Include application and scenario items, not only recall.
- Every multiple-choice item needs exactly four parallel, plausible options and one clearly correct answer.
- Never use "all of the above" or "none of the above".
- Vary the position of the correct answer.
- Every explanation must say why the answer is right and why the strongest distractor is wrong.
- Do not repeat a concept already covered in this set.
${already ? `\nAlready covered — do not repeat these stems or concepts:\n${already}\n` : ''}
Return a JSON array only. Each item must look like:
{"type":"mcq","stem":"...","choices":["...","...","...","..."],"answer":0,"explanation":"...","difficulty":"easy|medium|hard"}
For true/false use:
{"type":"truefalse","stem":"True or False: ...","choices":["True","False"],"answer":0,"explanation":"...","difficulty":"easy|medium|hard"}
The answer is a zero-based index into choices.
Subject: ${subject}
${topic ? `Topic: ${topic}` : 'Cover the major areas of the subject.'}
${boardContext ? `
Official board coverage and item-writing guidance:
${boardContext}` : ''}`;
    let result: { text: string; sources: WebSource[]; fallback?: string };
    try {
      result = await callAiWithWebSources(config, {
        messages: [{ role: 'user', content: prompt }],
        json: false,
        temperature: 0.4,
        maxOutputTokens: 4096,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const timedOut = (isTimeoutError(message) || isResourceError(message)) && !isQuotaError(message);
      if (!fallbackUsed && (isQuotaError(message) || timedOut)) {
        fallbackUsed = true;
        const remaining = Math.max(1, target - all.length);
        let fresh: GeneratedQuestion[];
        try {
          fresh = await generateQuestionsForSubjectWithAi({
            config,
            subject,
            topic,
            maxQuestions: remaining,
            difficulty,
            boardContext,
          });
        } catch (fallbackError) {
          const detail = fallbackError instanceof Error ? fallbackError.message : String(fallbackError);
          if (isQuotaError(detail)) {
            throw new Error(
              'Online search and the backup model are both out of quota. Wait a minute, or add your own Gemini API key in Settings.'
            );
          }
          if (isTimeoutError(detail)) {
            throw new Error(
              'Online search and the backup model both took too long. Try fewer questions, a more specific topic, or a faster AI model.'
            );
          }
          throw fallbackError;
        }
        addQuestions(fresh);
        return {
          questions: all.slice(0, target),
          sources,
          fallback: timedOut
            ? 'Online search took too long, so SkyPrep wrote fresh board-style questions without online sources.'
            : 'Web search is out of quota, so SkyPrep wrote fresh board-style questions without online sources.',
        };
      }
      throw error;
    }
    for (const source of result.sources) {
      if (!source.uri || sources.some((item) => item.uri === source.uri)) continue;
      sources.push(source);
    }
    if (result.fallback) serverFallback = result.fallback;
    addQuestions(parseAiQuestions(result.text, config.provider));

    if (serverFallback && all.length < target) {
      const remaining = target - all.length;
      const fresh = await generateQuestionsForSubjectWithAi({
        config,
        subject,
        topic,
        maxQuestions: remaining,
        difficulty,
        boardContext,
      });
      addQuestions(fresh);
      return { questions: all.slice(0, target), sources, fallback: serverFallback };
    }

    if (all.length < target && all.length === 0 && attempts >= 2) {
      throw new Error('The AI could not find usable previous board questions. Try a broader subject or topic.');
    }
  }

  if (!all.length) throw new Error('The AI did not return any complete, usable questions from the web search.');
  return {
    questions: all.slice(0, target),
    sources: sources.slice(0, 12),
    ...(serverFallback ? { fallback: serverFallback } : {}),
  };
}

function transcriptChoiceLabels(segment: string): RegExpMatchArray[] {
  const candidates = [...segment.matchAll(/\b([A-D])\b\s*[.,)]\s*/g)];
  const picked: RegExpMatchArray[] = [];
  let expected = 0;
  for (const candidate of candidates) {
    const letter = candidate[1].toUpperCase().charCodeAt(0) - 65;
    if (letter !== expected) continue;
    picked.push(candidate);
    expected += 1;
    if (expected === 4) break;
  }
  return picked;
}

export function extractQuestionsFromTranscript(text: string, maxQuestions: number): GeneratedQuestion[] {
  const normalized = text.replace(/\s+/g, ' ').trim();
  const labels = [...normalized.matchAll(/\bQuestion\s+(?:\d+|[a-z]+)\s*[.:]?\s*/gi)];
  const questions: GeneratedQuestion[] = [];
  const seen = new Set<string>();

  for (let index = 0; index < labels.length; index += 1) {
    const label = labels[index];
    const start = (label.index ?? 0) + label[0].length;
    const end = index + 1 < labels.length ? (labels[index + 1].index ?? normalized.length) : normalized.length;
    const segment = normalized.slice(start, end).trim();
    if (!segment) continue;

    const choices = transcriptChoiceLabels(segment);
    if (choices.length !== 4) continue;
    const choiceStart = choices[0].index ?? 0;
    const stemEnd = /[.!?]/.test(segment[choiceStart] ?? '') ? choiceStart + 1 : choiceStart;
    const stem = segment.slice(0, stemEnd).trim();
    if (!stem) continue;

    const values: string[] = [];
    for (let choiceIndex = 0; choiceIndex < choices.length; choiceIndex += 1) {
      const choice = choices[choiceIndex];
      const valueStart = (choice.index ?? 0) + choice[0].length;
      const valueEnd =
        choiceIndex + 1 < choices.length ? (choices[choiceIndex + 1].index ?? segment.length) : segment.length;
      const value = segment
        .slice(valueStart, valueEnd)
        .split(/\s+(?:The\s+)?(?:correct\s+)?answer\s*(?:is|:)/i)[0]
        .trim()
        .replace(/^[,.;:\s-]+|[,.;:\s-]+$/g, '');
      if (!value) break;
      values.push(value);
    }
    if (values.length !== 4) continue;

    const answer = segment.match(/(?:The\s+)?(?:correct\s+)?answer\s*(?:is|:)\s*(?:letter\s*)?([A-D])\b/i);
    if (!answer) continue;
    const answerIndex = answer[1].toUpperCase().charCodeAt(0) - 65;
    const explanation =
      segment
        .slice((answer.index ?? 0) + answer[0].length)
        .trim()
        .replace(/^[,.;:\s-]+/, '') || `The video identifies ${values[answerIndex]} as the correct answer.`;

    const key = stem.toLowerCase().replace(/\s+/g, ' ').trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    questions.push({
      type: 'definition',
      stem,
      choices: values,
      answer: answerIndex,
      explanation,
      excerpt: stem,
      difficulty: 'medium',
      tags: ['video', 'copied'],
    });
    if (questions.length >= maxQuestions) break;
  }

  return questions;
}

export async function generateQuestionsWithAi({
  config,
  text,
  title,
  subject,
  maxQuestions,
  difficulty = 'mixed',
  boardContext = boardContextForSubject(subject),
  extractQuestions = false,
}: {
  config: AiConfig;
  text: string;
  title: string;
  subject: string;
  maxQuestions: number;
  difficulty?: Difficulty | 'mixed';
  boardContext?: string;
  extractQuestions?: boolean;
}): Promise<GeneratedQuestion[]> {
  if (extractQuestions) {
    const copied = extractQuestionsFromTranscript(text, maxQuestions);
    if (copied.length >= 3) return copied;
  }
  const chunks = chunkText(text);
  if (!chunks.length) throw new Error('There is not enough readable text to send to the AI.');
  const batchSize = 12;
  const perChunk = Math.max(batchSize, Math.ceil(maxQuestions / chunks.length));
  const all: GeneratedQuestion[] = [];
  const seen = new Set<string>();

  for (const chunk of chunks) {
    let chunkAdded = 0;
    let attempts = 0;
    const maxAttempts = Math.ceil(perChunk / batchSize) + 3;

    while (chunkAdded < perChunk && all.length < maxQuestions && attempts < maxAttempts) {
      attempts += 1;
      const want = Math.min(batchSize, perChunk - chunkAdded, maxQuestions - all.length);
      const already = all
        .slice(-24)
        .map((question) => `- ${question.stem}`)
        .join('\n');
      const stepTwo = extractQuestions
        ? `STEP 2 — COPY THE QUESTIONS FROM THE VIDEO
The transcript is usually a review video that already contains a quiz. Copy up to ${want} questions exactly
as they appear in the transcript, in their original order.
- Start with the next explicit question after the items already copied below.
- Preserve the exact question stems and answer choices. Clean only obvious speech-to-text errors.
- If the video states the answer ("The answer is B" or "Answer: trephination"), map it to the correct zero-based index.
- Preserve the video's explanation for the answer. If the video gives no explanation, add a short accurate one.
- Do not invent extra questions or extra choices. If there are fewer explicit questions than requested, return only
  the questions that are actually in the video.
- If the transcript contains no explicit quiz questions, write fresh questions from the lecture content instead.`
        : `STEP 2 — WRITE FRESH QUESTIONS
Create up to ${want} board-style questions from that analysis. ${difficulty === 'mixed' ? 'Mix easy, medium, and hard items.' : `Make every item ${difficulty}.`}
- multiple-choice questions with exactly 4 plausible options, including application or scenario questions
- true/false questions where the statement is clearly true or false according to the material

Do not copy sample questions, review questions, or an answer key that may appear in the material. Use them only
as clues about what the source considers important. Write every question and explanation in fresh wording.
${boardContext ? `\nBoard coverage to prioritize:\n${boardContext}\n` : ''}

At least one third of the questions should be application or scenario questions: set "type": "application" and
ask the student to use the lesson in a new situation, not just recall a definition.`;

      const prompt = `You are an expert item writer and content analyst for the ${examLabel(subject)}.
The selected subject is "${subject}". Write only about this subject. Do not substitute a different exam subject or field.
Use ONLY the reading material below. Do not invent facts that are not supported by it.

STEP 1 — EXTRACT AND ANALYZE
Before writing anything, analyze the material:
- identify the central concepts, definitions, key terms, authors, dates, processes, and comparisons
- notice examples, applications, exceptions, and likely exam traps
- separate what is essential from what is background detail

${stepTwo}

${already ? `ALREADY ${extractQuestions ? 'COPIED' : 'WRITTEN'} — do not repeat these:\n${already}\n` : ''}
QUALITY CHECK BEFORE RETURNING
Re-read every item and delete it if any of these are true:
- the stem is incomplete, vague, or could have more than one correct answer
- the correct option is not directly supported by the reading material
- a distractor is also correct, or the choices are not parallel and plausible
- the answer is ambiguous without outside knowledge
- the item uses "all of the above" or "none of the above"
Returning fewer strong questions is better than returning a long list of weak ones. Every MCQ must have exactly
four complete options. A true/false statement must be unambiguously true or false from the material.

Return a JSON array only. Each item must look like:
{"type":"mcq","stem":"...","choices":["...","...","...","..."],"answer":0,"explanation":"...","difficulty":"easy|medium|hard"}
For true/false items use:
{"type":"truefalse","stem":"True or False: ...","choices":["True","False"],"answer":0,"explanation":"..."}
The answer is a zero-based index into choices. Vary which option is correct; never assume the first option.
Every explanation must explain why the answer is right and, when useful, why the others are wrong.
Subject: ${subject}
Source title: ${title}

READING MATERIAL
${chunk}`;
      const raw = await callAi(config, {
        messages: [{ role: 'user', content: prompt }],
        json: true,
        temperature: 0.45,
        maxOutputTokens: 8192,
        timeoutMs: 240_000,
      });
      let added = 0;
      for (const question of parseAiQuestions(raw, config.provider, extractQuestions)) {
        const key = question.stem.toLowerCase().replace(/\s+/g, ' ').trim();
        if (!key || seen.has(key)) continue;
        seen.add(key);
        all.push(question);
        chunkAdded += 1;
        added += 1;
        if (chunkAdded >= perChunk || all.length >= maxQuestions) break;
      }
      if (!added) break;
    }
    if (all.length >= maxQuestions) break;
  }

  if (!all.length) throw new Error('The AI did not return any complete, usable questions from this material. Try again, or add more explanatory text.');
  return all.slice(0, maxQuestions);
}
