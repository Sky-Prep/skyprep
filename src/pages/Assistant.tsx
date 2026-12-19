import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Bot, Download, FileText, Image as ImageIcon, Loader2, MessageSquare, Paperclip, Plus, Send, Settings2, Sparkles, Trash2, User, X } from 'lucide-react';
import { useApp } from '../store/store';
import { chatWithAi, isAiConfigured, tidyAiText, type AiConfig, type AiMessage } from '../lib/ai';
import { attachmentFromFile, isImageAttachmentFile } from '../lib/attachments';
import type { AiAttachment } from '../types';
import { overview } from '../lib/stats';
import { formatDate, plural } from '../lib/utils';
import { useToast } from '../components/ui';
import { deleteAiConversation, studyCloudReady } from '../lib/studySync';

const SUGGESTIONS = [
  'Explain the hardest concept in my notes like I am new to it.',
  'Quiz me with 5 application questions from my active subjects.',
  'Make a 3-day study plan for my weakest topics.',
  'Give me a memory hook for the theories of personality.',
];

function prettySize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

function dataUrlBlob(dataUrl: string): Blob {
  const [header, payload = ''] = dataUrl.split(',');
  const mime = /^data:([^;]+)/.exec(header)?.[1] || 'application/octet-stream';
  if (!/;base64/i.test(header)) {
    return new Blob([decodeURIComponent(payload)], { type: mime });
  }
  const binary = atob(payload);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

function downloadAttachment(attachment: AiAttachment) {
  if (attachment.kind === 'image' && attachment.dataUrl) {
    const type = /^data:([^;]+)/.exec(attachment.dataUrl)?.[1] || 'image/jpeg';
    const ext = type.split('/')[1]?.replace('jpeg', 'jpg') || 'jpg';
    const base = (attachment.name || 'photo').replace(/\.[^./\\]+$/, '');
    saveBlob(dataUrlBlob(attachment.dataUrl), `${base}.${ext}`);
    return;
  }
  if (attachment.text) {
    const base = (attachment.name || 'attachment').replace(/\.[^./\\]+$/, '');
    saveBlob(new Blob([attachment.text], { type: 'text/plain;charset=utf-8' }), `${base}.txt`);
    return;
  }
  throw new Error('This attachment has no downloadable content.');
}

const FOLLOW_UPS = [
  { label: 'Explain simpler', prompt: 'Explain that more simply, like I am new to it.' },
  { label: 'Give an example', prompt: 'Give me a concrete example of that.' },
  { label: 'Quiz me', prompt: 'Quiz me on that with 3 board-style questions.' },
  { label: 'Memory hook', prompt: 'Give me a memory hook for that.' },
  { label: 'How is it tested?', prompt: 'How is this likely to be tested on the board exam?' },
  { label: 'Summarize', prompt: 'Summarize that in 5 short bullet points.' },
];

function buildContext(state: ReturnType<typeof useApp>['state']): string {
  const active = state.subjects.filter((subject) => subject.active);
  const stats = overview(state);
  const sources = state.sources
    .slice(0, 4)
    .map((source) => `SOURCE: ${source.title}\n${source.text.slice(0, 1600)}`)
    .join('\n\n');
  return [
    `Student: ${state.profile.name || 'Friend'}`,
    `Exam: ${state.profile.examName || 'Board exam'}`,
    state.profile.examDate ? `Exam date: ${state.profile.examDate}` : '',
    `Active subjects: ${active.map((subject) => subject.name).join(', ') || 'none'}`,
    `Question bank: ${stats.totalQuestions} questions, ${stats.answered} seen, ${stats.mastered} mastered, ${stats.accuracy}% accuracy.`,
    `Due for review: ${stats.dueCount}. Weak spots: ${stats.weakCount}.`,
    sources ? `STUDY MATERIAL EXCERPTS\n${sources}` : 'No uploaded sources yet.',
  ]
    .filter(Boolean)
    .join('\n');
}

export function Assistant() {
  const { state, dispatch } = useApp();
  const toast = useToast();
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [startingNew, setStartingNew] = useState(false);
  const [attachments, setAttachments] = useState<AiAttachment[]>([]);
  const [attaching, setAttaching] = useState(false);
  const [draggingFiles, setDraggingFiles] = useState(false);
  const cloud = studyCloudReady();
  const endRef = useRef<HTMLDivElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const docInputRef = useRef<HTMLInputElement>(null);
  const dragDepthRef = useRef(0);
  const aiConfig: AiConfig = {
    provider: state.settings.aiProvider,
    apiKey: state.settings.aiApiKey,
    model: state.settings.aiModel,
    baseUrl: state.settings.aiBaseUrl,
  };
  const hasKey = isAiConfigured(aiConfig);
  const connected = hasKey && state.settings.aiConnected;
  const imagesSupported = state.settings.aiProvider !== 'webllm';
  const context = useMemo(() => buildContext(state), [state]);
  const activeConversation =
    state.aiConversations.find((conversation) => conversation.id === state.activeAiConversationId) ?? null;
  const messages = activeConversation?.messages ?? [];

  useEffect(() => {
    document.body.classList.add('assistant-active');
    return () => document.body.classList.remove('assistant-active');
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, busy]);

  useEffect(() => {
    if (!startingNew && !state.activeAiConversationId && state.aiConversations.length) {
      dispatch({ type: 'ai/conversation/active', id: state.aiConversations[0].id });
    }
  }, [dispatch, startingNew, state.activeAiConversationId, state.aiConversations]);

  const addFiles = async (files: FileList | File[]) => {
    const room = Math.max(0, 3 - attachments.length);
    const list = Array.from(files).slice(0, room);
    if (!list.length) {
      toast({ title: 'Attachment limit reached', message: 'You can attach up to 3 files per message.', tone: 'bad' });
      return;
    }
    if (Array.from(files).length > room) {
      toast({ title: 'Only 3 attachments per message', message: 'The extra files were not added.', tone: 'bad' });
    }
    if (!imagesSupported && list.some(isImageAttachmentFile)) {
      toast({
        title: 'Switch AI providers for photos',
        message: 'The built-in on-device model reads documents but not images. Choose Gemini, OpenAI, Claude, OpenRouter, or xAI in Settings.',
        tone: 'bad',
      });
      return;
    }
    setAttaching(true);
    setError('');
    const next: AiAttachment[] = [];
    for (const file of list) {
      try {
        next.push(await attachmentFromFile(file));
      } catch (err) {
        toast({
          title: `Could not attach ${file.name || 'that file'}`,
          message: err instanceof Error ? err.message : 'Try a different file.',
          tone: 'bad',
        });
      }
    }
    if (next.length) setAttachments((current) => [...current, ...next].slice(0, 3));
    setAttaching(false);
  };

  const hasDraggedFiles = (event: DragEvent) =>
    Array.from(event.dataTransfer?.types ?? []).includes('Files');

  const onDragEnter = (event: DragEvent<HTMLDivElement>) => {
    if (!hasDraggedFiles(event)) return;
    event.preventDefault();
    dragDepthRef.current += 1;
    setDraggingFiles(true);
  };

  const onDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!hasDraggedFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  };

  const onDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (!dragDepthRef.current) return;
    event.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (!dragDepthRef.current) setDraggingFiles(false);
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    dragDepthRef.current = 0;
    setDraggingFiles(false);
    const files = Array.from(event.dataTransfer?.files ?? []);
    if (files.length) void addFiles(files);
  };

  const removeAttachment = (id: string) => {
    setAttachments((current) => current.filter((attachment) => attachment.id !== id));
  };

  const saveAttachment = (attachment: AiAttachment) => {
    try {
      downloadAttachment(attachment);
    } catch (err) {
      toast({
        title: 'Download failed',
        message: err instanceof Error ? err.message : 'That attachment could not be saved.',
        tone: 'bad',
      });
    }
  };

  const send = async (prompt?: string) => {
    const text = (prompt ?? input).trim();
    const outgoing = prompt ? [] : attachments;
    if ((!text && !outgoing.length) || busy || attaching) return;
    if (!hasKey) {
      toast({
        title: 'Connect an AI provider first',
        message: 'Enable on-device AI in Settings to talk to the study buddy.',
        tone: 'bad',
      });
      return;
    }
    if (state.settings.aiProvider === 'webllm' && outgoing.some((attachment) => attachment.kind === 'image')) {
      setError('The built-in on-device model cannot read images. Switch to a vision-capable provider, or attach a document instead.');
      return;
    }
    const content = text || 'Please look at the attached file and help me study it.';
    const now = new Date().toISOString();
    const id = activeConversation?.id ?? `ai-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    const next: AiMessage[] = [
      ...messages,
      { role: 'user', content, ...(outgoing.length ? { attachments: outgoing } : {}) },
    ];
    const titleText = text || outgoing[0]?.name || content;
    const conversation = {
      id,
      title:
        activeConversation?.title ||
        (titleText.length > 64 ? `${titleText.slice(0, 61).trimEnd()}…` : titleText),
      createdAt: activeConversation?.createdAt ?? now,
      updatedAt: now,
      messages: next,
    };
    dispatch({ type: 'ai/conversation/save', conversation });
    dispatch({ type: 'ai/conversation/active', id });
    setStartingNew(false);
    setInput('');
    setAttachments([]);
    setError('');
    setBusy(true);
    try {
      const reply = await chatWithAi({
        config: aiConfig,
        messages: next,
        context,
      });
      dispatch({ type: 'settings', patch: { aiConnected: true } });
      dispatch({
        type: 'ai/conversation/save',
        conversation: {
          ...conversation,
          updatedAt: new Date().toISOString(),
          messages: [...next, { role: 'assistant', content: reply }],
        },
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The study buddy could not answer right now.');
    } finally {
      setBusy(false);
    }
  };

  const startNewChat = () => {
    setStartingNew(true);
    dispatch({ type: 'ai/conversation/active', id: null });
    setInput('');
    setAttachments([]);
    setError('');
  };

  const openConversation = (id: string) => {
    setStartingNew(false);
    dispatch({ type: 'ai/conversation/active', id });
    setError('');
  };

  const deleteConversation = (id: string) => {
    dispatch({ type: 'ai/conversation/delete', id });
    void deleteAiConversation(id).catch(() => undefined);
    setError('');
  };

  return (
    <div className="page assistant-page">
      <div className="page-head">
        <div className="titles">
          <div className="eyebrow">AI study buddy</div>
          <h1 className="page-title">Talk through what you are learning</h1>
          <p className="page-sub">
            Ask for explanations, examples, memory hooks, or a quick drill. The assistant sees your active subjects,
            progress, and a few excerpts from your uploaded notes — nothing else leaves this app except your configured AI
            request.
          </p>
        </div>
        <div className="page-actions">
          <Link to="/settings" className="btn btn-ghost">
            <Settings2 size={16} /> AI settings
          </Link>
        </div>
      </div>

      {!hasKey && (
        <div className="banner warn" style={{ alignItems: 'flex-start' }}>
          <AlertTriangle size={17} />
          <div className="flex-1">
            <strong>No AI provider is connected yet.</strong> Add a Gemini key or an OpenAI-compatible endpoint in Settings, then come back
            here. The key stays in this browser’s storage.
          </div>
          <Link to="/settings" className="btn btn-sm btn-soft">Connect AI</Link>
        </div>
      )}

      <div className="assistant-layout">
        <div
          className="card card-pad chat-card"
          onDragEnter={onDragEnter}
          onDragOver={onDragOver}
          onDragLeave={onDragLeave}
          onDrop={onDrop}
        >
          {draggingFiles && (
            <div className="chat-drop-overlay" aria-hidden="true">
              <Paperclip size={22} />
              <strong>Drop files to attach</strong>
              <span>Photos, screenshots, PDFs, and notes are supported.</span>
            </div>
          )}
          <div className="chat-head">
            <div className="row gap-8">
              <span className="chat-avatar ai"><Bot size={17} /></span>
              <div>
                <div className="small strong">{activeConversation?.title ?? 'SkyPrep study buddy'}</div>
                <div className="tiny muted">
                  {activeConversation
                    ? `${plural(messages.length, 'message')} · ${cloud ? 'synced to your account' : 'saved on this device'}`
                    : `${plural(state.sources.length, 'source')} · ${plural(state.subjects.filter((s) => s.active).length, 'active subject')}`}
                </div>
              </div>
            </div>
            <span className={`badge ${connected ? 'good' : 'warn'}`}>
              <span className={`status-dot ${connected ? 'on' : 'off'}`} />
              {connected ? 'AI connected' : hasKey ? 'Not verified' : 'Setup needed'}
            </span>
          </div>

          <div className="chat-scroll">
            {messages.length === 0 && (
              <div className="chat-message assistant">
                <span className="chat-avatar ai"><Bot size={16} /></span>
                <div className="chat-bubble">
                  <p>
                    Hi {state.profile.name || 'friend'}. I’m your study buddy. Ask me to explain a concept, compare
                    theories, quiz you, or turn your notes into a short review plan.
                  </p>
                  <p className="tiny muted">I can make mistakes — always check your official reviewer.</p>
                </div>
              </div>
            )}
            {messages.map((message, index) => (
              <div key={`${message.role}-${index}`} className={`chat-message ${message.role}`}>
                <span className={`chat-avatar ${message.role === 'assistant' ? 'ai' : 'you'}`}>
                  {message.role === 'assistant' ? <Bot size={16} /> : <User size={16} />}
                </span>
                <div className="chat-bubble">
                  {!!message.attachments?.length && (
                    <div className="chat-bubble-attachments">
                      {message.attachments.map((attachment) => (
                        attachment.kind === 'image' && attachment.dataUrl ? (
                          <button
                            key={attachment.id}
                            type="button"
                            className="chat-bubble-image-link"
                            onClick={() => saveAttachment(attachment)}
                            title={`Download ${attachment.name}`}
                            aria-label={`Download ${attachment.name}`}
                          >
                            <img className="chat-bubble-image" src={attachment.dataUrl} alt={attachment.name} />
                            <span className="chat-bubble-download" aria-hidden="true"><Download size={13} /></span>
                          </button>
                        ) : (
                          <button
                            key={attachment.id}
                            type="button"
                            className="chat-bubble-file"
                            onClick={() => saveAttachment(attachment)}
                            title={`Download ${attachment.name}`}
                          >
                            <FileText size={13} />
                            <span className="ellipsis">{attachment.name}</span>
                            <Download size={13} />
                          </button>
                        )
                      ))}
                    </div>
                  )}
                  {message.content && (
                    <div className="chat-bubble-text">
                      {message.role === 'assistant' ? tidyAiText(message.content) : message.content}
                    </div>
                  )}
                </div>
              </div>
            ))}
            {busy && (
              <div className="chat-message assistant">
                <span className="chat-avatar ai"><Bot size={16} /></span>
                <div className="chat-bubble chat-typing">
                  <Loader2 size={15} style={{ animation: 'spin 1s linear infinite' }} /> Thinking with your notes…
                </div>
              </div>
            )}
            <div ref={endRef} />
          </div>

          {messages.length > 0 && !busy && (
            <div className="chat-followups">
              <span className="tiny muted">Suggested next</span>
              <div className="chat-followup-row">
                {FOLLOW_UPS.map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    className="chat-followup"
                    onClick={() => void send(item.prompt)}
                    disabled={!hasKey || busy}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {error && (
            <div className="banner warn" style={{ alignItems: 'flex-start' }}>
              <AlertTriangle size={16} />
              <span className="flex-1">{error}</span>
            </div>
          )}

          {attachments.length > 0 && (
            <div className="chat-attachment-tray" aria-label="Pending attachments">
              {attachments.map((attachment) => (
                <div key={attachment.id} className="chat-attachment-chip">
                  {attachment.kind === 'image' && attachment.dataUrl ? (
                    <img src={attachment.dataUrl} alt="" />
                  ) : (
                    <span className="chat-attachment-icon"><FileText size={15} /></span>
                  )}
                  <span className="chat-attachment-copy">
                    <strong>{attachment.name}</strong>
                    <small>{attachment.kind === 'image' ? 'Image' : 'Document'} · {prettySize(attachment.size)}</small>
                  </span>
                  <button
                    type="button"
                    className="chat-attachment-remove"
                    onClick={() => removeAttachment(attachment.id)}
                    aria-label={`Remove ${attachment.name}`}
                  >
                    <X size={13} />
                  </button>
                </div>
              ))}
            </div>
          )}
          <div className="chat-compose">
            <div className="chat-attach-actions">
              <button
                type="button"
                className="chat-attach-btn"
                onClick={() => imageInputRef.current?.click()}
                disabled={!hasKey || busy || attaching || attachments.length >= 3 || !imagesSupported}
                title={imagesSupported ? 'Attach a photo or screenshot' : 'Photos need a vision-capable AI provider'}
                aria-label="Attach a photo or screenshot"
              >
                <ImageIcon size={17} />
              </button>
              <button
                type="button"
                className="chat-attach-btn"
                onClick={() => docInputRef.current?.click()}
                disabled={!hasKey || busy || attaching || attachments.length >= 3}
                title="Attach a document or notes"
                aria-label="Attach a document or notes"
              >
                <Paperclip size={17} />
              </button>
            </div>
            <textarea
              className="textarea"
              rows={2}
              placeholder={hasKey ? 'Ask about a concept, or attach a photo, screenshot, PDF, or notes…' : 'Connect AI in Settings to start chatting…'}
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  void send();
                }
              }}
              onPaste={(event) => {
                const files = Array.from(event.clipboardData.files);
                if (files.length) {
                  event.preventDefault();
                  void addFiles(files);
                }
              }}
              disabled={!hasKey || busy}
            />
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void send()}
              disabled={!hasKey || busy || attaching || (!input.trim() && !attachments.length)}
              aria-label="Send message"
            >
              {busy || attaching ? <Loader2 size={16} style={{ animation: 'spin 1s linear infinite' }} /> : <Send size={16} />}
              Send
            </button>
          </div>
          <input
            ref={imageInputRef}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={(event) => {
              if (event.target.files?.length) void addFiles(event.target.files);
              event.target.value = '';
            }}
          />
          <input
            ref={docInputRef}
            type="file"
            accept=".pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.ods,.odt,.odp,.rtf,.html,.htm,.txt,.md,.csv,.json,.epub,.xml"
            multiple
            hidden
            onChange={(event) => {
              if (event.target.files?.length) void addFiles(event.target.files);
              event.target.value = '';
            }}
          />
        </div>

        <aside className="stack stack-4">
          <div className="card card-pad stack stack-3">
            <div className="row between">
              <div className="section-title">Recent conversations</div>
              <button type="button" className="btn-link tiny" onClick={startNewChat}>
                <Plus size={12} /> New
              </button>
            </div>
            {state.aiConversations.length === 0 ? (
              <p className="tiny muted">Your chats will be saved here so you can pick them up later.</p>
            ) : (
              <div className="ai-recent-list">
                {state.aiConversations.map((conversation) => (
                  <div
                    key={conversation.id}
                    className={`ai-recent-item ${conversation.id === state.activeAiConversationId ? 'active' : ''}`}
                  >
                    <button
                      type="button"
                      className="ai-recent-main"
                      onClick={() => openConversation(conversation.id)}
                    >
                      <MessageSquare size={14} />
                      <span className="ai-recent-copy">
                        <span className="ai-recent-title">{conversation.title}</span>
                        <span className="ai-recent-meta">
                          {formatDate(conversation.updatedAt, { month: 'short', day: 'numeric' })} ·{' '}
                          {plural(conversation.messages.length, 'message')}
                        </span>
                      </span>
                    </button>
                    <button
                      type="button"
                      className="icon-btn ai-recent-delete"
                      aria-label={`Delete ${conversation.title}`}
                      onClick={() => deleteConversation(conversation.id)}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="card card-pad stack stack-3">
            <div className="row between">
              <div className="section-title">Try asking</div>
              <Sparkles size={16} style={{ color: 'var(--accent)' }} />
            </div>
            <div className="stack stack-2">
              {SUGGESTIONS.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  className="chat-suggestion"
                  onClick={() => void send(suggestion)}
                  disabled={!hasKey || busy}
                >
                  {suggestion}
                </button>
              ))}
            </div>
          </div>

          <div className="card card-pad stack stack-3">
            <div className="section-title">What it can see</div>
            <div className="tiny muted" style={{ lineHeight: 1.6 }}>
              Only what helps it answer: your active subject names, progress summary, up to four short excerpts
              from your library, and any files you attach to a message. Documents are read on this device; images are
              sent to your configured AI provider. There is no SkyPrep server in the middle.
            </div>
            <details className="chat-context">
              <summary>Preview the context</summary>
              <pre>{context}</pre>
            </details>
          </div>
        </aside>
      </div>
    </div>
  );
}
