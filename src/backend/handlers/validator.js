/**
 * Workflow validator: the "Done" gate (W-10).
 * Blocks the transition when an agent worked on the ticket and its work is
 * not verified, unless a person recorded a decision. It reads Jira live
 * rather than trusting saved records alone:
 *   - no receipt yet: looks for agent sessions in the ticket history, so a
 *     session that changed nothing can't slip through before it is checked;
 *   - a "Verified" receipt: compares the ticket now with what was verified,
 *     so an edit made seconds ago counts even before Jira's event arrives.
 * Fails closed: if Claimcheck can't read its records or Jira, Done is blocked
 * with a clear message.
 */
import { store } from '../services/store.js';
import { readSessions } from '../services/sessions.js';
import { loadIssueState } from '../services/issueState.js';
import { gateDecision, GATE_ERROR_MESSAGE, VERDICT, fingerprintOf, fingerprintChanges } from '../core/receipt.js';
import { noteGateRan } from '../services/gateWatch.js';

const FIELD_NAMES = { description: 'description', labels: 'labels', priority: 'priority', attachments: 'attachments', links: 'links', status: 'status', fields: 'fields named in the criteria', comments: 'agent comments the check relied on', dev: 'pull request or build status' };

const usesDev = (receipt) => (receipt.criteria || []).some((c) => ['pr_merged', 'build_passing'].includes(c.check?.type) || (c.check?.parts || []).some((p) => ['pr_merged', 'build_passing'].includes(p.type)));

export async function liveGateInput(issueKey, receipt, { ignoreStatus = false } = {}) {
  const { sessions, unreadable, incomplete } = await readSessions(issueKey);
  const latest = sessions[sessions.length - 1];
  const base = { unreadable: unreadable > 0, incomplete: Boolean(incomplete) };
  if (!receipt) {
    return { ...base, agentSeen: sessions.length > 0, agentRunning: sessions.some((s) => !s.endedAt) };
  }
  const live = { ...base };
  // A person allowed Done on what they saw; anything changed since is not covered.
  if (receipt.override?.fingerprint) {
    const { state } = await loadIssueState(issueKey, { dev: usesDev(receipt) });
    const then = ignoreStatus ? { ...receipt.override.fingerprint, status: null } : receipt.override.fingerprint;
    live.changedAfterOverride = fingerprintChanges(then, fingerprintOf(state, receipt.criteria || [], { commentIds: receipt.evidenceComments || [] })).map((k) => FIELD_NAMES[k] || k);
  }
  // An agent started again after this check: its new work is not covered by the receipt.
  if (isNewerSession(latest, receipt)) live.newSession = { running: !latest.endedAt };
  // Sessions can overlap: any session still running, or one that ended after this check and
  // isn't the one it covered, is work the receipt doesn't cover.
  const checkedId = receipt.agent?.sessionId;
  const ms = (x) => new Date(x).getTime();
  const checkedAt = ms(receipt.agent?.coveredUntil || receipt.checkedAt || 0);
  if (!live.newSession && sessions.some((s) => !s.endedAt)) live.newSession = { running: true };
  if (!live.newSession && sessions.some((s) => s.endedAt && s.sessionId !== checkedId && ms(s.endedAt) > checkedAt)) live.newSession = { running: false };
  if (receipt.verdict === VERDICT.VERIFIED && !receipt.override && receipt.fingerprint) {
    const { state } = await loadIssueState(issueKey, { dev: usesDev(receipt) });
    const then = ignoreStatus ? { ...receipt.fingerprint, status: null } : receipt.fingerprint;
    const criteria = [...(receipt.criteria || []), ...(then.status ? [{ check: { type: 'status' } }] : [])];
    live.changed = fingerprintChanges(then, fingerprintOf(state, criteria, { commentIds: receipt.evidenceComments || [] })).map((k) => FIELD_NAMES[k] || k);
  }
  return live;
}

/** True when the newest agent session on the ticket is not the one the receipt checked. */
export function isNewerSession(latest, receipt) {
  if (!latest) return false;
  const checked = receipt.agent?.sessionId;
  if (checked) {
    if (latest.sessionId === checked) return false;
    // An overlapping session that ended before the check was covered by it.
    const covered = receipt.agent?.coveredUntil;
    return !(covered && latest.endedAt && new Date(latest.endedAt).getTime() <= new Date(covered).getTime());
  }
  // A receipt from an agent with its own account or a person: only a session started after it counts.
  return Boolean(latest.startedAt && receipt.checkedAt && new Date(latest.startedAt).getTime() > new Date(receipt.checkedAt).getTime());
}

export async function validateDone(args) {
  const issueKey = args?.issue?.key;
  // Fails closed: without the ticket, Claimcheck can't check anything.
  if (!issueKey) return { result: false, errorMessage: GATE_ERROR_MESSAGE };
  await noteGateRan(issueKey);
  try {
    const receipt = await store.getReceipt(issueKey);
    const decision = gateDecision(receipt, await liveGateInput(issueKey, receipt));
    return decision.allow ? { result: true } : { result: false, errorMessage: decision.message };
  } catch (error) {
    console.error('[claimcheck] validator error', error);
    return { result: false, errorMessage: GATE_ERROR_MESSAGE };
  }
}
