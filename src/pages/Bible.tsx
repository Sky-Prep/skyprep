import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  BookOpen,
  Bookmark,
  BookmarkCheck,
  Check,
  ChevronLeft,
  ChevronRight,
  Highlighter,
  Loader2,
  Search,
  Share2,
  Sparkles,
  StickyNote,
  X,
} from 'lucide-react';
import { SectionHead, useToast } from '../components/ui';
import { DevotionCard } from '../components/DevotionCard';
import { canonicalBook } from '../lib/bibleBooks';
import { VERSES, verseOfDay } from '../lib/verses';
import { useApp } from '../store/store';
import type { BibleHighlight } from '../types';

type Translation = 'kjv' | 'ceb';

interface BibleBook {
  name: string;
  chapters: string[][];
  /** Optional labels for editions that merge verses (for example "2-11"). */
  verseLabels?: (string[] | null)[];
}

interface BibleData {
  translation: string;
  copyright?: string;
  source?: string;
  books: BibleBook[];
}

const TRANSLATIONS: { value: Translation; label: string; note: string }[] = [
  { value: 'kjv', label: 'KJV', note: 'King James Version' },
  { value: 'ceb', label: 'Cebuano', note: 'RCPV' },
];

const HIGHLIGHTS: { value: BibleHighlight; label: string }[] = [
  { value: 'sky', label: 'Sky' },
  { value: 'amber', label: 'Amber' },
  { value: 'green', label: 'Sage' },
];

function bibleRef(book: string, chapter: number, verse: number): string {
  return `${book} ${chapter}:${verse}`;
}

function parseBibleRef(ref: string): { book: string; chapter: number; verse: number } | null {
  const match = ref.match(/^(.+?)\s+(\d+):(\d+)$/);
  if (!match) return null;
  return { book: canonicalBook(match[1]), chapter: Number(match[2]), verse: Number(match[3]) };
}

const cache = new Map<Translation, BibleData>();

function verseRange(label: string): { start: number; end: number } {
  const [start, end] = label.split('-').map(Number);
  return { start, end: end || start };
}

function chapterLabel(book: BibleBook | undefined, chapterIndex: number, entryIndex: number): string {
  return book?.verseLabels?.[chapterIndex]?.[entryIndex] ?? String(entryIndex + 1);
}

function findVerseEntry(book: BibleBook | undefined, chapterIndex: number, verse: number): number {
  const chapter = book?.chapters[chapterIndex] ?? [];
  const labels = book?.verseLabels?.[chapterIndex];
  if (labels) {
    const found = labels.findIndex((label) => {
      const range = verseRange(label);
      return verse >= range.start && verse <= range.end;
    });
    if (found >= 0) return found;
  }
  let nearest = 0;
  for (let index = 0; index < chapter.length; index += 1) {
    if (verseRange(chapterLabel(book, chapterIndex, index)).start <= verse) nearest = index;
  }
  return nearest;
}

export function Bible() {
  const { state, dispatch } = useApp();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [translation, setTranslation] = useState<Translation>('kjv');
  const [data, setData] = useState<BibleData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [bookIndex, setBookIndex] = useState(0);
  const [chapterIndex, setChapterIndex] = useState(0);
  const [highlight, setHighlight] = useState<number | null>(null);
  const [search, setSearch] = useState('');
  const [noteRef, setNoteRef] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [highlightRef, setHighlightRef] = useState<string | null>(null);
  const [showSaved, setShowSaved] = useState(false);
  const readingRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    const cached = cache.get(translation);
    if (cached) {
      setData(cached);
      setLoading(false);
      return;
    }
    fetch(`${import.meta.env.BASE_URL}bible/${translation}.json`)
      .then((response) => {
        if (!response.ok) throw new Error('The Bible text could not be loaded.');
        return response.json() as Promise<BibleData>;
      })
      .then((loaded) => {
        if (cancelled) return;
        cache.set(translation, loaded);
        setData(loaded);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'The Bible text could not be loaded.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [translation]);

  useEffect(() => {
    if (!data) return;
    const bookName = params.get('book');
    const chapter = Number(params.get('chapter') ?? '1');
    const verse = Number(params.get('verse') ?? '0');
    const target = bookName ? canonicalBook(bookName).toLowerCase() : '';
    const found = bookName
      ? data.books.findIndex((book) => canonicalBook(book.name).toLowerCase() === target)
      : -1;
    if (found >= 0) {
      setBookIndex(found);
      const chapters = data.books[found]?.chapters.length ?? 1;
      setChapterIndex(Math.min(Math.max(0, chapter - 1), chapters - 1));
      setHighlight(verse > 0 ? verse : null);
    }
  }, [data, params]);

  useEffect(() => {
    if (highlight === null || !data) return;
    const activeBook = data.books[bookIndex];
    const entry = findVerseEntry(activeBook, chapterIndex, highlight);
    const start = verseRange(chapterLabel(activeBook, chapterIndex, entry)).start;
    const target = document.getElementById(`bible-v-${start}`);
    target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [data, highlight, chapterIndex, bookIndex]);

  const book = data?.books[bookIndex];
  const chapter = book?.chapters[chapterIndex] ?? [];
  const highlightEntry = book && highlight !== null ? findVerseEntry(book, chapterIndex, highlight) : null;
  const highlightStart =
    highlightEntry === null ? null : verseRange(chapterLabel(book, chapterIndex, highlightEntry)).start;
  const matchedDevotion = useMemo(() => {
    if (!book || highlightStart === null) return null;
    const activeBook = canonicalBook(book.name).toLowerCase();
    return (
      VERSES.find((verse) => {
        const match = verse.ref.match(/^(.+?)\s+(\d+):(\d+)(?:-(\d+))?$/);
        if (!match) return false;
        if (canonicalBook(match[1]).toLowerCase() !== activeBook) return false;
        if (Number(match[2]) !== chapterIndex + 1) return false;
        const start = Number(match[3]);
        const end = Number(match[4] ?? match[3]);
        return highlightStart >= start && highlightStart <= end;
      }) ?? null
    );
  }, [book, chapterIndex, highlightStart]);
  const todayDevotion = VERSES[verseOfDay().index];
  const devotionalVerse = matchedDevotion ?? todayDevotion;
  const devotionalIsDaily = !matchedDevotion;
  const results = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!data || needle.length < 3) return [];
    const found: {
      bookIndex: number;
      book: string;
      chapter: number;
      verse: number;
      label: string;
      text: string;
    }[] = [];
    for (let b = 0; b < data.books.length; b++) {
      const current = data.books[b];
      for (let c = 0; c < current.chapters.length; c++) {
        const verses = current.chapters[c];
        for (let v = 0; v < verses.length; v++) {
          if (verses[v].toLowerCase().includes(needle)) {
            const label = chapterLabel(current, c, v);
            found.push({
              bookIndex: b,
              book: current.name,
              chapter: c + 1,
              verse: verseRange(label).start,
              label,
              text: verses[v],
            });
            if (found.length >= 60) return found;
          }
        }
      }
    }
    return found;
  }, [data, search]);

  const jump = (nextBook: number, nextChapter: number, verse?: number) => {
    setBookIndex(nextBook);
    setChapterIndex(nextChapter);
    setHighlight(verse ?? null);
    setParams({ book: data?.books[nextBook]?.name ?? '', chapter: String(nextChapter + 1), ...(verse ? { verse: String(verse) } : {}) });
    window.setTimeout(() => readingRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
  };

  const savedVerses = useMemo(
    () => Object.entries(state.bibleMarks).filter(([, mark]) => mark.bookmarked),
    [state.bibleMarks]
  );

  const shareVerse = async (ref: string, text: string) => {
    const message = `“${text}” — ${ref}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: ref, text: message });
        return;
      }
      await navigator.clipboard.writeText(message);
      toast({ title: 'Verse copied', message: `${ref} is ready to share.`, tone: 'good' });
    } catch (error) {
      if ((error as DOMException).name === 'AbortError') return;
      try {
        await navigator.clipboard.writeText(message);
        toast({ title: 'Verse copied', message: `${ref} is ready to share.`, tone: 'good' });
      } catch {
        toast({ title: 'Could not share', message: 'Copy the verse text directly from the page.', tone: 'bad' });
      }
    }
  };

  const saveNote = (ref: string, text: string) => {
    dispatch({ type: 'bible/mark', ref, patch: { note: noteDraft.trim(), text } });
    setNoteRef(null);
    toast({
      title: noteDraft.trim() ? 'Note saved' : 'Note cleared',
      message: ref,
      tone: 'good',
    });
  };

  const toggleBookmark = (ref: string, text: string) => {
    const bookmarked = Boolean(state.bibleMarks[ref]?.bookmarked);
    dispatch({ type: 'bible/mark', ref, patch: { bookmarked: !bookmarked, text } });
    toast({
      title: bookmarked ? 'Bookmark removed' : 'Verse saved',
      message: ref,
      tone: bookmarked ? 'bad' : 'good',
    });
  };

  const chooseHighlight = (ref: string, text: string, highlight?: BibleHighlight) => {
    dispatch({ type: 'bible/mark', ref, patch: { highlight, text } });
    setHighlightRef(null);
  };

  const openSavedVerse = (ref: string) => {
    if (!data) return;
    const parsed = parseBibleRef(ref);
    if (!parsed) return;
    const nextBook = data.books.findIndex(
      (item) => canonicalBook(item.name).toLowerCase() === parsed.book.toLowerCase()
    );
    if (nextBook < 0) return;
    jump(nextBook, parsed.chapter - 1, parsed.verse);
  };

  return (
    <div className="page">
      <div className="page-head">
        <div className="titles">
          <div className="eyebrow">Scripture shelf</div>
          <h1 className="page-title">KJV &amp; Cebuano RCPV Bible</h1>
          <p className="page-sub">
            Read the King James Version and the Revised Cebuano Popular Version side by side with your study day.
            Both texts live inside SkyPrep after the first load.
          </p>
        </div>
        <div className="page-actions">
          <Link to="/daily" className="btn btn-ghost">
            <Sparkles size={16} /> Daily light
          </Link>
        </div>
      </div>

      <div className="bible-controls card card-pad">
        <div className="row row-wrap between gap-12">
          <div className="segmented" role="tablist" aria-label="Bible translation">
            {TRANSLATIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                className={`segmented-item ${translation === option.value ? 'active' : ''}`}
                onClick={() => setTranslation(option.value)}
                aria-pressed={translation === option.value}
              >
                {option.label}
                <span>{option.note}</span>
              </button>
            ))}
          </div>
          <label className="bible-search">
            <Search size={15} />
            <input
              className="input"
              placeholder="Search a word or phrase…"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
        </div>
        <div className="bible-pickers">
          <select
            className="select"
            value={bookIndex}
            onChange={(event) => {
              const next = Number(event.target.value);
              setBookIndex(next);
              setChapterIndex(0);
              setHighlight(null);
              setParams({ book: data?.books[next]?.name ?? '', chapter: '1' });
            }}
            aria-label="Book"
          >
            {data?.books.map((item, index) => (
              <option key={item.name} value={index}>{item.name}</option>
            ))}
          </select>
          <select
            className="select"
            value={chapterIndex}
            onChange={(event) => {
              const next = Number(event.target.value);
              setChapterIndex(next);
              setHighlight(null);
              setParams({ book: book?.name ?? '', chapter: String(next + 1) });
            }}
            aria-label="Chapter"
          >
            {book?.chapters.map((_, index) => (
              <option key={index} value={index}>Chapter {index + 1}</option>
            ))}
          </select>
          <div className="row gap-4">
            <button
              type="button"
              className="icon-btn"
              disabled={chapterIndex <= 0}
              onClick={() => jump(bookIndex, chapterIndex - 1)}
              aria-label="Previous chapter"
            >
              <ChevronLeft size={18} />
            </button>
            <button
              type="button"
              className="icon-btn"
              disabled={!book || chapterIndex >= book.chapters.length - 1}
              onClick={() => jump(bookIndex, chapterIndex + 1)}
              aria-label="Next chapter"
            >
              <ChevronRight size={18} />
            </button>
          </div>
        </div>
      </div>

      {savedVerses.length > 0 && (
        <div className="card card-pad bible-saved-card">
          <div className="row between gap-12">
            <SectionHead title={`Saved verses (${savedVerses.length})`} />
            <button type="button" className="btn-link tiny" onClick={() => setShowSaved(!showSaved)}>
              {showSaved ? 'Hide' : 'Show'}
            </button>
          </div>
          {showSaved && (
            <div className="bible-saved-list">
              {savedVerses.map(([ref, mark]) => (
                <button key={ref} type="button" className="bible-saved-item" onClick={() => openSavedVerse(ref)}>
                  <span className="bible-saved-ref">
                    <BookmarkCheck size={13} /> {ref}
                  </span>
                  <span className="bible-saved-text">{mark.text || 'Saved verse'}</span>
                  {mark.note && <span className="bible-saved-note">{mark.note}</span>}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {loading && (
        <div className="card card-pad center" style={{ minHeight: 220 }}>
          <Loader2 size={24} style={{ animation: 'spin 1s linear infinite', color: 'var(--accent)' }} />
          <p className="small muted mt-2">Loading the {TRANSLATIONS.find((item) => item.value === translation)?.label} text…</p>
        </div>
      )}

      {error && <div className="banner warn"><BookOpen size={17} /><span className="flex-1">{error}</span></div>}

      {search.trim().length >= 3 && data && (
        <div className="card card-pad">
          <SectionHead title={`Search results (${results.length})`} />
          {results.length === 0 ? (
            <p className="small muted mt-2">No verse matched “{search.trim()}”. Try a shorter phrase.</p>
          ) : (
            <div className="bible-results">
              {results.map((result) => (
                <button
                  key={`${result.book}-${result.chapter}-${result.verse}`}
                  type="button"
                  className="bible-result"
                  onClick={() => {
                    jump(result.bookIndex, result.chapter - 1, result.verse);
                    setSearch('');
                  }}
                >
                  <span className="bible-result-ref">{result.book} {result.chapter}:{result.label}</span>
                  <span className="bible-result-text">{result.text}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {data && book && !loading && (
        <div className={`bible-layout ${devotionalVerse ? 'has-devotion' : ''}`}>
          <div className="bible-reading-side">
            <article className="card card-pad bible-reader" ref={readingRef}>
          <div className="bible-reader-head">
            <div>
              <div className="eyebrow">{TRANSLATIONS.find((item) => item.value === translation)?.note}</div>
              <h2 className="bible-title">{book.name} {chapterIndex + 1}</h2>
            </div>
            <div className="bible-nav">
              <a href="#bible-devotion" className="btn-link tiny">
                <Sparkles size={13} /> Devotional
              </a>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={bookIndex === 0 && chapterIndex === 0}
                onClick={() => {
                  if (chapterIndex > 0) jump(bookIndex, chapterIndex - 1);
                  else if (bookIndex > 0) {
                    const prev = data.books[bookIndex - 1];
                    jump(bookIndex - 1, prev.chapters.length - 1);
                  }
                }}
              >
                <ChevronLeft size={15} /> Previous
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={bookIndex === data.books.length - 1 && chapterIndex >= book.chapters.length - 1}
                onClick={() => {
                  if (chapterIndex < book.chapters.length - 1) jump(bookIndex, chapterIndex + 1);
                  else if (bookIndex < data.books.length - 1) jump(bookIndex + 1, 0);
                }}
              >
                Next <ChevronRight size={15} />
              </button>
            </div>
          </div>
          <div className="bible-verses">
            {chapter.map((verse, index) => {
              const label = chapterLabel(book, chapterIndex, index);
              const start = verseRange(label).start;
              const ref = bibleRef(book.name, chapterIndex + 1, start);
              const mark = state.bibleMarks[ref];
              const editing = noteRef === ref;
              const picking = highlightRef === ref;
              return (
                <div
                  key={`${start}-${index}`}
                  id={`bible-v-${start}`}
                  className={`bible-verse ${highlightStart === start ? 'highlight' : ''} ${
                    mark?.highlight ? `marked marked-${mark.highlight}` : ''
                  }`}
                >
                  <div className="bible-verse-main">
                    <span className="bible-verse-number">{label}</span>
                    <span className="bible-verse-text">{verse}</span>
                    <div className="bible-verse-tools">
                      <button
                        type="button"
                        className={`bible-icon-btn ${mark?.highlight ? 'active' : ''}`}
                        title="Highlight verse"
                        aria-label={`Highlight ${ref}`}
                        aria-pressed={Boolean(mark?.highlight)}
                        onClick={() => {
                          setHighlightRef(picking ? null : ref);
                          setNoteRef(null);
                        }}
                      >
                        <Highlighter size={15} />
                      </button>
                      <button
                        type="button"
                        className={`bible-icon-btn ${mark?.bookmarked ? 'active' : ''}`}
                        title={mark?.bookmarked ? 'Remove bookmark' : 'Bookmark verse'}
                        aria-label={`${mark?.bookmarked ? 'Remove bookmark from' : 'Bookmark'} ${ref}`}
                        aria-pressed={Boolean(mark?.bookmarked)}
                        onClick={() => toggleBookmark(ref, verse)}
                      >
                        {mark?.bookmarked ? <BookmarkCheck size={15} /> : <Bookmark size={15} />}
                      </button>
                      <button
                        type="button"
                        className={`bible-icon-btn ${mark?.note ? 'active' : ''}`}
                        title={mark?.note ? 'Edit note' : 'Add note'}
                        aria-label={`${mark?.note ? 'Edit note on' : 'Add a note to'} ${ref}`}
                        onClick={() => {
                          setNoteRef(editing ? null : ref);
                          setNoteDraft(mark?.note ?? '');
                          setHighlightRef(null);
                        }}
                      >
                        <StickyNote size={15} />
                      </button>
                      <button
                        type="button"
                        className="bible-icon-btn"
                        title="Share verse"
                        aria-label={`Share ${ref}`}
                        onClick={() => void shareVerse(ref, verse)}
                      >
                        <Share2 size={15} />
                      </button>
                      {picking && (
                        <div className="bible-highlight-palette" role="group" aria-label={`Highlight colour for ${ref}`}>
                          {HIGHLIGHTS.map((option) => (
                            <button
                              key={option.value}
                              type="button"
                              className={`bible-swatch ${option.value} ${
                                mark?.highlight === option.value ? 'active' : ''
                              }`}
                              title={option.label}
                              aria-label={`${option.label} highlight`}
                              onClick={() => chooseHighlight(ref, verse, option.value)}
                            >
                              <Check size={12} />
                            </button>
                          ))}
                          <button
                            type="button"
                            className="bible-swatch clear"
                            title="Clear highlight"
                            aria-label="Clear highlight"
                            onClick={() => chooseHighlight(ref, verse, undefined)}
                          >
                            <X size={12} />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                  {mark?.note && !editing && (
                    <div className="bible-note-preview">
                      <StickyNote size={12} />
                      <span>{mark.note}</span>
                      <button
                        type="button"
                        className="btn-link tiny"
                        onClick={() => {
                          setNoteRef(ref);
                          setNoteDraft(mark.note ?? '');
                        }}
                      >
                        Edit
                      </button>
                    </div>
                  )}
                  {editing && (
                    <div className="bible-note-editor">
                      <textarea
                        className="textarea"
                        style={{ minHeight: 74 }}
                        value={noteDraft}
                        onChange={(event) => setNoteDraft(event.target.value)}
                        placeholder={`Write a note on ${ref}…`}
                        autoFocus
                      />
                      <div className="row gap-8" style={{ justifyContent: 'flex-end' }}>
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setNoteRef(null)}>
                          Cancel
                        </button>
                        <button type="button" className="btn btn-primary btn-sm" onClick={() => saveNote(ref, verse)}>
                          Save note
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <p className="tiny muted mt-4">
            {translation === 'kjv'
              ? 'King James Version · public domain.'
              : `Cebuano RCPV · Ang Bag-ong Maayong Balita Biblia · ${
                  data.copyright ?? '© 1999 Philippine Bible Society'
                }. For personal study.`}
          </p>
            </article>
          </div>

          <aside
            id="bible-devotion"
            className="bible-devotion-side"
            aria-label={`Devotional for ${devotionalVerse.ref}`}
          >
            <div className="bible-devotion-head">
              <div>
                <div className="eyebrow">Take it with you</div>
                <h2 className="bible-devotion-title">Devotional for {devotionalVerse.ref}</h2>
              </div>
              <span className="badge good">
                <Sparkles size={12} /> {devotionalIsDaily ? "Today's devotional" : 'From Daily light'}
              </span>
            </div>
            <DevotionCard verse={devotionalVerse} index={VERSES.indexOf(devotionalVerse)} />
          </aside>
        </div>
      )}
    </div>
  );
}
