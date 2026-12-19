import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta';
const VIDEO_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.5-flash',
  'gemini-flash-latest',
  'gemini-3.7-flash',
];
const FALLBACK_MODELS = [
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
const NON_TEXT_MODEL = /(embedding|aqa|imagen|veo|tts|audio|image|video|live)/i;
let modelCache: { key: string; at: number; models: string[] } | null = null;

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

interface ProxyMessage {
  role?: 'user' | 'assistant';
  content?: string;
  images?: Array<{ mime?: string; data?: string }>;
}

interface ProxyBody {
  model?: string;
  system?: string;
  messages?: ProxyMessage[];
  json?: boolean;
  temperature?: number;
  maxOutputTokens?: number;
  videoUrl?: string;
  timeoutMs?: number;
  listModels?: boolean;
  transcriptOnly?: boolean;
  webSearch?: boolean;
  videoFps?: number;
  videoLowResolution?: boolean;
}

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

function errorMessage(payload: unknown): string {
  const data = payload as { error?: { message?: string }; message?: string } | null;
  return data?.error?.message ?? data?.message ?? '';
}

interface WebSource {
  title?: string;
  uri: string;
}

function sourcesFrom(payload: unknown): WebSource[] {
  const data = payload as {
    candidates?: Array<{
      groundingMetadata?: { groundingChunks?: Array<{ web?: { title?: string; uri?: string } }> };
    }>;
  } | null;
  const chunks = data?.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
  const seen = new Set<string>();
  const sources: WebSource[] = [];
  for (const chunk of chunks) {
    const uri = chunk.web?.uri?.trim();
    if (!uri || seen.has(uri)) continue;
    seen.add(uri);
    sources.push({ uri, ...(chunk.web?.title ? { title: chunk.web.title } : {}) });
  }
  return sources;
}

function textFrom(payload: unknown): string {
  const data = payload as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  } | null;
  return (data?.candidates?.[0]?.content?.parts ?? [])
    .map((part) => (typeof part.text === 'string' ? part.text : ''))
    .join('')
    .trim();
}

function geminiContents(body: ProxyBody) {
  let attachedVideo = false;
  return (body.messages ?? [])
    .filter((message) => String(message.content ?? '').trim() || message.images?.length)
    .map((message) => {
      const parts: Array<Record<string, unknown>> = [];
      if (body.videoUrl && !attachedVideo && message.role !== 'assistant') {
        const videoPart: Record<string, unknown> = { fileData: { fileUri: body.videoUrl } };
        if (body.videoFps) videoPart.videoMetadata = { fps: body.videoFps };
        parts.push(videoPart);
        attachedVideo = true;
      }
      if (message.content?.trim()) parts.push({ text: message.content.trim() });
      for (const image of (message.images ?? []).slice(0, 4)) {
        if (image.mime && image.data) {
          parts.push({ inlineData: { mimeType: image.mime, data: image.data } });
        }
      }
      return { role: message.role === 'assistant' ? 'model' : 'user', parts };
    });
}

function youtubeVideoId(value: string): string {
  const input = value.trim();
  if (!input) return '';
  try {
    const parsed = new URL(input);
    if (parsed.hostname === 'youtu.be') return parsed.pathname.replace(/^\//, '').split('/')[0] ?? '';
    if (parsed.hostname.endsWith('youtube.com') || parsed.hostname.endsWith('youtube-nocookie.com')) {
      const fromQuery = parsed.searchParams.get('v');
      if (fromQuery) return fromQuery;
      const match = parsed.pathname.match(/\/(?:embed|shorts|live)\/([^/?#]+)/);
      if (match) return match[1];
    }
  } catch {
    // Not a URL; fall through to the plain-ID check.
  }
  return /^[a-zA-Z0-9_-]{11}$/.test(input) ? input : '';
}

function decodeEntities(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCharCode(parseInt(code, 16)));
}

interface CaptionResult {
  text: string;
  title: string;
}

async function youtubeCaptions(videoId: string): Promise<CaptionResult> {
  const userAgent =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15';
  const watch = await fetch(`https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}&hl=en`, {
    headers: { 'User-Agent': userAgent, 'Accept-Language': 'en-US,en;q=0.9' },
  });
  if (!watch.ok) throw new Error('YouTube did not return this video.');
  const html = await watch.text();
  const visitorData = html.match(/"VISITOR_DATA":"([^"]+)"/)?.[1] ?? '';
  const player = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-YouTube-Client-Name': '101',
      'X-YouTube-Client-Version': '1.02',
      'X-Goog-Visitor-Id': visitorData,
      'User-Agent': userAgent,
    },
    body: JSON.stringify({
      context: {
        client: {
          clientName: 'VISIONOS',
          clientVersion: '1.02',
          deviceMake: 'Apple',
          deviceModel: 'RealityDevice17,1',
          userAgent,
          osName: 'visionOS',
          osVersion: '26.5.23O471',
          hl: 'en',
          visitorData,
        },
      },
      videoId,
    }),
  });
  if (!player.ok) throw new Error('YouTube could not load this video.');
  const data = (await player.json()) as {
    playabilityStatus?: { status?: string; reason?: string };
    videoDetails?: { title?: string };
    captions?: {
      playerCaptionsTracklistRenderer?: {
        captionTracks?: Array<{ baseUrl?: string; languageCode?: string; kind?: string }>;
      };
    };
  };
  if (data.playabilityStatus?.status && data.playabilityStatus.status !== 'OK') {
    throw new Error(data.playabilityStatus.reason || 'This video is not available.');
  }
  const tracks = data.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? [];
  const track =
    tracks.find((item) => item.languageCode === 'en' && item.kind !== 'asr') ??
    tracks.find((item) => item.languageCode?.startsWith('en')) ??
    tracks[0];
  if (!track?.baseUrl) return { text: '', title: data.videoDetails?.title ?? '' };
  const caption = await fetch(`${track.baseUrl}&fmt=json3`, { headers: { 'User-Agent': userAgent } });
  if (!caption.ok) throw new Error('YouTube did not return captions for this video.');
  const payload = (await caption.json()) as {
    events?: Array<{ segs?: Array<{ utf8?: string }> }>;
  };
  const text = decodeEntities(
    (payload.events ?? [])
      .flatMap((event) => event.segs ?? [])
      .map((segment) => segment.utf8 ?? '')
      .join('')
  )
    .replace(/\s+/g, ' ')
    .trim();
  return { text, title: data.videoDetails?.title ?? '' };
}

async function availableModels(apiKey: string): Promise<string[]> {
  const now = Date.now();
  if (modelCache && modelCache.key === apiKey && now - modelCache.at < 10 * 60_000) {
    return modelCache.models;
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8_000);
    let upstream: Response;
    try {
      upstream = await fetch(`${GEMINI_URL}/models?key=${encodeURIComponent(apiKey)}&pageSize=200`, {
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
    if (!upstream.ok) return [];
    const data = (await upstream.json()) as {
      models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
    };
    const models = (data.models ?? [])
      .map((model) => String(model.name ?? '').replace(/^models\//, ''))
      .filter((name) => /^gemini/i.test(name) && !NON_TEXT_MODEL.test(name))
      .filter((name) => {
        const methods = data.models?.find((model) => String(model.name ?? '').replace(/^models\//, '') === name)?.supportedGenerationMethods;
        return !methods || methods.includes('generateContent');
      });
    const ordered = [
      ...models.filter((name) => /flash/i.test(name)),
      ...models.filter((name) => !/flash/i.test(name)),
    ];
    modelCache = { key: apiKey, at: now, models: ordered };
    return ordered;
  } catch {
    return [];
  }
}

async function generate(model: string, apiKey: string, body: ProxyBody, useThinking: boolean) {
  const maxOutputTokens = Math.min(
    Math.max(Number(body.maxOutputTokens) || 2048, 512),
    body.videoUrl && !body.json ? 1024 : 32768
  );
  const generationConfig: Record<string, unknown> = {
    temperature: typeof body.temperature === 'number' ? body.temperature : 0.6,
    maxOutputTokens,
    ...(body.videoUrl && body.videoLowResolution !== false
      ? { mediaResolution: 'MEDIA_RESOLUTION_LOW' }
      : {}),
  };
  if (body.json) generationConfig.responseMimeType = 'application/json';
  if (useThinking && /flash/i.test(model)) generationConfig.thinkingConfig = { thinkingBudget: 0 };

  const timeoutMs = Math.min(Math.max(Number(body.timeoutMs) || 90_000, 15_000), 300_000);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(`${GEMINI_URL}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        ...(body.system ? { systemInstruction: { parts: [{ text: body.system }] } } : {}),
        contents: geminiContents(body),
        ...(body.webSearch ? { tools: [{ google_search: {} }] } : {}),
        generationConfig,
      }),
    });
  } finally {
    clearTimeout(timer);
  }
}

async function callGemini(
  apiKey: string,
  body: ProxyBody
): Promise<{ text: string; model: string; sources: WebSource[]; fallback?: string }> {
  const selected = String(body.model ?? '').replace(/^models\//, '').trim();
  // JSON item-writing calls already name a model. Skipping discovery keeps each batch well inside the worker budget.
  const discovered = body.videoUrl || body.webSearch || body.json ? [] : await availableModels(apiKey);
  const selectedAvailable = !discovered.length || discovered.includes(selected);
  const discoveredFlash = discovered.filter((name) => /flash/i.test(name)).slice(0, 4);
  const fastVideoModel = /flash-lite/i.test(selected) ? selected : VIDEO_MODELS[0];
  const candidates = body.videoUrl
    ? Array<string>(5).fill(fastVideoModel)
    : [
        ...new Set([
          selectedAvailable ? selected : '',
          ...discoveredFlash,
          ...FALLBACK_MODELS,
        ].filter(Boolean)),
      ].slice(0, 20);
  let lastError = 'Gemini did not return an answer.';
  const attempts: string[] = [];
  // Search grounding is slow. Leave room to retry the same model without search before the function deadline.
  const requestBody = body.videoUrl
    ? { ...body, timeoutMs: Math.min(Number(body.timeoutMs) || 25_000, 25_000) }
    : body.webSearch
      ? { ...body, timeoutMs: Math.min(Number(body.timeoutMs) || 55_000, 55_000) }
      : { ...body, timeoutMs: Math.min(Number(body.timeoutMs) || 115_000, 115_000) };
  const deadline = Date.now() + (body.videoUrl ? 130_000 : body.webSearch ? 85_000 : 115_000);

  for (const [index, model] of candidates.entries()) {
    if (body.videoUrl && index > 0) await new Promise((resolve) => setTimeout(resolve, 1200));
    const remaining = body.videoUrl || body.webSearch ? deadline - Date.now() : Number.POSITIVE_INFINITY;
    if (remaining < 15_000) break;
    const requestForModel = body.videoUrl
      ? { ...requestBody, timeoutMs: Math.min(Number(requestBody.timeoutMs) || 120_000, remaining) }
      : body.webSearch
        ? { ...requestBody, timeoutMs: Math.min(Number(requestBody.timeoutMs) || 55_000, remaining) }
        : requestBody;
    let upstream: Response;
    try {
      upstream = await generate(model, apiKey, requestForModel, body.videoUrl ? false : true);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      lastError = `Gemini ${model} failed${detail ? `: ${detail}` : ''}`;
      attempts.push(`${model}: ${detail || 'request failed'}`);
      continue;
    }
    if (upstream.status === 400 && body.videoUrl) {
      // Older models reject videoMetadata or mediaResolution; retry without both hints.
      requestForModel.videoFps = undefined;
      requestForModel.videoLowResolution = false;
      upstream = await generate(model, apiKey, requestForModel, false);
    }
    if (upstream.status === 400) {
      // Some aliases reject thinkingConfig even though they accept generateContent.
      upstream = await generate(model, apiKey, requestForModel, false);
    }
    if (!upstream.ok) {
      let detail = '';
      try {
        detail = errorMessage(await upstream.json());
      } catch {
        // ignore malformed upstream errors
      }
      lastError = `Gemini ${model} failed (${upstream.status})${detail ? `: ${detail}` : ''}`;
      attempts.push(`${model}: HTTP ${upstream.status}${detail ? ` ${detail}` : ''}`);
      if (body.webSearch && upstream.status === 400) continue;
      if ([401, 403, 404, 429, 500, 502, 503, 504].includes(upstream.status)) continue;
      if (/not found|not supported|does not exist|invalid model|unknown model/i.test(detail)) continue;
      throw new Error(lastError);
    }
    const data = await upstream.json();
    const text = textFrom(data);
    if (text) return { text, model, sources: sourcesFrom(data) };
    lastError = `Gemini ${model} returned no text.`;
    attempts.push(`${model}: no text`);
  }
  const busy = body.videoUrl && attempts.length > 0 && attempts.every((entry) => /HTTP 503/.test(entry));
  const quotaHit = body.webSearch && attempts.some((entry) => /HTTP 429|quota|rate.?limit/i.test(entry));
  const error = new Error(
    busy
      ? 'Gemini is busy right now. Tap Review video again in a moment.'
      : quotaHit
        ? 'Online search is out of quota. SkyPrep will use public psychology references instead.'
        : lastError
  ) as Error & { attempts?: string[] };
  error.attempts = attempts;
  throw error;
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });
  if (request.method !== 'POST') return response({ error: 'Use POST.' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const geminiKey = Deno.env.get('GEMINI_API_KEY');
  if (!supabaseUrl || !anonKey) return response({ error: 'Supabase function is not configured.' }, 500);
  if (!geminiKey) return response({ error: 'GEMINI_API_KEY is not set on this project.' }, 500);

  const authorization = request.headers.get('Authorization') ?? '';
  if (!authorization.startsWith('Bearer ')) return response({ error: 'Sign in to use SkyPrep AI.' }, 401);
  const token = authorization.slice('Bearer '.length).trim();
  if (!token) return response({ error: 'Sign in to use SkyPrep AI.' }, 401);

  const supabase = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  // Pass the user JWT explicitly; getUser() without it looks for a stored session.
  const { data: authData, error: authError } = await supabase.auth.getUser(token);
  if (authError || !authData.user) return response({ error: 'Your session expired. Sign in again.' }, 401);

  let body: ProxyBody;
  try {
    body = await request.json();
  } catch {
    return response({ error: 'Send a JSON request body.' }, 400);
  }
  if (body.listModels) {
    try {
      return response({ models: await availableModels(geminiKey) });
    } catch (error) {
      return response({ error: error instanceof Error ? error.message : 'Could not list models.' }, 502);
    }
  }
  if (body.transcriptOnly) {
    const videoId = youtubeVideoId(String(body.videoUrl ?? ''));
    if (!videoId) return response({ error: 'Paste a valid YouTube video link.' }, 400);
    try {
      const captions = await youtubeCaptions(videoId);
      if (!captions.text) {
        return response(
          { error: 'This video has no captions. SkyPrep can still watch it with AI, but it takes longer.', code: 'NO_CAPTIONS' },
          422
        );
      }
      return response({ text: captions.text, title: captions.title, model: 'youtube-captions' });
    } catch (error) {
      return response({ error: error instanceof Error ? error.message : 'Could not read the video captions.' }, 502);
    }
  }
  if (!Array.isArray(body.messages) || !body.messages.length) {
    return response({ error: 'A message is required.' }, 400);
  }

  try {
    const result = await callGemini(geminiKey, body);
    return response(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'SkyPrep AI failed.';
    const attempts = (error as { attempts?: string[] }).attempts;
    if (/abort|timed out|timeout/i.test(message)) {
      if (body.videoUrl || body.videoFps) {
        return response(
          {
            error: 'Video analysis took too long. Try a shorter video, or paste the transcript below and generate from it.',
            code: 'VIDEO_TIMEOUT',
            attempts,
          },
          504
        );
      }
      if (body.webSearch) {
        return response(
          {
            error: 'Online search took too long. Try fewer questions, a more specific topic, or a faster AI model.',
            code: 'WEB_SEARCH_TIMEOUT',
          },
          504
        );
      }
      return response(
        {
          error: 'SkyPrep AI took too long to answer. Try fewer questions or a faster AI model.',
          code: 'AI_TIMEOUT',
        },
        504
      );
    }
    return response({ error: message, attempts }, 502);
  }
});
