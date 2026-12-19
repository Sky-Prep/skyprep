import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const proxy = vi.hoisted(() => ({
  calls: [] as Array<{ messages?: Array<{ content?: string }> }>,
  sources: [] as Array<{ title?: string; uri: string }>,
  fallback: '' as string,
  researchError: '' as string,
  generation: 0,
}));

vi.mock('./supabase', () => ({
  getSupabase: () => ({
    auth: {
      getSession: async () => ({ data: { session: { access_token: 'test-token' } } }),
    },
    functions: {
      invoke: async (_name: string, options: { body: { messages?: Array<{ content?: string }> } }) => {
        proxy.calls.push(options.body);
        const prompt = options.body.messages?.[0]?.content ?? '';
        if (/Return a concise research brief/i.test(prompt)) {
          if (proxy.researchError) {
            return {
              data: null,
              error: { context: new Response(JSON.stringify({ error: proxy.researchError }), { status: 546 }) },
            };
          }
          return {
            data: { text: 'Recurring topics: leadership, motivation, and group dynamics.', sources: proxy.sources, fallback: proxy.fallback },
            error: null,
          };
        }
        const want = Math.max(1, Number(prompt.match(/Write (\d+) (?:fresh|NEW)/i)?.[1] ?? 1));
        return {
          data: {
            text: JSON.stringify(
              Array.from({ length: want }, () => {
                proxy.generation += 1;
                return {
                  type: 'mcq',
                  stem: `Which concept is tested in generated item ${proxy.generation}?`,
                  choices: ['Alpha', 'Beta', 'Gamma', 'Delta'],
                  answer: 0,
                  explanation: 'This explanation is long enough to pass the question parser checks.',
                  difficulty: 'easy',
                };
              })
            ),
            sources: [],
          },
          error: null,
        };
      },
    },
  }),
  SUPABASE_READY: true,
}));

import { generateQuestionsFromWebWithAi } from './ai';

beforeEach(() => {
  proxy.calls = [];
  proxy.sources = [];
  proxy.fallback = '';
  proxy.researchError = '';
  proxy.generation = 0;
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('SkyPrep web search', () => {
  it('researches once, then writes questions with the brief', async () => {
    proxy.sources = [{ title: 'PRC', uri: 'https://prc.gov.ph' }];
    const result = await generateQuestionsFromWebWithAi({
      config: { provider: 'skyprep', apiKey: '', model: 'gemini-3.8-flash' },
      subject: 'Industrial / Organizational Psychology',
      maxQuestions: 1,
    });

    expect(proxy.calls).toHaveLength(2);
    expect(proxy.calls[0]?.messages?.[0]?.content).toContain('research brief');
    expect(proxy.calls[1]?.messages?.[0]?.content).toContain('Research brief from public board-review sources');
    expect(result.questions).toHaveLength(1);
    expect(result.sources).toEqual([{ title: 'PRC', uri: 'https://prc.gov.ph' }]);
    expect(result.fallback).toBeUndefined();
  });

  it('uses public references when Google Search is out of quota', async () => {
    proxy.fallback = 'Web search is out of quota, so SkyPrep wrote fresh questions without online sources.';
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('list=search')) {
          return { ok: true, json: async () => ({ query: { search: [{ title: 'Industrial and organizational psychology' }] } }) };
        }
        if (url.includes('prop=extracts')) {
          return {
            ok: true,
            json: async () => ({
              query: { pages: { 1: { title: 'Industrial and organizational psychology', extract: 'I/O psychology applies psychological theories to workplaces.' } } },
            }),
          };
        }
        return { ok: true, json: async () => ({ results: [] }) };
      })
    );

    const result = await generateQuestionsFromWebWithAi({
      config: { provider: 'skyprep', apiKey: '', model: 'gemini-3.8-flash' },
      subject: 'Industrial / Organizational Psychology',
      maxQuestions: 1,
    });

    expect(result.questions).toHaveLength(1);
    expect(result.sources[0]?.title).toContain('Wikipedia');
    expect(result.fallback).toContain('public references');
    expect(proxy.calls[1]?.messages?.[0]?.content).toContain('Public references for Industrial / Organizational Psychology');
  });

  it('uses the selected subject in English instead of psychology prompts', async () => {
    const result = await generateQuestionsFromWebWithAi({
      config: { provider: 'skyprep', apiKey: '', model: 'gemini-3.8-flash' },
      subject: 'English',
      maxQuestions: 1,
    });

    const prompts = proxy.calls.map((call) => call.messages?.[0]?.content ?? '');
    expect(prompts).toHaveLength(2);
    for (const prompt of prompts) {
      expect(prompt).toContain('English');
      expect(prompt).not.toMatch(/psycholog/i);
    }
    expect(prompts[0]).toContain('licensure exam for teachers');
    expect(prompts[0]).toContain('Research only this subject');
    for (const prompt of prompts.slice(1)) {
      expect(prompt).toContain('Write only about this subject');
    }
    expect(result.questions).toHaveLength(1);
  });

  it('writes all 50 requested search questions in batches', async () => {
    const result = await generateQuestionsFromWebWithAi({
      config: { provider: 'skyprep', apiKey: '', model: 'gemini-3.8-flash' },
      subject: 'English',
      maxQuestions: 50,
    });

    expect(result.questions).toHaveLength(50);
    expect(new Set(result.questions.map((question) => question.stem)).size).toBe(50);
    expect(proxy.calls).toHaveLength(11);
    for (const prompt of proxy.calls.slice(1).map((call) => call.messages?.[0]?.content ?? '')) {
      expect(prompt).toContain('English');
      expect(prompt).toContain('Write only about this subject');
    }
  });

  it('falls back to fresh questions when the search worker hits its compute limit', async () => {
    proxy.researchError = 'Function failed due to not having enough compute resources (please check logs)';
    const result = await generateQuestionsFromWebWithAi({
      config: { provider: 'skyprep', apiKey: '', model: 'gemini-3.8-flash' },
      subject: 'English',
      maxQuestions: 1,
    });

    expect(result.questions).toHaveLength(1);
    expect(result.sources).toEqual([]);
    expect(result.fallback).toContain('took too long');
    expect(proxy.calls).toHaveLength(2);
  });

  it('uses the proxy fallback instead of showing a timeout error', async () => {
    proxy.fallback = 'Online search timed out, so SkyPrep wrote fresh questions without online sources.';
    const result = await generateQuestionsFromWebWithAi({
      config: { provider: 'skyprep', apiKey: '', model: 'gemini-3.8-flash' },
      subject: 'Industrial / Organizational Psychology',
      maxQuestions: 1,
    });

    expect(result.questions).toHaveLength(1);
    expect(result.sources).toEqual([]);
    expect(result.fallback).toContain('timed out');
  });
});
