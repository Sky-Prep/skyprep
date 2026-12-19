import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  CalendarDays,
  ChevronRight,
  Flame,
  Heart,
  Loader2,
  Quote,
  RefreshCw,
  Sparkles,
  Target,
} from 'lucide-react';
import { useApp } from '../store/store';
import { generateDevotionsWithAi, isAiConfigured, type AiConfig } from '../lib/ai';
import { CEBUANO_VERSES, PEP_TALKS, VERSES, devotionFor, pepTalkOfDay, verseOfDay } from '../lib/verses';
import { overview } from '../lib/stats';
import { formatDate, pct, plural, todayKey } from '../lib/utils';
import { Progress, Ring, SectionHead, useToast } from '../components/ui';
import { DevotionCard } from '../components/DevotionCard';


function bibleLink(ref: string): string {
  const match = ref.match(/^(.+?)\s+(\d+):(\d+)/);
  if (!match) return '/bible';
  const book = match[1] === 'Psalm' ? 'Psalms' : match[1];
  return `/bible?book=${encodeURIComponent(book)}&chapter=${match[2]}&verse=${match[3]}`;
}

export function Daily() {
  const { state, dispatch } = useApp();
  const stats = overview(state);
  const today = verseOfDay();
  const [offset, setOffset] = useState(0);
  const index = (today.index + offset) % VERSES.length;
  const verse = VERSES[index];
  const favorite = state.verseFavorites.includes(index);
  const note = state.verseNotes[index] ?? '';
  const pep = pepTalkOfDay();
  const isToday = offset === 0;
  const cebuano = CEBUANO_VERSES[verse.ref];
  const toast = useToast();
  const aiConfig: AiConfig = {
    provider: state.settings.aiProvider,
    apiKey: state.settings.aiApiKey,
    model: state.settings.aiModel,
    baseUrl: state.settings.aiBaseUrl,
  };
  const aiReady = Boolean(state.settings.aiConnected) && isAiConfigured(aiConfig);
  const [preparingPlan, setPreparingPlan] = useState(false);
  const [planError, setPlanError] = useState('');
  const autoPrepareRef = useRef(false);

  const planDays = useMemo(() => {
    const base = new Date();
    base.setHours(12, 0, 0, 0);
    return Array.from({ length: 10 }, (_, offsetDays) => {
      const date = new Date(base);
      date.setDate(base.getDate() + offsetDays);
      const dateKey = todayKey(date);
      const daily = verseOfDay(date);
      return { date: dateKey, verse: daily.verse, local: devotionFor(daily.verse, daily.index) };
    });
  }, []);
  const aiMissingDays = planDays.filter((day) => {
    const prepared = state.aiDevotions[day.date];
    return !prepared || !prepared.gospel || !prepared.walk;
  });
  const preparedDays = planDays.length - aiMissingDays.length;

  const preparePlan = useCallback(async () => {
    if (!aiReady || preparingPlan || !aiMissingDays.length) return;
    setPreparingPlan(true);
    setPlanError('');
    try {
      const context = [
        `Student: ${state.profile.name || 'Friend'}`,
        `Exam: ${state.profile.examName || 'Psychology board exam'}`,
        state.profile.examDate ? `Exam date: ${state.profile.examDate}` : '',
        `Active subjects: ${state.subjects.filter((subject) => subject.active).map((subject) => subject.name).join(', ') || 'none'}`,
        `Study progress: ${stats.answered} answered, ${stats.mastered} mastered, ${stats.accuracy}% accuracy.`,
      ]
        .filter(Boolean)
        .join('\n');
      const drafts = await generateDevotionsWithAi({
        config: aiConfig,
        days: aiMissingDays.map((day) => ({
          date: day.date,
          verseRef: day.verse.ref,
          verseText: day.verse.text,
          message: day.verse.message,
        })),
        context,
      });
      const createdAt = new Date().toISOString();
      dispatch({
        type: 'devotion/plan',
        devotions: drafts.map((draft) => ({
          ...draft,
          verseText: aiMissingDays.find((day) => day.date === draft.date)?.verse.text ?? '',
          createdAt,
        })),
      });
      toast({
        title: 'Devotional plan ready',
        message: `${drafts.length} day${drafts.length === 1 ? '' : 's'} prepared with AI.`,
        tone: 'good',
      });
    } catch (error) {
      setPlanError(error instanceof Error ? error.message : 'The devotional plan could not be prepared.');
    } finally {
      setPreparingPlan(false);
    }
  }, [aiConfig, aiReady, dispatch, aiMissingDays, preparingPlan, stats.accuracy, stats.answered, stats.mastered, state.profile, state.subjects, toast]);

  useEffect(() => {
    if (autoPrepareRef.current || !aiReady || preparingPlan || !aiMissingDays.length) return;
    autoPrepareRef.current = true;
    void preparePlan();
  }, [aiReady, aiMissingDays.length, preparePlan, preparingPlan]);

  return (
    <div className="page">
      <div className="page-head">
        <div className="titles">
          <div className="eyebrow">Daily light</div>
          <h1 className="page-title">A verse, a breath, and a deeper walk with God</h1>
          <p className="page-sub">
            {formatDate(new Date(), { weekday: 'long', month: 'long', day: 'numeric' })} · A quiet pause to meet
            God before the books open again.
          </p>
        </div>
        <div className="page-actions">
          <Link to="/bible" className="btn btn-soft">
            <BookOpen /> Bible
          </Link>
          <Link to="/" className="btn btn-ghost">
            <ArrowLeft /> Home
          </Link>
        </div>
      </div>

      <div className="grid daily-grid" style={{ alignItems: 'start' }}>
        <div className="stack stack-4">
          <article className="verse-card verse-big">
            <div className="row between">
              <div className="verse-ref">
                <Sparkles size={14} /> {isToday ? 'Verse for today' : 'From the verse wall'}
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => dispatch({ type: 'verse/favorite', index })}
                aria-label={favorite ? 'Remove from favorites' : 'Save to favorites'}
                aria-pressed={favorite}
              >
                <Heart size={18} fill={favorite ? '#f43f5e' : 'none'} color={favorite ? '#f43f5e' : undefined} />
              </button>
            </div>
            <div className="verse-pair">
              <div className="verse-language">
                <div className="verse-ref"><Sparkles size={13} /> King James Version</div>
                <blockquote className="verse-text">“{verse.text}”</blockquote>
              </div>
              {cebuano && (
                <div className="verse-language cebuano">
                  <div className="verse-ref"><BookOpen size={13} /> Cebuano · RCPV</div>
                  <blockquote className="verse-text">“{cebuano}”</blockquote>
                  <div className="tiny muted" style={{ marginTop: 6 }}>RCPV © 1999 Philippine Bible Society</div>
                </div>
              )}
            </div>
            <div className="row between row-wrap gap-8 mt-2">
              <div className="verse-ref">{verse.ref}</div>
              <Link to={bibleLink(verse.ref)} className="btn-link tiny">
                <BookOpen size={13} /> Read in Bible
              </Link>
            </div>
            <p className="verse-message">{verse.message}</p>
            <div className="verse-actions">
              <button type="button" className="btn btn-soft btn-sm" onClick={() => setOffset(offset + 1)}>
                <RefreshCw size={14} /> Another verse
              </button>
              {!isToday && (
                <button type="button" className="btn-link" onClick={() => setOffset(0)}>
                  Back to today’s verse
                </button>
              )}
            </div>
          </article>

          <div className="card card-pad devotion-plan-card">
            <div className="row between row-wrap gap-8">
              <SectionHead
                title="10-day devotional plan"
                action={<span className={`badge ${preparedDays === planDays.length ? 'good' : ''}`}>{preparedDays}/{planDays.length} ready</span>}
              />
              <button
                type="button"
                className="btn btn-soft btn-sm"
                disabled={!aiReady || preparingPlan || !aiMissingDays.length}
                onClick={() => void preparePlan()}
              >
                {preparingPlan ? <Loader2 size={14} className="spin" /> : <CalendarDays size={14} />}
                {preparingPlan
                  ? 'Preparing…'
                  : !aiReady
                    ? 'Guides ready'
                    : aiMissingDays.length
                      ? 'Personalize with AI'
                      : 'Plan ready'}
              </button>
            </div>
            <p className="small muted mt-2">
              Every day for the next 10 days has a short devotional — who God is, the gospel, reflection, prayer,
              a faith step, and a way to offer study as worship. When AI is enabled, SkyPrep can make the wording
              even more personal.
            </p>
            {planError && (
              <div className="banner warn mt-2">
                <AlertTriangle size={16} />
                <span className="flex-1">{planError}</span>
              </div>
            )}
            <div className="devotion-plan-list mt-3">
              {planDays.map((day) => {
                const prepared = state.aiDevotions[day.date] ?? day.local;
                return (
                  <div className="devotion-plan-day ready" key={day.date}>
                    <span className="devotion-plan-date">
                      {formatDate(day.date, { weekday: 'short', month: 'short', day: 'numeric' })}
                    </span>
                    <span className="devotion-plan-ref">{day.verse.ref}</span>
                    <span className="devotion-plan-title">{prepared.title}</span>
                  </div>
                );
              })}
            </div>
          </div>

          <DevotionCard verse={verse} index={index} />

          <div className="card card-pad">
            <SectionHead title="A note to keep" action={<Quote size={16} style={{ color: 'var(--accent)' }} />} />
            <p className="small muted mb-3">
              Write a prayer, a reflection, or one sentence you want to remember when the material gets heavy.
            </p>
            <textarea
              className="textarea"
              style={{ minHeight: 100 }}
              placeholder="Lord, help me to… / Today I am grateful for…"
              value={note}
              onChange={(e) => dispatch({ type: 'verse/note', index, note: e.target.value })}
            />
            <div className="row between mt-2">
              <span className="tiny muted">Saved privately on this device.</span>
              <span className="badge good">Saved</span>
            </div>
          </div>

          <div className="card card-pad">
            <SectionHead title="Verses you’ve saved" action={<span className="badge">{state.verseFavorites.length}</span>} />
            {state.verseFavorites.length === 0 ? (
              <p className="small muted mt-2">
                Tap the heart on a verse to keep it here for the days you need it most.
              </p>
            ) : (
              <div className="stack stack-2 mt-2">
                {state.verseFavorites.map((favIndex) => {
                  const fav = VERSES[favIndex];
                  if (!fav) return null;
                  return (
                    <div className="list-row" key={favIndex} style={{ alignItems: 'flex-start' }}>
                      <div className="list-main">
                        <div className="list-title serif" style={{ fontStyle: 'italic', fontWeight: 500, lineHeight: 1.5 }}>
                          “{fav.text}”
                        </div>
                        <div className="list-sub">{fav.ref}</div>
                      </div>
                      <div className="list-actions">
                        <button
                          type="button"
                          className="icon-btn"
                          onClick={() => {
                            const target = (favIndex - today.index + VERSES.length) % VERSES.length;
                            setOffset(target);
                          }}
                          aria-label="Read this verse"
                        >
                          <ChevronRight size={16} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn danger"
                          onClick={() => dispatch({ type: 'verse/favorite', index: favIndex })}
                          aria-label="Remove from favorites"
                        >
                          <Heart size={16} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <aside className="stack stack-4">
          <div className="card card-pad card-sky">
            <div className="row between">
              <div className="eyebrow">Today’s rhythm</div>
              <Flame size={18} style={{ color: '#b45309' }} />
            </div>
            <div className="row gap-12 mt-3">
              <Ring value={pct(stats.todayAnswered, stats.todayGoal)} size={76} stroke={7} label={`${stats.todayAnswered}/${stats.todayGoal}`} sub="today" />
              <div>
                <div className="card-title">
                  {stats.currentStreak > 0 ? `${stats.currentStreak}-day streak` : 'Day one starts now'}
                </div>
                <p className="small muted mt-1" style={{ lineHeight: 1.5 }}>
                  {stats.todayAnswered >= stats.todayGoal
                    ? 'Daily goal complete. Rest well — you earned it.'
                    : `${Math.max(0, stats.todayGoal - stats.todayAnswered)} more questions to keep the chain alive.`}
                </p>
              </div>
            </div>
            <div className="mt-3">
              <Progress value={pct(stats.todayAnswered, stats.todayGoal)} />
            </div>
            <div className="row between mt-3">
              <span className="tiny muted">Devotions completed</span>
              <span className="badge good">{Object.keys(state.devotionLog).length}</span>
            </div>
            <Link to="/practice" className="btn btn-primary btn-block mt-3">
              <Target size={15} /> Do a quick set
            </Link>
          </div>

          <div className="card card-pad">
            <div className="eyebrow">Pep talk</div>
            <p className="serif" style={{ fontSize: 18, lineHeight: 1.55, marginTop: 10, fontStyle: 'italic', color: '#173e5b' }}>
              “{pep}”
            </p>
          </div>

          <div className="card card-pad">
            <div className="card-title mb-2">Truths for hard days</div>
            <ul className="stack stack-3 small" style={{ lineHeight: 1.55, color: 'var(--ink-soft)' }}>
              <li className="row" style={{ alignItems: 'flex-start', gap: 8 }}>
                <span className="dot-sep" style={{ marginTop: 7 }} />
                <span>A low score is information, not identity. It tells you where to look next.</span>
              </li>
              <li className="row" style={{ alignItems: 'flex-start', gap: 8 }}>
                <span className="dot-sep" style={{ marginTop: 7 }} />
                <span>You do not need to feel ready. You only need to begin again today.</span>
              </li>
              <li className="row" style={{ alignItems: 'flex-start', gap: 8 }}>
                <span className="dot-sep" style={{ marginTop: 7 }} />
                <span>Rest is part of the plan. Quitting is the only thing that ends it.</span>
              </li>
              <li className="row" style={{ alignItems: 'flex-start', gap: 8 }}>
                <span className="dot-sep" style={{ marginTop: 7 }} />
                <span>{plural(state.profile.dailyGoal, 'question')} a day is still progress you can be proud of.</span>
              </li>
            </ul>
          </div>

          <div className="card card-pad">
            <div className="row gap-8">
              <BookOpen size={17} style={{ color: 'var(--accent)' }} />
              <div className="card-title">More encouragement</div>
            </div>
            <div className="stack stack-2 mt-3">
              {PEP_TALKS.slice(0, 4).map((talk) => (
                <div key={talk} className="small muted" style={{ lineHeight: 1.5 }}>
                  • {talk}
                </div>
              ))}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
