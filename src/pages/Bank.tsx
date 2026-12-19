import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Bookmark,
  ExternalLink,
  Filter,
  Globe2,
  Headphones,
  Loader2,
  Pencil,
  Plus,
  Printer,
  Search,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react';
import { useApp } from '../store/store';
import { matchesFilters, type StatusFilter } from '../lib/selection';
import {
  generateQuestionsForSubjectWithAi,
  generateQuestionsFromWebWithAi,
  isAiConfigured,
  rewriteQuestionWithAi,
  type AiConfig,
  type WebSource,
} from '../lib/ai';
import { boardContextForSubject } from '../lib/boardBlueprint';
import { masteryPercent } from '../lib/srs';
import { flushStudyDeletes, queueQuestionDelete } from '../lib/studySync';
import { plural, uid } from '../lib/utils';
import { escapeHtml, printDocumentHtml, printHtml } from '../lib/print';
import type { Difficulty, Question, QuestionType } from '../types';
import { DifficultyBadge, EmptyState, Modal, Progress, SubjectGlyph, Toggle, TypeBadge, useToast } from '../components/ui';
import { AudioRunthrough } from '../components/AudioRunthrough';
import { unlockAudioPlayback } from '../lib/audioUnlock';

const STATUSES: { value: StatusFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'unseen', label: 'Unseen' },
  { value: 'weak', label: 'Weak' },
  { value: 'mastered', label: 'Mastered' },
  { value: 'bookmarked', label: 'Bookmarked' },
  { value: 'due', label: 'Due' },
];

const TYPES: { value: QuestionType | 'all'; label: string }[] = [
  { value: 'all', label: 'All types' },
  { value: 'definition', label: 'Definitions' },
  { value: 'cloze', label: 'Fill in the blank' },
  { value: 'author', label: 'Authors' },
  { value: 'acronym', label: 'Acronyms' },
  { value: 'date', label: 'Dates' },
  { value: 'truefalse', label: 'True / False' },
  { value: 'application', label: 'Application' },
  { value: 'manual', label: 'Custom' },
  { value: 'imported', label: 'Imported' },
  { value: 'seed', label: 'Starter' },
];

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

interface FormState {
  subjectId: string;
  stem: string;
  choices: string[];
  answer: number;
  explanation: string;
  author: string;
  topic: string;
  difficulty: Difficulty;
  tags: string;
}

function emptyForm(subjectId: string): FormState {
  return {
    subjectId,
    stem: '',
    choices: ['', '', '', ''],
    answer: 0,
    explanation: '',
    author: '',
    topic: '',
    difficulty: 'medium',
    tags: '',
  };
}

export function Bank() {
  const { state, dispatch } = useApp();
  const toast = useToast();
  const activeSubjects = state.subjects.filter((subject) => subject.active);
  const [query, setQuery] = useState('');
  const [subjectId, setSubjectId] = useState('all');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [difficulty, setDifficulty] = useState<Difficulty | 'all'>('all');
  const [type, setType] = useState<QuestionType | 'all'>('all');
  const [author, setAuthor] = useState('all');
  const [showFilters, setShowFilters] = useState(false);
  const [limit, setLimit] = useState(20);
  const [editing, setEditing] = useState<Question | null>(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState<FormState>(emptyForm(activeSubjects[0]?.id ?? ''));
  const [formError, setFormError] = useState('');
  const [deleting, setDeleting] = useState<Question | null>(null);
  const [rewritingId, setRewritingId] = useState<string | null>(null);
  const [aiOpen, setAiOpen] = useState(false);
  const [aiSubjectId, setAiSubjectId] = useState(activeSubjects[0]?.id ?? '');
  const aiSubjectName = activeSubjects.find((subject) => subject.id === aiSubjectId)?.name;
  const [aiTopic, setAiTopic] = useState('');
  const [aiCount, setAiCount] = useState(20);
  const [aiDifficulty, setAiDifficulty] = useState<Difficulty | 'mixed'>('mixed');
  const [aiMode, setAiMode] = useState<'create' | 'search'>('create');
  const [aiSources, setAiSources] = useState<WebSource[]>([]);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState('');
  const [aiPreview, setAiPreview] = useState<Question[]>([]);
  const [aiSelected, setAiSelected] = useState<Set<string>>(new Set());
  const [aiNote, setAiNote] = useState('');
  const [audioOpen, setAudioOpen] = useState(false);
  const [printOpen, setPrintOpen] = useState(false);
  const [printIds, setPrintIds] = useState<string[]>([]);
  const [printAnswers, setPrintAnswers] = useState(true);
  const [printing, setPrinting] = useState(false);
  const [cleanupOpen, setCleanupOpen] = useState(false);
  const formSubjects =
    editing && !activeSubjects.some((subject) => subject.id === editing.subjectId)
      ? [...activeSubjects, ...state.subjects.filter((subject) => subject.id === editing.subjectId)]
      : activeSubjects;

  const orphaned = useMemo(
    () =>
      state.questions.filter(
        (question) => question.sourceId && !state.sources.some((source) => source.id === question.sourceId)
      ),
    [state.questions, state.sources]
  );

  const authors = useMemo(
    () => [...new Set(state.questions.map((q) => q.author).filter(Boolean) as string[])].sort(),
    [state.questions]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return state.questions
      .filter((question) =>
        matchesFilters(question, state.progress, state.bookmarks, {
          subjectIds: subjectId === 'all' ? undefined : [subjectId],
          status,
          difficulties: difficulty === 'all' ? undefined : [difficulty],
          types: type === 'all' ? undefined : [type],
          authors: author === 'all' ? undefined : [author],
        })
      )
      .filter(
        (question) =>
          !q ||
          question.stem.toLowerCase().includes(q) ||
          question.choices.some((c) => c.toLowerCase().includes(q)) ||
          question.explanation.toLowerCase().includes(q)
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }, [state.questions, state.progress, state.bookmarks, subjectId, status, difficulty, type, author, query]);

  const rewriteQuestion = async (question: Question) => {
    const config: AiConfig = {
      provider: state.settings.aiProvider,
      apiKey: state.settings.aiApiKey,
      model: state.settings.aiModel,
      baseUrl: state.settings.aiBaseUrl,
    };
    if (!isAiConfigured(config)) {
      toast({ title: 'Connect AI first', message: 'Add an AI provider in Settings, then rewrite this question.', tone: 'bad' });
      return;
    }
    const source = state.sources.find((item) => item.id === question.sourceId);
    const subject = state.subjects.find((item) => item.id === question.subjectId);
    setRewritingId(question.id);
    try {
      const rewritten = await rewriteQuestionWithAi({
        config,
        question,
        subject: subject?.name ?? 'Board exam',
        sourceText: source?.text,
      });
      dispatch({
        type: 'question/update',
        id: question.id,
        patch: {
          stem: rewritten.stem,
          choices: rewritten.choices,
          answer: rewritten.answer,
          explanation: rewritten.explanation,
          type: rewritten.type,
          difficulty: rewritten.difficulty,
          tags: [...new Set([...question.tags, ...rewritten.tags])],
          excerpt: rewritten.excerpt,
        },
      });
      toast({ title: 'Question rewritten', message: 'The AI clarified the stem, choices, and explanation.', tone: 'good' });
    } catch (error) {
      toast({
        title: 'Rewrite failed',
        message: error instanceof Error ? error.message : 'The AI could not rewrite this question.',
        tone: 'bad',
      });
    } finally {
      setRewritingId(null);
    }
  };

  const openAiGenerate = (mode: 'create' | 'search' = 'create') => {
    setAiMode(mode);
    setAiSubjectId(subjectId === 'all' ? activeSubjects[0]?.id ?? '' : subjectId);
    setAiTopic('');
    setAiCount(20);
    setAiDifficulty('mixed');
    setAiSources([]);
    setAiError('');
    setAiPreview([]);
    setAiSelected(new Set());
    setAiNote('');
    setAiOpen(true);
  };

  const generateWithAi = async () => {
    const config: AiConfig = {
      provider: state.settings.aiProvider,
      apiKey: state.settings.aiApiKey,
      model: state.settings.aiModel,
      baseUrl: state.settings.aiBaseUrl,
    };
    if (!isAiConfigured(config)) {
      setAiError('Connect an AI provider in Settings first, then let the AI write the whole set.');
      return;
    }
    const subject = state.subjects.find((item) => item.id === aiSubjectId);
    if (!subject) {
      setAiError('Choose a subject first.');
      return;
    }
    setAiBusy(true);
    setAiError('');
    try {
      const webResult =
        aiMode === 'search'
          ? await generateQuestionsFromWebWithAi({
              config,
              subject: subject.name,
              topic: aiTopic.trim() || undefined,
              maxQuestions: aiCount,
              difficulty: aiDifficulty,
              boardContext: boardContextForSubject(subject.name),
            })
          : null;
      const generated =
        webResult?.questions ??
        (await generateQuestionsForSubjectWithAi({
          config,
          subject: subject.name,
          topic: aiTopic.trim() || undefined,
          maxQuestions: aiCount,
          difficulty: aiDifficulty,
          boardContext: boardContextForSubject(subject.name),
        }));
      setAiSources(webResult?.sources ?? []);
      const notes = [
        webResult?.fallback,
        generated.length < aiCount
          ? `Wrote ${generated.length} of ${aiCount} questions. Add a topic or try again for the rest.`
          : '',
        webResult?.sources.length ? `Based on public board-review sources for ${subject.name}. Check the links below.` : '',
      ].filter((note): note is string => Boolean(note));
      setAiNote(notes.join(' '));
      const now = new Date().toISOString();
      const questions: Question[] = generated.map((question) => ({
        id: uid('q'),
        subjectId: subject.id,
        author: 'AI',
        topic: aiTopic.trim() || undefined,
        type: question.type,
        stem: question.stem,
        choices: question.choices,
        answer: question.answer,
        explanation: question.explanation,
        excerpt: question.excerpt,
        difficulty: question.difficulty,
        tags: [...new Set([...question.tags, aiMode === 'search' ? 'online-board-search' : 'ai-generated'])],
        createdAt: now,
        origin: 'generated',
      }));
      setAiPreview(questions);
      setAiSelected(new Set(questions.map((question) => question.id)));
      toast({
        title: `${questions.length} questions ready for review`,
        message: 'Check the answer and explanation for each item, then add the ones you want.',
        tone: 'good',
      });
    } catch (error) {
      setAiError(error instanceof Error ? error.message : 'The AI could not write the questions.');
    } finally {
      setAiBusy(false);
    }
  };

  const discardAiPreview = () => {
    setAiPreview([]);
    setAiSelected(new Set());
    setAiSources([]);
    setAiNote('');
    setAiError('');
  };

  const toggleAiQuestion = (id: string) => {
    setAiSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAllAiQuestions = () => {
    setAiSelected((current) =>
      current.size === aiPreview.length ? new Set() : new Set(aiPreview.map((question) => question.id))
    );
  };

  const addReviewedAiQuestions = () => {
    const questions = aiPreview.filter((question) => aiSelected.has(question.id));
    if (!questions.length) {
      setAiError('Select at least one question to add.');
      return;
    }
    dispatch({ type: 'questions/add', questions });
    const subjectName = state.subjects.find((subject) => subject.id === questions[0].subjectId)?.name ?? 'your bank';
    toast({
      title: `${questions.length} question${questions.length === 1 ? '' : 's'} added`,
      message: `Reviewed and added to ${subjectName}.`,
      tone: 'good',
    });
    setAiPreview([]);
    setAiSelected(new Set());
    setAiSources([]);
    setAiNote('');
    setAiError('');
    setAiOpen(false);
  };

  const openCreate = () => {
    setForm(emptyForm(subjectId === 'all' ? activeSubjects[0]?.id ?? '' : subjectId));
    setFormError('');
    setCreating(true);
  };

  const openEdit = (question: Question) => {
    setForm({
      subjectId: question.subjectId,
      stem: question.stem,
      choices: [...question.choices, '', '', '', ''].slice(0, 4),
      answer: question.answer,
      explanation: question.explanation,
      author: question.author ?? '',
      topic: question.topic ?? '',
      difficulty: question.difficulty,
      tags: question.tags.join(', '),
    });
    setFormError('');
    setEditing(question);
  };

  const submitForm = () => {
    if (!form.stem.trim()) {
      setFormError('Write the question stem.');
      return;
    }
    const choices = form.choices.map((c) => c.trim());
    if (choices.some((c) => !c)) {
      setFormError('Fill in all four choices.');
      return;
    }
    if (new Set(choices.map((c) => c.toLowerCase())).size < 4) {
      setFormError('Choices must be unique.');
      return;
    }
    if (!form.subjectId) {
      setFormError('Choose a subject.');
      return;
    }
    const tags = form.tags
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean)
      .slice(0, 6);
    const patch: Partial<Question> = {
      subjectId: form.subjectId,
      stem: form.stem.trim(),
      choices,
      answer: form.answer,
      explanation: form.explanation.trim() || 'No explanation provided yet.',
      author: form.author.trim() || undefined,
      topic: form.topic.trim() || undefined,
      difficulty: form.difficulty,
      tags,
    };
    if (editing) {
      dispatch({ type: 'question/update', id: editing.id, patch });
      toast({ title: 'Question updated', tone: 'good' });
      setEditing(null);
    } else {
      const question: Question = {
        id: uid('q'),
        subjectId: form.subjectId,
        stem: patch.stem!,
        choices,
        answer: form.answer,
        explanation: patch.explanation!,
        author: patch.author,
        topic: patch.topic,
        difficulty: form.difficulty,
        tags,
        type: 'manual',
        origin: 'manual',
        createdAt: new Date().toISOString(),
      };
      dispatch({ type: 'questions/add', questions: [question] });
      toast({ title: 'Question added to the bank', tone: 'good' });
      setCreating(false);
    }
  };

  const formBody = (
    <div className="stack stack-3">
      <div className="field">
        <label className="label" htmlFor="q-stem">Question stem</label>
        <textarea
          id="q-stem"
          className="textarea"
          style={{ minHeight: 84 }}
          value={form.stem}
          onChange={(e) => setForm({ ...form, stem: e.target.value })}
          placeholder="Which of the following best describes…"
        />
      </div>
      <div className="stack stack-2">
        <span className="label">Choices · tap the circle to mark the correct answer</span>
        {form.choices.map((choice, i) => (
          <div className="row gap-8" key={i}>
            <button
              type="button"
              className={`choice-letter ${form.answer === i ? 'correct' : ''}`}
              style={
                form.answer === i
                  ? { background: '#10b981', color: '#fff', borderColor: 'transparent', cursor: 'pointer' }
                  : { cursor: 'pointer' }
              }
              onClick={() => setForm({ ...form, answer: i })}
              aria-label={`Mark choice ${LETTERS[i]} as correct`}
              aria-pressed={form.answer === i}
            >
              {LETTERS[i]}
            </button>
            <input
              className="input"
              value={choice}
              placeholder={`Choice ${LETTERS[i]}`}
              onChange={(e) => {
                const choices = [...form.choices];
                choices[i] = e.target.value;
                setForm({ ...form, choices });
              }}
            />
          </div>
        ))}
      </div>
      <div className="field">
        <label className="label" htmlFor="q-explain">Explanation</label>
        <textarea
          id="q-explain"
          className="textarea"
          style={{ minHeight: 74 }}
          value={form.explanation}
          onChange={(e) => setForm({ ...form, explanation: e.target.value })}
          placeholder="Why is this the right answer?"
        />
      </div>
      <div className="input-row">
        <div className="field">
          <label className="label" htmlFor="q-subject">Subject</label>
          <select
            id="q-subject"
            className="select"
            value={form.subjectId}
            onChange={(e) => setForm({ ...form, subjectId: e.target.value })}
          >
            {formSubjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label className="label" htmlFor="q-difficulty">Difficulty</label>
          <select
            id="q-difficulty"
            className="select"
            value={form.difficulty}
            onChange={(e) => setForm({ ...form, difficulty: e.target.value as Difficulty })}
          >
            <option value="easy">Easy</option>
            <option value="medium">Medium</option>
            <option value="hard">Hard</option>
          </select>
        </div>
      </div>
      <div className="input-row">
        <div className="field">
          <label className="label" htmlFor="q-author">Author / theorist</label>
          <input
            id="q-author"
            className="input"
            value={form.author}
            onChange={(e) => setForm({ ...form, author: e.target.value })}
            placeholder="e.g. Carl Jung"
          />
        </div>
        <div className="field">
          <label className="label" htmlFor="q-topic">Topic</label>
          <input
            id="q-topic"
            className="input"
            value={form.topic}
            onChange={(e) => setForm({ ...form, topic: e.target.value })}
            placeholder="e.g. Collective unconscious"
          />
        </div>
      </div>
      <div className="field">
        <label className="label" htmlFor="q-tags">Tags <span className="muted" style={{ fontWeight: 500 }}>(comma separated)</span></label>
        <input
          id="q-tags"
          className="input"
          value={form.tags}
          onChange={(e) => setForm({ ...form, tags: e.target.value })}
          placeholder="archetypes, Jung"
        />
      </div>
      {formError && <div className="error-text">{formError}</div>}
    </div>
  );

  const openPrint = () => {
    setPrintIds(filtered.map((question) => question.id));
    setPrintOpen(true);
  };

  const printQuestions = async () => {
    const selected = filtered.filter((question) => printIds.includes(question.id));
    if (!selected.length) {
      toast({ title: 'Choose at least one question', tone: 'bad' });
      return;
    }
    setPrinting(true);
    try {
      const body = selected
        .map((question, index) => {
          const subject = state.subjects.find((item) => item.id === question.subjectId);
          const source = state.sources.find((item) => item.id === question.sourceId);
          const choices = question.choices
            .map((choice, choiceIndex) => {
              const correct = printAnswers && choiceIndex === question.answer;
              return `<li><span class="letter">${LETTERS[choiceIndex]}.</span><span class="${correct ? 'correct' : ''}">${escapeHtml(choice)}</span></li>`;
            })
            .join('');
          const answer = printAnswers
            ? `<p class="q-answer">Answer: ${LETTERS[question.answer]}. ${escapeHtml(question.choices[question.answer] || '')}</p><p class="q-explanation">${escapeHtml(question.explanation)}</p>`
            : '';
          const meta = [
            subject?.name,
            question.author,
            question.difficulty,
            source?.title,
            question.page ? `page ${question.page}` : '',
          ]
            .filter(Boolean)
            .map((value) => escapeHtml(String(value)))
            .join(' · ');
          return `<article class="question"><div class="q-stem">${index + 1}. ${escapeHtml(question.stem)}</div><ul class="q-choices">${choices}</ul>${answer}<div class="q-tags">${meta}</div></article>`;
        })
        .join('');
      const key = printAnswers
        ? ''
        : `<div class="page-break"></div><h2>Answer key</h2><p>${selected.map((question, index) => `${index + 1}. ${LETTERS[question.answer]}`).join(' · ')}</p>`;
      await printHtml('SkyPrep questions', printDocumentHtml('Question bank', body + key));
      setPrintOpen(false);
    } catch (error) {
      toast({ title: 'Could not print', message: error instanceof Error ? error.message : 'Try again.', tone: 'bad' });
    } finally {
      setPrinting(false);
    }
  };

  return (
    <div className="page">
      <div className="page-head">
        <div className="titles">
          <div className="eyebrow">Question bank</div>
          <h1 className="page-title">Every question, in one place</h1>
          <p className="page-sub">
            Search, filter, bookmark, and edit. Generated questions can be rewritten until they sound exactly like
            your exam.
          </p>
        </div>
        <div className="page-actions">
          <button type="button" className="btn btn-ghost" onClick={() => { void unlockAudioPlayback(); setAudioOpen(true); }} disabled={filtered.length === 0}>
            <Headphones /> Listen to these
          </button>
          <button type="button" className="btn btn-ghost" onClick={openPrint} disabled={filtered.length === 0}>
            <Printer /> Print questions
          </button>
          <Link to="/upload" className="btn btn-ghost">
            <Plus /> Generate more
          </Link>
          <button type="button" className="btn btn-soft" onClick={() => openAiGenerate('search')}>
            <Globe2 /> Search past exams
          </button>
          <button type="button" className="btn btn-soft" onClick={() => openAiGenerate('create')}>
            <Wand2 /> AI generate
          </button>
          <button type="button" className="btn btn-primary" onClick={openCreate}>
            <Plus /> Add question
          </button>
        </div>
      </div>

      {orphaned.length > 0 && (
        <div className="banner warn row between gap-12" style={{ marginBottom: 14 }}>
          <div>
            <strong>{plural(orphaned.length, 'question')} {orphaned.length === 1 ? 'no longer has' : 'no longer have'} a source in this library.</strong>
            <div className="tiny" style={{ marginTop: 2 }}>
              This usually happens after deleting a source. Remove the leftovers so they do not come back during sync.
            </div>
          </div>
          <button type="button" className="btn btn-danger btn-sm" onClick={() => setCleanupOpen(true)}>
            <Trash2 size={14} /> Clean up
          </button>
        </div>
      )}

      <div className="card card-pad stack stack-3">
        <div className="row row-wrap gap-12">
          <div className="search flex-1" style={{ minWidth: 220 }}>
            <Search />
            <input
              className="input"
              placeholder="Search questions, choices, or explanations…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <select className="select" style={{ width: 'auto', minWidth: 150 }} value={subjectId} onChange={(e) => setSubjectId(e.target.value)}>
            <option value="all">All subjects</option>
            {formSubjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowFilters(!showFilters)}>
            <Filter size={14} /> Filters
          </button>
        </div>
        <div className="row row-wrap gap-6">
          {STATUSES.map((s) => (
            <button
              type="button"
              key={s.value}
              className={`chip ${status === s.value ? 'active' : ''}`}
              onClick={() => setStatus(s.value)}
              style={{ padding: '6px 11px', fontSize: 12 }}
            >
              {s.label}
            </button>
          ))}
        </div>
        {showFilters && (
          <div className="row row-wrap gap-12">
            <div className="field flex-1" style={{ minWidth: 150 }}>
              <span className="label">Difficulty</span>
              <select className="select" value={difficulty} onChange={(e) => setDifficulty(e.target.value as Difficulty | 'all')}>
                <option value="all">Any</option>
                <option value="easy">Easy</option>
                <option value="medium">Medium</option>
                <option value="hard">Hard</option>
              </select>
            </div>
            <div className="field flex-1" style={{ minWidth: 150 }}>
              <span className="label">Type</span>
              <select className="select" value={type} onChange={(e) => setType(e.target.value as QuestionType | 'all')}>
                {TYPES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="field flex-1" style={{ minWidth: 150 }}>
              <span className="label">Author</span>
              <select className="select" value={author} onChange={(e) => setAuthor(e.target.value)}>
                <option value="all">Any</option>
                {authors.map((a) => (
                  <option key={a} value={a}>
                    {a}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}
        <div className="row between">
          <span className="small muted">
            Showing {Math.min(limit, filtered.length)} of {plural(filtered.length, 'question')}
          </span>
          {(query || subjectId !== 'all' || status !== 'all' || difficulty !== 'all' || type !== 'all' || author !== 'all') && (
            <button
              type="button"
              className="btn-link"
              onClick={() => {
                setQuery('');
                setSubjectId('all');
                setStatus('all');
                setDifficulty('all');
                setType('all');
                setAuthor('all');
              }}
            >
              Clear all filters
            </button>
          )}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="card card-pad">
          <EmptyState
            title={state.questions.length ? 'No questions match these filters' : 'No questions yet'}
            text={
              state.questions.length
                ? 'Try clearing a filter or searching for a different word.'
                : 'Upload your notes to generate a set, or write your first question by hand.'
            }
            action={
              <>
                <Link to="/upload" className="btn btn-primary">
                  <Plus /> Upload notes
                </Link>
                <button type="button" className="btn btn-ghost" onClick={openCreate}>
                  Write a question
                </button>
              </>
            }
          />
        </div>
      ) : (
        <div className="stack stack-2">
          {filtered.slice(0, limit).map((question) => {
            const subject = state.subjects.find((s) => s.id === question.subjectId);
            const mastery = masteryPercent(state.progress[question.id]);
            const bookmarked = state.bookmarks.includes(question.id);
            return (
              <div className="card card-pad" key={question.id} style={{ padding: 16 }}>
                <div className="row between gap-12" style={{ alignItems: 'flex-start' }}>
                  <div className="flex-1">
                    <div className="row row-wrap gap-6 mb-2">
                      <span className="badge" style={{ background: `color-mix(in srgb, ${subject?.color ?? '#38bdf8'} 15%, var(--surface-solid))`, color: 'var(--ink-soft)' }}>
                        <SubjectGlyph icon={subject?.icon} size={12} /> {subject?.name ?? 'Unassigned'}
                      </span>
                      <TypeBadge type={question.type} />
                      <DifficultyBadge difficulty={question.difficulty} />
                      {question.author && <span className="badge outline">{question.author}</span>}
                      {bookmarked && <span className="badge violet">Bookmarked</span>}
                    </div>
                    <div style={{ fontSize: 14, fontWeight: 650, lineHeight: 1.5 }}>{question.stem}</div>
                    <div className="bank-choices">
                      {question.choices.map((choice, i) => (
                        <div key={i} className={`bank-choice ${i === question.answer ? 'correct' : ''}`}>
                          <span className="letter">{LETTERS[i]}</span>
                          <span>{choice}</span>
                        </div>
                      ))}
                    </div>
                    <div className="row gap-12 mt-2" style={{ maxWidth: 360 }}>
                      <Progress value={mastery} size="sm" />
                      <span className="tiny muted nowrap">{mastery}% mastery</span>
                    </div>
                  </div>
                  <div className="row gap-2" style={{ flex: 'none' }}>
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() => dispatch({ type: 'bookmark/toggle', id: question.id })}
                      aria-label={bookmarked ? 'Remove bookmark' : 'Bookmark'}
                    >
                      <Bookmark size={16} fill={bookmarked ? '#0ea5e9' : 'none'} color={bookmarked ? '#0ea5e9' : undefined} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() => void rewriteQuestion(question)}
                      disabled={rewritingId === question.id}
                      aria-label="Rewrite question with AI"
                      title="Rewrite with AI"
                    >
                      {rewritingId === question.id ? <Loader2 size={16} className="spin" /> : <Wand2 size={16} />}
                    </button>
                    <button type="button" className="icon-btn" onClick={() => openEdit(question)} aria-label="Edit question">
                      <Pencil size={16} />
                    </button>
                    <button type="button" className="icon-btn danger" onClick={() => setDeleting(question)} aria-label="Delete question">
                      <Trash2 size={16} />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
          {filtered.length > limit && (
            <button type="button" className="btn btn-ghost" onClick={() => setLimit(limit + 30)}>
              Load more questions
            </button>
          )}
        </div>
      )}

      <Modal
        open={creating || editing !== null}
        onClose={() => {
          setCreating(false);
          setEditing(null);
        }}
        title={editing ? 'Edit question' : 'Add a question'}
        subtitle={editing ? 'Changes apply everywhere this question appears.' : 'Write a board-style multiple choice item.'}
        wide
        footer={
          <>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                setCreating(false);
                setEditing(null);
              }}
            >
              Cancel
            </button>
            <button type="button" className="btn btn-primary" onClick={submitForm}>
              {editing ? 'Save changes' : 'Add to bank'}
            </button>
          </>
        }
      >
        {formBody}
      </Modal>

      <Modal
        open={aiOpen}
        onClose={() => {
          if (!aiBusy) setAiOpen(false);
        }}
        title={aiPreview.length ? 'Review before adding' : aiMode === 'search' ? 'Search past board questions' : 'Let AI write the whole set'}
        subtitle={
          aiPreview.length
            ? 'Check each stem, answer, and explanation. Uncheck anything you do not want, then add the rest to your bank.'
            : aiMode === 'search'
              ? `SkyPrep searches public review sources for ${aiSubjectName ?? 'the selected subject'} and previous-exam discussions, then writes fresh ${aiSubjectName ?? 'board'}-style items from the patterns it finds.`
              : `Choose a subject and topic. The AI writes fresh ${aiSubjectName ?? 'board'}-style items with explanations for you to review before adding.`
        }
        wide
        footer={
          aiPreview.length ? (
            <>
              <button type="button" className="btn btn-ghost" onClick={discardAiPreview}>
                Discard
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={addReviewedAiQuestions}
                disabled={aiSelected.size === 0}
              >
                <Plus size={15} />
                Add {aiSelected.size || ''} to bank
              </button>
            </>
          ) : (
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setAiOpen(false)} disabled={aiBusy}>
                Cancel
              </button>
              <button type="button" className="btn btn-primary" onClick={() => void generateWithAi()} disabled={aiBusy || !aiSubjectId}>
                {aiBusy ? <Loader2 size={15} className="spin" /> : aiMode === 'search' ? <Globe2 size={15} /> : <Wand2 size={15} />}
                {aiBusy
                  ? aiMode === 'search'
                    ? `Searching and writing ${aiCount} questions…`
                    : `Writing ${aiCount} questions…`
                  : aiMode === 'search'
                    ? `Search & write ${aiCount}`
                    : `Generate ${aiCount} questions`}
              </button>
            </>
          )
        }
      >
        <div className="stack stack-3">
          {!aiPreview.length && (
            <>
              <div className="row row-wrap gap-8">
                <button
                  type="button"
                  className={`chip ${aiMode === 'create' ? 'active' : ''}`}
                  onClick={() => { setAiMode('create'); setAiSources([]); setAiError(''); }}
                >
                  Create new
                </button>
                <button
                  type="button"
                  className={`chip ${aiMode === 'search' ? 'active' : ''}`}
                  onClick={() => { setAiMode('search'); setAiSources([]); setAiError(''); }}
                >
                  Search past board questions
                </button>
              </div>
              <div className="input-row">
                <div className="field">
                  <label className="label" htmlFor="ai-subject">Subject</label>
                  <select id="ai-subject" className="select" value={aiSubjectId} onChange={(e) => setAiSubjectId(e.target.value)}>
                    {activeSubjects.map((subject) => (
                      <option key={subject.id} value={subject.id}>{subject.name}</option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label className="label" htmlFor="ai-count">How many?</label>
                  <select id="ai-count" className="select" value={aiCount} onChange={(e) => setAiCount(Number(e.target.value))}>
                    {[10, 20, 30, 40, 50].map((count) => (
                      <option key={count} value={count}>{count} questions</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="field">
                <label className="label" htmlFor="ai-topic">Topic <span className="muted" style={{ fontWeight: 500 }}>(optional)</span></label>
                <input
                  id="ai-topic"
                  className="input"
                  placeholder={aiSubjectName ? `e.g. a specific ${aiSubjectName} topic` : 'e.g. a specific topic'}
                  value={aiTopic}
                  onChange={(e) => setAiTopic(e.target.value)}
                />
              </div>
              <div className="field">
                <label className="label" htmlFor="ai-difficulty">Difficulty</label>
                <select id="ai-difficulty" className="select" value={aiDifficulty} onChange={(e) => setAiDifficulty(e.target.value as Difficulty | 'mixed')}>
                  <option value="mixed">Mixed (recommended)</option>
                  <option value="easy">Easy</option>
                  <option value="medium">Medium</option>
                  <option value="hard">Hard</option>
                </select>
              </div>
              <div className="banner">
                {aiMode === 'search' ? <Globe2 size={16} /> : <Sparkles size={16} />}
                <span className="flex-1">
                  {aiMode === 'search'
                    ? 'The AI searches public board-review sources and previous-exam discussions, then writes fresh questions based on the patterns it finds. You review everything before it reaches your bank.'
                    : 'The AI writes every item from scratch, including application and scenario questions. It follows the official PRC/CHRA coverage for the chosen subject. You review everything before it reaches your bank.'}
                </span>
              </div>
            </>
          )}
          {aiPreview.length > 0 && aiNote && (
            <div className="banner">
              <ExternalLink size={16} />
              <span className="flex-1">{aiNote}</span>
            </div>
          )}
          {aiMode === 'search' && aiSources.length > 0 && (
            <div className="banner">
              <ExternalLink size={16} />
              <div className="flex-1">
                <strong>{aiSources.length} source{aiSources.length === 1 ? '' : 's'} found</strong>
                <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                  {aiSources.map((source) => (
                    <li key={source.uri}>
                      <a href={source.uri} target="_blank" rel="noreferrer" style={{ fontWeight: 600, textDecoration: 'underline' }}>
                        {source.title || source.uri}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}
          {aiPreview.length > 0 && (
            <>
              <div className="row between gap-8" style={{ flexWrap: 'wrap' }}>
                <div>
                  <div className="small strong">{aiPreview.length} questions ready</div>
                  <div className="tiny muted">{aiSelected.size} of {aiPreview.length} selected</div>
                </div>
                <div className="row gap-6">
                  <button type="button" className="btn btn-ghost btn-sm" onClick={toggleAllAiQuestions}>
                    {aiSelected.size === aiPreview.length ? 'Clear all' : 'Select all'}
                  </button>
                </div>
              </div>
              {aiPreview.map((question, index) => {
                const selected = aiSelected.has(question.id);
                return (
                  <div
                    key={question.id}
                    style={{
                      borderRadius: 14,
                      padding: 12,
                      border: `1px solid ${selected ? 'var(--sky-300)' : 'var(--line)'}`,
                      background: selected ? 'var(--sky-25)' : 'var(--surface)',
                    }}
                  >
                    <div className="row gap-8" style={{ alignItems: 'flex-start' }}>
                      <input
                        id={`ai-review-${question.id}`}
                        type="checkbox"
                        checked={selected}
                        onChange={() => toggleAiQuestion(question.id)}
                        style={{ marginTop: 3 }}
                      />
                      <label htmlFor={`ai-review-${question.id}`} className="flex-1" style={{ cursor: 'pointer' }}>
                        <div className="row between gap-8" style={{ flexWrap: 'wrap' }}>
                          <span className="small strong">Question {index + 1}</span>
                          <span className="row gap-6">
                            <DifficultyBadge difficulty={question.difficulty} />
                            <TypeBadge type={question.type} />
                          </span>
                        </div>
                        <div className="small" style={{ fontWeight: 600, marginTop: 6 }}>{question.stem}</div>
                        <ol type="A" className="small" style={{ margin: '6px 0 0', paddingLeft: 20 }}>
                          {question.choices.map((choice, choiceIndex) => (
                            <li
                              key={choiceIndex}
                              style={{
                                fontWeight: choiceIndex === question.answer ? 700 : 400,
                                color: choiceIndex === question.answer ? 'var(--sky-700)' : undefined,
                              }}
                            >
                              {choice}
                              {choiceIndex === question.answer ? ' ✓' : ''}
                            </li>
                          ))}
                        </ol>
                        <div className="tiny muted" style={{ marginTop: 6 }}>
                          Answer: {String.fromCharCode(65 + question.answer)}
                          {question.topic ? ` · ${question.topic}` : ''}
                        </div>
                        <div className="tiny" style={{ marginTop: 4 }}>
                          <strong>Why:</strong> {question.explanation}
                        </div>
                      </label>
                    </div>
                  </div>
                );
              })}
            </>
          )}
          {aiError && <div className="banner warn">{aiError}</div>}
        </div>
      </Modal>

      <Modal
        open={printOpen}
        onClose={() => setPrintOpen(false)}
        title="Print questions"
        subtitle="Choose the questions to print. The current search and filters decide which questions appear here."
        wide
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setPrintOpen(false)}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary" onClick={() => void printQuestions()} disabled={printing || printIds.length === 0}>
              {printing ? <Loader2 size={15} className="spin" /> : <Printer size={15} />}
              {printing ? 'Preparing…' : `Print ${printIds.length || ''} question${printIds.length === 1 ? '' : 's'}`}
            </button>
          </>
        }
      >
        <div className="row between gap-8" style={{ marginBottom: 12, flexWrap: 'wrap' }}>
          <span className="small muted">{printIds.length} of {filtered.length} selected</span>
          <div className="row gap-6">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPrintIds(filtered.map((question) => question.id))}>
              Select all
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPrintIds([])}>
              Clear
            </button>
          </div>
        </div>
        <div className="row between gap-12" style={{ marginBottom: 12, padding: '10px 12px', borderRadius: 12, background: 'var(--sky-25)', border: '1px solid var(--sky-200)' }}>
          <div>
            <div className="small strong">Include answers and explanations</div>
            <div className="tiny muted">Turn this off to print a blank practice set with an answer key at the end.</div>
          </div>
          <Toggle checked={printAnswers} onChange={setPrintAnswers} label="Include answers and explanations" />
        </div>
        <div className="print-picker-list">
          {filtered.map((question) => {
            const subject = state.subjects.find((item) => item.id === question.subjectId);
            const checked = printIds.includes(question.id);
            return (
              <div className={`print-picker-row ${checked ? 'checked' : ''}`} key={question.id}>
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() =>
                    setPrintIds((current) =>
                      current.includes(question.id) ? current.filter((id) => id !== question.id) : [...current, question.id]
                    )
                  }
                  aria-label={`Include question: ${question.stem.slice(0, 80)}`}
                />
                <div className="print-picker-main">
                  <div className="print-picker-title clamp-2">{question.stem}</div>
                  <div className="print-picker-meta">
                    {subject?.name || 'No subject'} · {question.type} · {question.difficulty}
                    {question.author ? ` · ${question.author}` : ''}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </Modal>

      {audioOpen && (
        <AudioRunthrough
          questions={filtered}
          revealAnswers
          title="Listen to the question bank"
          onClose={() => setAudioOpen(false)}
        />
      )}

      <Modal
        open={cleanupOpen}
        onClose={() => setCleanupOpen(false)}
        title="Remove questions without a source?"
        subtitle="This also removes their progress, bookmarks, and attempts."
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setCleanupOpen(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => {
                const ids = orphaned.map((question) => question.id);
                for (const id of ids) queueQuestionDelete(id);
                void flushStudyDeletes();
                dispatch({ type: 'study/deletions', sourceIds: [], questionIds: ids });
                toast({ title: `${plural(ids.length, 'question')} cleaned up`, tone: 'bad' });
                setCleanupOpen(false);
              }}
            >
              <Trash2 size={15} /> Remove questions
            </button>
          </>
        }
      >
        <p className="small muted">
          {plural(orphaned.length, 'question')} {orphaned.length === 1 ? 'references' : 'reference'} a source that is no longer in this library. Removing them
          also deletes them from your other devices.
        </p>
      </Modal>

      <Modal
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        title="Delete this question?"
        subtitle="Its progress and bookmarks will also be removed."
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setDeleting(null)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => {
                if (deleting) {
                  queueQuestionDelete(deleting.id);
                  void flushStudyDeletes();
                  dispatch({ type: 'question/delete', id: deleting.id });
                  toast({ title: 'Question deleted', tone: 'bad' });
                  setDeleting(null);
                }
              }}
            >
              <Trash2 size={15} /> Delete
            </button>
          </>
        }
      >
        <p className="small muted clamp-3">{deleting?.stem}</p>
      </Modal>
    </div>
  );
}
