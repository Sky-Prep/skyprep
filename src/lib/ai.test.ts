import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  chatWithAi,
  extractQuestionsFromTranscript,
  generateDevotionsWithAi,
  generateQuestionsForSubjectWithAi,
  generateQuestionsFromWebWithAi,
  generateQuestionsWithAi,
  listGeminiModels,
  mergeGeminiModels,
  rewriteQuestionWithAi,
  tidyAiText,
  transcribeYouTubeWithAi,
} from './ai';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('AI provider', () => {
  it('parses AI questions, maps the answer, and includes true/false items', async () => {
    const payload = {
      candidates: [
        {
          content: {
            parts: [
              {
                text: JSON.stringify([
                  {
                    type: 'application',
                    stem: 'Which theorist is associated with the collective unconscious?',
                    choices: ['Carl Jung', 'Sigmund Freud', 'B. F. Skinner', 'Alfred Adler'],
                    answer: 0,
                    explanation: 'Jung developed analytical psychology and the collective unconscious.',
                    difficulty: 'medium',
                  },
                  {
                    type: 'truefalse',
                    stem: 'True or False: The id operates on the reality principle.',
                    choices: ['True', 'False'],
                    answer: 1,
                    explanation: 'The id operates on the pleasure principle; the ego follows reality.',
                  },
                ]),
              },
            ],
          },
        },
      ],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => payload,
      })
    );

    const questions = await generateQuestionsWithAi({
      config: { provider: 'gemini', apiKey: 'test-key', model: 'gemini-3.8-flash' },
      text: 'Psychology reading material. '.repeat(10),
      title: 'Chapter 1',
      subject: 'Psychology',
      maxQuestions: 2,
    });

    const request = JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body)) as {
      contents: { parts: { text: string }[] }[];
    };
    const prompt = request.contents[0].parts[0].text;
    expect(prompt).toContain('EXTRACT AND ANALYZE');
    expect(prompt).toContain('Do not copy sample questions');
    expect(prompt).toContain('At least one third');
    expect(questions).toHaveLength(2);
    expect(questions[0].choices[questions[0].answer]).toBe('Carl Jung');
    expect(questions[1].type).toBe('truefalse');
    expect(questions[1].choices[questions[1].answer]).toBe('False');
    expect(questions[0].type).toBe('application');
    expect(questions[0].tags).toContain('gemini');
  });

  it('uses the selected subject for source-based generation', async () => {
    const payload = {
      candidates: [
        {
          content: {
            parts: [
              {
                text: JSON.stringify([
                  {
                    type: 'mcq',
                    stem: 'Which sentence uses the past perfect tense correctly?',
                    choices: [
                      'She had finished the report before the meeting.',
                      'She has finished the report before the meeting.',
                      'She finished the report before the meeting.',
                      'She finishes the report before the meeting.',
                    ],
                    answer: 0,
                    explanation: 'The past perfect uses had plus the past participle for an action completed before another past action.',
                  },
                ]),
              },
            ],
          },
        },
      ],
    };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => payload }));

    await generateQuestionsWithAi({
      config: { provider: 'gemini', apiKey: 'test-key', model: 'gemini-3.8-flash' },
      text: 'English grammar material about verb tenses and sentence structure. '.repeat(10),
      title: 'English Review',
      subject: 'English',
      maxQuestions: 1,
    });

    const request = JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body)) as {
      contents: { parts: { text: string }[] }[];
    };
    const prompt = request.contents[0].parts[0].text;
    expect(prompt).toContain('Philippine licensure exam for teachers');
    expect(prompt).toContain('The selected subject is "English"');
    expect(prompt).not.toContain('Psychology board exam');
  });

  it('accepts object options, string answer indexes, and reason explanations', async () => {
    const payload = {
      candidates: [
        {
          content: {
            parts: [
              {
                text: JSON.stringify({
                  questions: [
                    {
                      type: 'mcq',
                      stem: 'Which defense mechanism redirects unacceptable impulses into acceptable behavior?',
                      options: {
                        A: 'A. Sublimation',
                        B: 'B. Projection',
                        C: 'C. Denial',
                        D: 'D. Regression',
                      },
                      answer: '0',
                      reason: 'Sublimation channels unacceptable impulses into socially acceptable activities.',
                    },
                  ],
                }),
              },
            ],
          },
        },
      ],
    };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => payload }));

    const questions = await generateQuestionsWithAi({
      config: { provider: 'gemini', apiKey: 'test-key', model: 'gemini-3.8-flash' },
      text: 'Psychology reading material about defense mechanisms and therapy. '.repeat(10),
      title: 'Chapter 1',
      subject: 'Psychology',
      maxQuestions: 1,
    });

    expect(questions).toHaveLength(1);
    expect(questions[0].choices[questions[0].answer]).toBe('Sublimation');
  });

  it('recovers a question from a JSON object with a short preamble', async () => {
    const question = {
      type: 'mcq',
      stem: 'Which theorist is most associated with the collective unconscious?',
      choices: ['Carl Jung', 'Sigmund Freud', 'B. F. Skinner', 'Alfred Adler'],
      answer: 'A',
      explanation: 'Jung developed analytical psychology and the collective unconscious.',
    };
    const payload = {
      candidates: [
        {
          content: {
            parts: [{ text: `Here is the question JSON:\n${JSON.stringify({ questions: [question] })}\nUse it carefully.` }],
          },
        },
      ],
    };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => payload }));

    const questions = await generateQuestionsWithAi({
      config: { provider: 'gemini', apiKey: 'test-key', model: 'gemini-3.8-flash' },
      text: 'Psychology reading material about personality theories. '.repeat(10),
      title: 'Chapter 1',
      subject: 'Psychology',
      maxQuestions: 1,
    });

    expect(questions).toHaveLength(1);
    expect(questions[0].choices[questions[0].answer]).toBe('Carl Jung');
  });

  it('writes a full question set from a subject and topic', async () => {
    const payload = {
      candidates: [
        {
          content: {
            parts: [
              {
                text: JSON.stringify([
                  {
                    type: 'mcq',
                    stem: 'A supervisor gives clear goals and support. Which leadership style is shown?',
                    choices: ['Transformational', 'Laissez-faire', 'Transactional', 'Autocratic'],
                    answer: 0,
                    explanation: 'Transformational leaders provide individualized support and a shared vision, unlike the other styles.',
                    difficulty: 'medium',
                  },
                  {
                    type: 'application',
                    stem: 'A worker is praised only when meeting a quota. Which theory best explains the behavior?',
                    choices: ['Operant conditioning', 'Humanistic theory', 'Psychoanalysis', 'Gestalt theory'],
                    answer: 0,
                    explanation: 'Operant conditioning explains behavior through reinforcement and punishment contingencies.',
                    difficulty: 'hard',
                  },
                ]),
              },
            ],
          },
        },
      ],
    };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => payload }));

    const questions = await generateQuestionsForSubjectWithAi({
      config: { provider: 'gemini', apiKey: 'test-key', model: 'gemini-3.8-flash' },
      subject: 'Industrial Psychology',
      topic: 'Leadership and motivation',
      maxQuestions: 2,
      difficulty: 'mixed',
    });

    const request = JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body)) as {
      contents: { parts: { text: string }[] }[];
    };
    const prompt = request.contents[0].parts[0].text;
    expect(prompt).toContain('Industrial Psychology');
    expect(prompt).toContain('Leadership and motivation');
    expect(prompt).toContain('application or scenario');
    expect(questions).toHaveLength(2);
    expect(questions[0].choices[questions[0].answer]).toBe('Transformational');
  });

  it('retries a web-search request without Google Search when the model is rate-limited', async () => {
    const payload = {
      candidates: [
        {
          content: {
            parts: [
              {
                text: JSON.stringify([
                  {
                    type: 'mcq',
                    stem: 'Which concept is central to operant conditioning?',
                    choices: ['Reinforcement', 'Unconscious conflict', 'Self-actualization', 'Gestalt closure'],
                    answer: 0,
                    explanation: 'Operant conditioning changes behavior through reinforcement and punishment.',
                    difficulty: 'easy',
                  },
                ]),
              },
            ],
          },
        },
      ],
    };
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { tools?: unknown[] };
      if (body.tools?.length) {
        return { ok: false, status: 429, json: async () => ({ error: { message: 'quota exceeded' } }) };
      }
      return { ok: true, status: 200, json: async () => payload };
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await generateQuestionsFromWebWithAi({
      config: { provider: 'gemini', apiKey: 'test-key', model: 'gemini-3.8-flash' },
      subject: 'Industrial Psychology',
      maxQuestions: 1,
    });

    expect(result.questions).toHaveLength(1);
    expect(result.sources).toEqual([]);
    expect(result.fallback).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const retryBody = JSON.parse(String(fetchMock.mock.calls[1][1]?.body ?? '{}')) as { tools?: unknown[] };
    expect(retryBody.tools).toBeUndefined();
  });

  it('falls back to fresh AI questions when every web-search model is rate-limited', async () => {
    const payload = {
      candidates: [
        {
          content: {
            parts: [
              {
                text: JSON.stringify([
                  {
                    type: 'mcq',
                    stem: 'Which leadership style combines high structure and high consideration?',
                    choices: ['Team management', 'Impoverished management', 'Country club management', 'Authority compliance'],
                    answer: 0,
                    explanation: 'Team management combines concern for people with concern for production.',
                    difficulty: 'medium',
                  },
                ]),
              },
            ],
          },
        },
      ],
    };
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).includes('/models?')) {
        return { ok: true, status: 200, json: async () => ({ models: [] }) };
      }
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        tools?: unknown[];
        contents?: Array<{ parts?: Array<{ text?: string }> }>;
      };
      const prompt = (body.contents?.[0]?.parts ?? []).map((part) => part.text ?? '').join('');
      if (body.tools?.length || /Use Google Search/.test(prompt)) {
        return { ok: false, status: 429, json: async () => ({ error: { message: 'quota exceeded' } }) };
      }
      if (/fresh, exam-quality questions/.test(prompt)) {
        return { ok: true, status: 200, json: async () => payload };
      }
      return { ok: false, status: 429, json: async () => ({ error: { message: 'quota exceeded' } }) };
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await generateQuestionsFromWebWithAi({
      config: { provider: 'gemini', apiKey: 'test-key', model: 'gemini-3.8-flash' },
      subject: 'Industrial Psychology',
      maxQuestions: 1,
    });

    expect(result.questions).toHaveLength(1);
    expect(result.sources).toEqual([]);
    expect(result.fallback).toContain('out of quota');
    expect(
      fetchMock.mock.calls.some(([, init]) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          contents?: Array<{ parts?: Array<{ text?: string }> }>;
        };
        const prompt = (body.contents?.[0]?.parts ?? []).map((part) => part.text ?? '').join('');
        return /fresh, exam-quality questions/.test(prompt);
      })
    ).toBe(true);
  });

  it('falls back to fresh AI questions when the web-search request times out', async () => {
    const payload = {
      candidates: [
        {
          content: {
            parts: [
              {
                text: JSON.stringify([
                  {
                    type: 'mcq',
                    stem: 'Which theory focuses on observable behavior and reinforcement?',
                    choices: ['Behaviorism', 'Psychoanalysis', 'Humanistic psychology', 'Gestalt psychology'],
                    answer: 0,
                    explanation: 'Behaviorism studies observable behavior and how reinforcement shapes it.',
                    difficulty: 'easy',
                  },
                ]),
              },
            ],
          },
        },
      ],
    };
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).includes('/models?')) {
        return { ok: true, status: 200, json: async () => ({ models: [] }) };
      }
      const body = JSON.parse(String(init?.body ?? '{}')) as { tools?: unknown[] };
      if (body.tools?.length) {
        throw new DOMException('The operation was aborted.', 'AbortError');
      }
      return { ok: true, status: 200, json: async () => payload };
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await generateQuestionsFromWebWithAi({
      config: { provider: 'gemini', apiKey: 'test-key', model: 'gemini-3.8-flash' },
      subject: 'Theories of Personality',
      maxQuestions: 1,
    });

    expect(result.questions).toHaveLength(1);
    expect(result.fallback).toContain('took too long');
    expect(
      fetchMock.mock.calls.some(([, init]) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          contents?: Array<{ parts?: Array<{ text?: string }> }>;
        };
        const prompt = (body.contents?.[0]?.parts ?? []).map((part) => part.text ?? '').join('');
        return /fresh, exam-quality questions/.test(prompt);
      })
    ).toBe(true);
  });

  it('rewrites a single weak question with AI', async () => {
    const payload = {
      candidates: [
        {
          content: {
            parts: [
              {
                text: JSON.stringify({
                  type: 'application',
                  stem: 'A client blames a coworker for the client’s own hostile feelings. Which defense mechanism is being used?',
                  choices: ['Projection', 'Regression', 'Displacement', 'Rationalization'],
                  answer: 0,
                  explanation: 'Projection attributes unacceptable feelings to another person, while displacement redirects them to a safer target.',
                  difficulty: 'medium',
                }),
              },
            ],
          },
        },
      ],
    };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => payload }));
    const rewritten = await rewriteQuestionWithAi({
      config: { provider: 'gemini', apiKey: 'test-key', model: 'gemini-3.8-flash' },
      question: {
        stem: 'Which term is correct?',
        choices: ['Projection', 'Regression', 'Displacement', 'Rationalization'],
        answer: 0,
        explanation: 'Projection is the answer.',
        type: 'definition',
      },
      subject: 'Theories of Personality',
      sourceText: 'Projection is a defense mechanism in which unacceptable feelings are attributed to another person.',
    });
    expect(rewritten.type).toBe('application');
    expect(rewritten.choices[rewritten.answer]).toBe('Projection');
    const request = JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body)) as {
      contents: { parts: { text: string }[] }[];
    };
    expect(request.contents[0].parts[0].text).toContain('Which term is correct?');
    expect(request.contents[0].parts[0].text).toContain('Projection is a defense mechanism');
  });

  it('drops incomplete, ambiguous, or weak AI items', async () => {
    const payload = {
      candidates: [
        {
          content: {
            parts: [
              {
                text: JSON.stringify([
                  {
                    type: 'mcq',
                    stem: 'Which defense mechanism involves attributing one’s own unacceptable feelings to another person?',
                    choices: ['Projection', 'Rationalization', 'Displacement', 'Regression'],
                    answer: 0,
                    explanation: 'Projection attributes unacceptable feelings to someone else.',
                  },
                  {
                    type: 'mcq',
                    stem: 'Which of the following is correct?',
                    choices: ['All of the above', 'One option', 'Two options'],
                    answer: 0,
                    explanation: 'This item has three options and a banned choice.',
                  },
                  {
                    type: 'mcq',
                    stem: 'Which term fits?',
                    choices: ['Projection', 'Rationalization', 'Displacement', 'Regression'],
                    answer: 'Projection is the best answer because it fits the idea.',
                    explanation: 'The stem is too short and the answer is not an exact option.',
                  },
                  {
                    type: 'mcq',
                    stem: 'Which term describes the ego balancing the id and superego',
                    choices: ['Ego', 'Id', 'Superego', 'Shadow'],
                    answer: 0,
                    explanation: 'A complete explanation that is long enough to pass.',
                  },
                  {
                    type: 'mcq',
                    stem: 'Which approach is most consistent with person-centered therapy?',
                    choices: ['Unconditional positive regard', 'Free association', 'Systematic desensitization', 'Token economy'],
                    answer: 0,
                    explanation: 'Short.',
                  },
                ]),
              },
            ],
          },
        },
      ],
    };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => payload }));
    const questions = await generateQuestionsWithAi({
      config: { provider: 'gemini', apiKey: 'test-key', model: 'gemini-3.8-flash' },
      text: 'Psychology reading material about defense mechanisms and therapy. '.repeat(10),
      title: 'Chapter 1',
      subject: 'Psychology',
      maxQuestions: 5,
    });
    expect(questions).toHaveLength(1);
    expect(questions[0].choices[questions[0].answer]).toBe('Projection');
  });

  it('falls back when the selected Gemini model is unavailable', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 404,
        json: async () => ({ error: { message: 'models/gemini-3.8-flash is not found' } }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] }),
      });
    vi.stubGlobal('fetch', fetchMock);

    const reply = await chatWithAi({
      config: { provider: 'gemini', apiKey: 'test-key', model: 'gemini-3.8-flash' },
      messages: [{ role: 'user', content: 'Say OK.' }],
      context: '',
    });

    expect(reply).toBe('OK');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[1][0])).toContain('gemini-flash-latest');
  });

  it('discovers every available Gemini text model and filters non-text models', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          models: [
            { name: 'models/gemini-3.8-flash', supportedGenerationMethods: ['generateContent'] },
            { name: 'models/gemini-3.8-pro', supportedGenerationMethods: ['generateContent'] },
            { name: 'models/gemini-embedding-001', supportedGenerationMethods: ['embedContent'] },
            { name: 'models/gemini-2.5-flash-image', supportedGenerationMethods: ['generateContent'] },
            { name: 'models/gemini-2.5-flash-native-audio', supportedGenerationMethods: ['generateContent'] },
            { name: 'models/gemini-3.8-live', supportedGenerationMethods: ['bidiGenerateContent'] },
          ],
        }),
      })
    );
    await expect(listGeminiModels('test-key')).resolves.toEqual([
      'gemini-3.8-flash',
      'gemini-3.8-pro',
    ]);
    expect(vi.mocked(fetch).mock.calls[0][0]).toContain('/models?key=test-key');
  });

  it('merges model lists without duplicates', () => {
    expect(mergeGeminiModels(['gemini-3.8-flash'], ['models/gemini-3.8-flash', 'gemini-3.8-pro'])).toEqual([
      'gemini-3.8-flash',
      'gemini-3.8-pro',
    ]);
  });

  it('calls an OpenAI-compatible endpoint with bearer auth', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ choices: [{ message: { content: 'OK from Groq' } }] }),
      })
    );
    const reply = await chatWithAi({
      config: {
        provider: 'openai',
        apiKey: 'free-key',
        model: 'llama-3.3-70b-versatile',
        baseUrl: 'https://api.groq.com/openai/v1/',
      },
      messages: [{ role: 'user', content: 'Say OK.' }],
      context: '',
    });
    expect(reply).toBe('OK from Groq');
    const [url, init] = vi.mocked(fetch).mock.calls[0];
    expect(url).toBe('https://api.groq.com/openai/v1/chat/completions');
    expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer free-key');
    const body = JSON.parse(String(init?.body)) as {
      model: string;
      messages: { role: string; content: string }[];
    };
    expect(body.model).toBe('llama-3.3-70b-versatile');
    expect(body.messages[body.messages.length - 1]).toEqual({ role: 'user', content: 'Say OK.' });
  });

  it('uses the Groq endpoint automatically', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ choices: [{ message: { content: 'OK from Groq' } }] }),
      })
    );
    const reply = await chatWithAi({
      config: { provider: 'groq', apiKey: 'gsk_test', model: 'llama-3.3-70b-versatile' },
      messages: [{ role: 'user', content: 'Say OK.' }],
      context: '',
    });
    expect(reply).toBe('OK from Groq');
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe('https://api.groq.com/openai/v1/chat/completions');
    expect((vi.mocked(fetch).mock.calls[0][1]?.headers as Record<string, string>).Authorization).toBe('Bearer gsk_test');
  });

  it('sends attached images and document text to Gemini', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ candidates: [{ content: { parts: [{ text: 'I can see it.' }] } }] }),
      })
    );
    const reply = await chatWithAi({
      config: { provider: 'gemini', apiKey: 'test-key', model: 'gemini-3.8-flash' },
      messages: [{
        role: 'user',
        content: 'Explain this diagram.',
        attachments: [
          { id: 'img-1', kind: 'image', name: 'diagram.png', mime: 'image/png', size: 4, dataUrl: 'data:image/png;base64,AAAA' },
          { id: 'doc-1', kind: 'document', name: 'notes.txt', mime: 'text/plain', size: 12, text: 'Classical conditioning notes.' },
        ],
      }],
      context: '',
    });
    expect(reply).toBe('I can see it.');
    const body = JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body)) as {
      contents: { parts: { text?: string; inlineData?: { mimeType: string; data: string } }[] }[];
    };
    expect(body.contents[0].parts.some((part) => part.text?.includes('Classical conditioning notes.'))).toBe(true);
    expect(body.contents[0].parts).toContainEqual({ inlineData: { mimeType: 'image/png', data: 'AAAA' } });
  });

  it('sends image parts to OpenAI-compatible and Anthropic providers', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ choices: [{ message: { content: 'OpenAI sees it.' } }] }),
      })
    );
    await chatWithAi({
      config: { provider: 'openai', apiKey: 'test-key', model: 'gpt-4o-mini' },
      messages: [{
        role: 'user',
        content: 'What is this?',
        attachments: [{ id: 'img-1', kind: 'image', name: 'photo.jpg', mime: 'image/jpeg', size: 3, dataUrl: 'data:image/jpeg;base64,BBBB' }],
      }],
      context: '',
    });
    const openAiBody = JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body)) as {
      messages: { content: unknown }[];
    };
    expect(JSON.stringify(openAiBody.messages[openAiBody.messages.length - 1]?.content)).toContain('data:image/jpeg;base64,BBBB');

    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      json: async () => ({ content: [{ type: 'text', text: 'Claude sees it.' }] }),
    } as Response);
    await chatWithAi({
      config: { provider: 'anthropic', apiKey: 'test-key', model: 'claude-sonnet-4-5' },
      messages: [{
        role: 'user',
        content: 'What is this?',
        attachments: [{ id: 'img-2', kind: 'image', name: 'photo.png', mime: 'image/png', size: 3, dataUrl: 'data:image/png;base64,CCCC' }],
      }],
      context: '',
    });
    const anthropicBody = JSON.parse(String(vi.mocked(fetch).mock.calls[1][1]?.body)) as {
      messages: { content: unknown }[];
    };
    expect(JSON.stringify(anthropicBody.messages[anthropicBody.messages.length - 1]?.content)).toContain('"media_type":"image/png"');
  });

  it('rejects images for the built-in on-device model', async () => {
    await expect(chatWithAi({
      config: { provider: 'webllm', apiKey: '', model: 'Llama-3.2-1B-Instruct-q4f16_1-MLC' },
      messages: [{
        role: 'user',
        content: 'What is this?',
        attachments: [{ id: 'img-1', kind: 'image', name: 'photo.jpg', mime: 'image/jpeg', size: 3, dataUrl: 'data:image/jpeg;base64,BBBB' }],
      }],
      context: '',
    })).rejects.toThrow(/cannot read images/i);
  });

  it('refuses to call an AI provider without a key or local endpoint', async () => {
    await expect(
      generateQuestionsWithAi({
        config: { provider: 'gemini', apiKey: '', model: 'gemini-3.8-flash' },
        text: 'Enough reading material to write a question. '.repeat(10),
        title: 'Notes',
        subject: 'Psychology',
        maxQuestions: 1,
      })
    ).rejects.toThrow(/API key/i);
  });
});

describe('tidyAiText', () => {
  it('collapses repeated spaces and blank lines', () => {
    expect(tidyAiText('  Hello   world  \n\n\n\nNext    line.  ')).toBe('Hello world\n\nNext line.');
  });

  it('keeps a single paragraph break', () => {
    expect(tidyAiText('First paragraph.\n\nSecond paragraph.')).toBe('First paragraph.\n\nSecond paragraph.');
  });

  it('removes markdown emphasis asterisks from chat replies', () => {
    expect(tidyAiText('Use **active recall** and *spaced repetition* daily.')).toBe(
      'Use active recall and spaced repetition daily.'
    );
    expect(tidyAiText('***Very important*** point.')).toBe('Very important point.');
  });

  it('turns markdown bullets into readable bullets without asterisks', () => {
    expect(tidyAiText('* one\n* two\n- three')).toBe('• one\n• two\n• three');
  });

  it('keeps arithmetic asterisks intact', () => {
    expect(tidyAiText('2 * 3 = 6')).toBe('2 * 3 = 6');
  });
});

describe('AI devotional plan', () => {
  it('prepares one devotional per requested day and keeps the supplied verses', async () => {
    const payload = {
      candidates: [
        {
          content: {
            parts: [
              {
                text: JSON.stringify([
                  {
                    date: '2026-12-08',
                    verseRef: 'Philippians 4:13',
                    title: 'Strength for today',
                    lesson: 'Christ supplies strength for faithful steps.',
                    learn: 'Paul writes from experience, not theory.',
                    reflect: 'Where do you need strength today?',
                    pray: 'Father, strengthen me for today. Amen.',
                    apply: 'Name one avoided task and begin it.',
                    study: 'Start with the hardest subject for 25 minutes.',
                  },
                  {
                    date: '2026-12-09',
                    verseRef: 'Jeremiah 29:11',
                    title: 'A future held safely',
                    lesson: 'God’s plans are trustworthy in the waiting.',
                    learn: 'The promise was given to exiles, not to people in comfort.',
                    reflect: 'What future fear can you place in God’s hands?',
                    pray: 'Father, help me trust Your timing. Amen.',
                    apply: 'Write one small next step for tomorrow.',
                    study: 'Review one weak topic without checking the answer first.',
                  },
                ]),
              },
            ],
          },
        },
      ],
    };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => payload }));

    const plan = await generateDevotionsWithAi({
      config: { provider: 'gemini', apiKey: 'test-key', model: 'gemini-3.8-flash' },
      days: [
        {
          date: '2026-12-08',
          verseRef: 'Philippians 4:13',
          verseText: 'I can do all things through Christ which strengtheneth me.',
          message: 'Take the next small step.',
        },
        {
          date: '2026-12-09',
          verseRef: 'Jeremiah 29:11',
          verseText: 'For I know the thoughts that I think toward you.',
          message: 'Your future is not an accident.',
        },
      ],
      context: 'Student: Friend\nExam: Psychology board exam',
    });

    expect(plan).toHaveLength(2);
    expect(plan[0].date).toBe('2026-12-08');
    expect(plan[0].verseRef).toBe('Philippians 4:13');
    expect(plan[0].title).toBe('Strength for today');
    expect(plan[1].apply).toContain('next step');
    const request = JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body)) as {
      contents: { parts: { text: string }[] }[];
    };
    expect(request.contents[0].parts[0].text).toContain('2026-12-09');
    expect(request.contents[0].parts[0].text).toContain('Philippians 4:13');
  });
});
describe('video transcription', () => {
  it('uses the fast video model with low-resolution hints, then retries without them', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 400,
        json: async () => ({ error: { message: 'videoMetadata is not supported' } }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: 'Detailed lecture notes from the video.' }] } }],
        }),
      });
    vi.stubGlobal('fetch', fetchMock);

    const notes = await transcribeYouTubeWithAi({
      config: { provider: 'gemini', apiKey: 'test-key', model: 'gemini-3.8-flash' },
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    });

    expect(notes).toBe('Detailed lecture notes from the video.');
    const first = JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body)) as {
      contents: { parts: { fileData?: { fileUri: string }; videoMetadata?: { fps: number } }[] }[];
      generationConfig: { mediaResolution?: string };
    };
    const retry = JSON.parse(String(vi.mocked(fetch).mock.calls[1][1]?.body)) as {
      contents: { parts: { fileData?: { fileUri: string }; videoMetadata?: { fps: number } }[] }[];
      generationConfig: { mediaResolution?: string };
    };
    expect(String(vi.mocked(fetch).mock.calls[0][0])).toContain('/models/gemini-3.5-flash-lite:generateContent');
    expect(first.contents[0].parts[0].fileData?.fileUri).toContain('youtube.com/watch?v=dQw4w9WgXcQ');
    expect(first.contents[0].parts[0].videoMetadata?.fps).toBe(0.1);
    expect(first.generationConfig.mediaResolution).toBe('MEDIA_RESOLUTION_LOW');
    expect(retry.contents[0].parts[0].videoMetadata).toBeUndefined();
    expect(retry.generationConfig.mediaResolution).toBeUndefined();
  });
});

describe('video transcript extraction', () => {
  it('copies every question and answer from a review transcript', () => {
    const transcript = Array.from(
      { length: 100 },
      (_, index) =>
        `Question ${index + 1}. Stem ${index + 1}? A, alpha. B, beta. C, gamma. D, delta. The answer is B, beta. Beta explanation ${index + 1}.`
    ).join(' ');

    const questions = extractQuestionsFromTranscript(transcript, 100);

    expect(questions).toHaveLength(100);
    expect(questions[0].stem).toBe('Stem 1?');
    expect(questions[0].choices).toEqual(['alpha', 'beta', 'gamma', 'delta']);
    expect(questions[0].answer).toBe(1);
    expect(questions[99].stem).toBe('Stem 100?');
  });

  it('handles choices without punctuation between them', () => {
    const transcript =
      'Question 1. Which cluster includes antisocial personality disorder? A. cluster C B. cluster D C. cluster A D. cluster B The answer is D, cluster B. Cluster B is dramatic and erratic.';
    const questions = extractQuestionsFromTranscript(transcript, 10);

    expect(questions).toHaveLength(1);
    expect(questions[0].choices).toEqual(['cluster C', 'cluster D', 'cluster A', 'cluster B']);
    expect(questions[0].answer).toBe(3);
  });
});
