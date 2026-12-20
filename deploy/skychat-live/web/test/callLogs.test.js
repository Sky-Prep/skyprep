import assert from 'node:assert/strict';
import test from 'node:test';
import { callLogMatches, dedupeCallLogs } from '../src/callLogs.js';

const current = {
  callId: 'call-1',
  callerId: 'alex',
  video: true,
  startedAt: new Date('2026-12-08T10:00:00Z').getTime(),
};

test('matches a call log by its shared call id', () => {
  const message = {
    kind: 'call',
    createdAt: '2026-12-08T10:05:00Z',
    meta: { call: { callId: 'call-1', callerId: 'alex', type: 'video' } },
  };
  assert.equal(callLogMatches(message, current), true);
  assert.equal(callLogMatches(message, { ...current, callId: 'call-2' }), false);
});

test('matches an older call log without a call id by caller, type, and time', () => {
  const message = {
    kind: 'call',
    createdAt: '2026-12-08T10:05:00Z',
    meta: { call: { callerId: 'alex', type: 'video', status: 'completed' } },
  };
  assert.equal(callLogMatches(message, current), true);
  assert.equal(callLogMatches(message, { ...current, callerId: 'sam' }), false);
  assert.equal(callLogMatches(message, { ...current, video: false }), false);
  assert.equal(callLogMatches(message, { ...current, startedAt: new Date('2026-12-08T10:06:00Z').getTime() }), false);
});

test('keeps one entry for each call id and leaves other messages alone', () => {
  const messages = [
    { id: 'm1', kind: 'text', body: 'hello' },
    { id: 'm2', kind: 'call', meta: { call: { callId: 'call-1' } } },
    { id: 'm3', kind: 'call', meta: { call: { callId: 'call-1' } } },
    { id: 'm4', kind: 'call', meta: { call: { callId: 'call-2' } } },
    { id: 'm5', kind: 'call', meta: {} },
  ];
  assert.deepEqual(dedupeCallLogs(messages).map((message) => message.id), ['m1', 'm2', 'm4', 'm5']);
});
