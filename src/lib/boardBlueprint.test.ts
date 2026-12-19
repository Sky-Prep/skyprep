import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BOARD_BLUEPRINTS,
  addCustomCoverage,
  allocateBlueprintQuotas,
  boardContextForSubject,
} from './boardBlueprint';
import { youtubeVideoId } from './ai';

describe('board blueprints', () => {
  it('uses the official PRC weights', () => {
    const psychologist = BOARD_BLUEPRINTS.find((blueprint) => blueprint.id === 'psychologist');
    expect(psychologist?.subjects.map((subject) => subject.weight)).toEqual([20, 25, 30, 25]);
    const psychometrician = BOARD_BLUEPRINTS.find((blueprint) => blueprint.id === 'psychometrician');
    expect(psychometrician?.subjects.map((subject) => subject.weight)).toEqual([20, 40, 20, 20]);
  });

  it('allocates exactly the requested number of items and respects availability', () => {
    const blueprint = BOARD_BLUEPRINTS[0];
    const available = Object.fromEntries(blueprint.subjects.map((subject) => [subject.name, 100]));
    const quotas = allocateBlueprintQuotas(blueprint, 100, available);
    expect(Object.values(quotas).reduce((sum, value) => sum + value, 0)).toBe(100);
    expect(quotas['Psychological Assessment']).toBeGreaterThan(quotas['Theories of Personality']);

    const limited = allocateBlueprintQuotas(blueprint, 100, {
      ...available,
      'Theories of Personality': 5,
    });
    expect(limited['Theories of Personality']).toBe(5);
    expect(Object.values(limited).reduce((sum, value) => sum + value, 0)).toBe(100);
  });

  it('includes TOS topics in the AI context', () => {
    expect(boardContextForSubject('Counseling and Psychotherapy')).toContain('Microskills');
    expect(boardContextForSubject('Labor & Employment Law')).toContain('Night shift differential');
  });

  it('adds a custom TOS to the AI context for another course', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
      removeItem: (key: string) => store.delete(key),
    });
    addCustomCoverage({
      course: 'Criminologist Licensure Exam',
      subject: 'Criminal Law',
      exam: '2025 TOS',
      link: 'https://drive.google.com/example',
      notes: '30% Criminal Law, 20% Procedure, 20% Evidence.',
    });
    const context = boardContextForSubject('Criminal Law');
    expect(context).toContain('Criminologist Licensure Exam');
    expect(context).toContain('30% Criminal Law');
    expect(context).toContain('https://drive.google.com/example');
  });

  it('does not leak a blank-subject custom TOS into another subject', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
      removeItem: (key: string) => store.delete(key),
    });
    addCustomCoverage({
      course: 'Psychology',
      subject: '',
      exam: 'BLEPP TOS',
      link: '',
      notes: 'Psychological Assessment is 30% of the exam.',
    });
    expect(boardContextForSubject('English')).not.toContain('Psychological Assessment');
  });

  it('reads the common YouTube URL forms', () => {
    expect(youtubeVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(youtubeVideoId('https://youtu.be/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(youtubeVideoId('https://www.youtube.com/shorts/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(youtubeVideoId('not a link')).toBe('');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });
});
