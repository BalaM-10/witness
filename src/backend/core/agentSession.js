/**
 * Jira records each agent session in the ticket's change history as an
 * "AgentSession" item whose value is JSON, for example:
 *   { eventType: 'STARTED' | 'COMPLETED' | ..., sessionId, agentAccountId,
 *     authorAccountId, invocationType, agentAri, startTime, occurredAt }
 * Edits the agent makes during the session are credited to the person who
 * started it (authorAccountId), so this marker is how Claimcheck knows an agent
 * is at work and when it has finished.
 */
export function agentSessionFrom(changelogItems = []) {
  const item = changelogItems.find((i) => i.field === 'AgentSession');
  if (!item?.to) return null;
  try {
    const data = JSON.parse(item.to);
    if (!data.sessionId || !data.eventType) return null;
    return {
      eventType: String(data.eventType).toUpperCase(),
      sessionId: data.sessionId,
      agentAccountId: data.agentAccountId || null,
      personAccountId: data.authorAccountId || null,
      invocationType: data.invocationType || null,
      agentAri: data.agentAri || null,
    };
  } catch {
    return null;
  }
}

/**
 * How many agent-session entries Claimcheck found but could not read. Jira does
 * not document this entry, so if its format changes Claimcheck says so instead
 * of quietly treating the agent's edits as the person's.
 */
export function unreadableSessionMarkers(entries = []) {
  let n = 0;
  for (const entry of entries) {
    if ((entry.items || []).some((i) => i.field === 'AgentSession') && !agentSessionFrom(entry.items)) n += 1;
  }
  return n;
}

export const SESSION_FINISHED = new Set(['COMPLETED', 'FAILED', 'CANCELED', 'CANCELLED', 'REJECTED']);

const GRACE_MS = 2 * 60 * 1000;

/** All agent sessions recorded in a ticket's change history, oldest first. */
export function sessionsFromChangelog(entries = []) {
  const byId = new Map();
  for (const entry of entries) {
    const marker = agentSessionFrom(entry.items);
    if (!marker) continue;
    const at = Date.parse(entry.created);
    const session = byId.get(marker.sessionId) || {
      sessionId: marker.sessionId,
      agentAccountId: marker.agentAccountId,
      personAccountId: marker.personAccountId,
      startedAt: null,
      endedAt: null,
      endedAs: null,
    };
    if (marker.eventType === 'STARTED') session.startedAt = at;
    if (SESSION_FINISHED.has(marker.eventType)) {
      session.endedAt = at;
      session.endedAs = marker.eventType;
    }
    byId.set(marker.sessionId, session);
  }
  return [...byId.values()].filter((s) => s.startedAt).sort((a, b) => a.startedAt - b.startedAt);
}

/**
 * The session a change at `atMs` by `personId` belongs to, if any. A short
 * grace period covers edits Jira records just after the session is marked
 * complete.
 */
export function sessionAt(sessions, atMs, personId) {
  const hits = sessions.filter((s) => (!personId || !s.personAccountId || s.personAccountId === personId)
    && atMs >= s.startedAt - 1000
    && (s.endedAt === null || atMs <= s.endedAt + GRACE_MS));
  return hits.length ? hits[hits.length - 1] : null;
}

/**
 * What Jira's end-of-session entry says, as the agent's claim. Jira marks a
 * session "complete" even when the agent paused or changed nothing, which is
 * exactly the claim Claimcheck checks.
 */
export function sessionEndClaim(session) {
  if (!session?.endedAs) return null;
  return session.endedAs === 'COMPLETED'
    ? 'Jira marked the agent session as complete.'
    : `Jira marked the agent session as ${session.endedAs.toLowerCase()}; the agent did not report it complete.`;
}
