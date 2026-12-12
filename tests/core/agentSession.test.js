import { describe, it, expect } from 'vitest';
import { agentSessionFrom, SESSION_FINISHED } from '../../src/backend/core/agentSession.js';

// Shape copied from a real Jira changelog entry for a Rovo agent session.
const item = (eventType) => ({
  field: 'AgentSession',
  fieldId: 'a0aca4ec',
  to: JSON.stringify({
    v: 1, eventType, sessionId: 'a0aca4ec', agentAccountId: '712020:agent',
    authorAccountId: '712020:person', invocationType: 'ISSUE_MANUAL_TRIGGER', isRovo: false,
  }),
  toString: `session a0aca4ec ${eventType.toLowerCase()}`,
});

describe('Jira agent session marker', () => {
  it('reads who the agent is and who it works as', () => {
    expect(agentSessionFrom([{ field: 'description' }, item('STARTED')])).toEqual({
      eventType: 'STARTED', sessionId: 'a0aca4ec', agentAccountId: '712020:agent',
      personAccountId: '712020:person', invocationType: 'ISSUE_MANUAL_TRIGGER', agentAri: null,
    });
  });

  it('knows when a session has finished', () => {
    expect(SESSION_FINISHED.has(agentSessionFrom([item('COMPLETED')]).eventType)).toBe(true);
    expect(SESSION_FINISHED.has(agentSessionFrom([item('STARTED')]).eventType)).toBe(false);
  });

  it('ignores anything else', () => {
    expect(agentSessionFrom([{ field: 'priority', to: '2' }])).toBeNull();
    expect(agentSessionFrom([{ field: 'AgentSession', to: 'not json' }])).toBeNull();
    expect(agentSessionFrom(undefined)).toBeNull();
  });
});

import { sessionsFromChangelog, sessionAt } from '../../src/backend/core/agentSession.js';

describe('sessions from the change history', () => {
  const entry = (eventType, at, sessionId = 's1') => ({
    created: new Date(at).toISOString(),
    items: [{ field: 'AgentSession', to: JSON.stringify({ eventType, sessionId, agentAccountId: 'agent', authorAccountId: 'person' }) }],
  });
  const t0 = Date.parse('2026-12-11T17:50:00Z');
  const sessions = sessionsFromChangelog([
    entry('STARTED', t0), { created: new Date(t0 + 5000).toISOString(), items: [{ field: 'description' }] }, entry('COMPLETED', t0 + 60000),
  ]);

  it('pairs start and end markers', () => {
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({ sessionId: 's1', agentAccountId: 'agent', personAccountId: 'person', startedAt: t0, endedAt: t0 + 60000 });
  });

  it('finds the session an edit belongs to', () => {
    expect(sessionAt(sessions, t0 + 5000, 'person')?.sessionId).toBe('s1');
    expect(sessionAt(sessions, t0 + 90000, 'person')?.sessionId).toBe('s1');
    expect(sessionAt(sessions, t0 + 10 * 60000, 'person')).toBeNull();
    expect(sessionAt(sessions, t0 + 5000, 'someone-else')).toBeNull();
    expect(sessionAt(sessions, t0 - 60000, 'person')).toBeNull();
  });
});
