/**
 * Jira agent sessions ("Start work" with a Rovo agent).
 * Jira sends apps no event when a session starts or ends, and its end-of-session
 * entry does not even change the ticket's "updated" time. Claimcheck reads the
 * session entries in the ticket history: when an edit arrives, when someone
 * opens the ticket, and in a background sweep every five minutes, so a session
 * that changed nothing is still checked.
 */
import { jira } from './jira.js';
import { store } from './store.js';
import { startJob, verifyJob, isOpen } from './jobs.js';
import { IDENTITY } from '../core/receipt.js';
import { sessionsFromChangelog, sessionEndClaim, unreadableSessionMarkers } from '../core/agentSession.js';

const log = (...args) => console.log('[claimcheck]', ...args);

export async function sessionsOf(issueKey) {
  return (await readSessions(issueKey).catch(() => ({ sessions: [] }))).sessions;
}

/** Sessions plus how many session entries could not be read. Throws if Jira can't be read. */
export async function readSessions(issueKey) {
  const entries = await jira.getRecentChangelog(issueKey);
  return { sessions: sessionsFromChangelog(entries), unreadable: unreadableSessionMarkers(entries), incomplete: Boolean(entries.incomplete) };
}

/** The job for a session: the same job, the same agent resuming, or a new job from the baseline. */
export async function jobForSession(issueKey, session, fallbackPersonId) {
  const existing = await store.getJob(issueKey);
  if (existing?.agent?.sessionId === session.sessionId) return existing;
  if (isOpen(existing) && session.agentAccountId && existing.agent.id === session.agentAccountId) {
    // The same agent picked the work up again (e.g. after a send-back): same check, next attempt.
    existing.agent.sessionId = session.sessionId;
    existing.status = 'working';
    existing.endedAt = null;
    existing.history.push({ at: new Date().toISOString(), event: 'resumed', session: session.sessionId });
    await store.saveJob(existing);
    log(`${issueKey}: agent resumed in session ${session.sessionId}, attempt ${existing.attempt}`);
    return existing;
  }
  const personId = session.personAccountId || fallbackPersonId;
  const user = session.agentAccountId ? await jira.getUser(session.agentAccountId).catch(() => null) : null;
  const name = user?.displayName || 'AI agent';
  const baseline = await store.getBaseline(issueKey);
  const job = await startJob(
    issueKey,
    { id: session.agentAccountId || personId, name, kind: 'agent', sessionId: session.sessionId, actsAs: personId },
    {
      identity: IDENTITY.AGENT_SESSION,
      startedAt: new Date(session.startedAt).toISOString(),
      baseline: baseline?.snapshot,
      note: baseline
        ? 'Jira credits this agent\'s edits to the person who started it. Claimcheck treats changes made during the session as the agent\'s.'
        : 'Claimcheck had no earlier picture of this ticket, so changes made before it noticed the agent were not observed.',
    },
  );
  log(`${issueKey}: agent session ${session.sessionId} by ${name} (baseline ${baseline ? 'found' : 'missing'})`);
  return job;
}

/**
 * Checks every session on the ticket that has ended and wasn't checked yet,
 * using Jira's end-of-session entry as the agent's claim. Returns the receipts made.
 * `onFailed(issueKey, receipt, job)` runs for work that isn't verified.
 */
export async function checkEndedSessions(issueKey, { sessions, onFailed } = {}) {
  const all = sessions || (await sessionsOf(issueKey));
  // Sessions can overlap. Wait until none is running, then check the ticket once,
  // keyed on the session that ended last: the check covers everything up to then.
  if (!all.length || all.some((x) => !x.endedAt)) return [];
  const latest = [...all].sort((a, b) => new Date(a.endedAt).getTime() - new Date(b.endedAt).getTime()).at(-1);
  // Several edit events, an open panel and the sweep can all see the same end at once.
  if (!(await store.claimOnce(`session:${issueKey}:${latest.sessionId}`))) return [];
  const job = await jobForSession(issueKey, latest);
  job.endedAt = new Date(latest.endedAt).toISOString();
  // Every session that ended by now is covered by this check, overlapping ones included.
  job.agent.coveredUntil = job.endedAt;
  await store.saveJob(job);
  const receipt = await verifyJob(issueKey, { claimText: sessionEndClaim(latest), source: 'session-end' });
  log(`${issueKey}: session ${latest.sessionId} ended (${latest.endedAs}), verdict ${receipt?.verdict}`);
  if (onFailed && receipt?.verdict === 'failed') await onFailed(issueKey, receipt, job);
  return [receipt];
}

/** Background sweep: tickets Claimcheck has a picture of from the last 30 days. */
export async function sweepSessions({ onFailed, maxTickets = 100 } = {}) {
  const since = Date.now() - 30 * 24 * 60 * 60 * 1000;
  const baselines = (await store.listByPrefix('baseline:', 2000))
    .filter((b) => Date.parse(b.value?.at || 0) >= since)
    .sort((a, b) => Date.parse(b.value.at) - Date.parse(a.value.at))
    .slice(0, maxTickets);
  let checked = 0;
  for (const b of baselines) {
    const issueKey = b.key.slice('baseline:'.length);
    try {
      checked += (await checkEndedSessions(issueKey, { onFailed })).length;
    } catch (error) {
      log(`${issueKey}: sweep skipped: ${error.message}`);
    }
  }
  return { tickets: baselines.length, checked };
}
