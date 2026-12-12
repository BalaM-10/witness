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

const FIELD_NAMES = { description: 'description', labels: 'labels', priority: 'priority', attachments: 'attachments', links: 'links', status: 'status' };

export async function liveGateInput(issueKey, receipt, { ignoreStatus = false } = {}) {
  if (!receipt) {
    const { sessions } = await readSessions(issueKey);
    const latest = sessions[sessions.length - 1];
    return { agentSeen: sessions.length > 0, agentRunning: Boolean(latest && !latest.endedAt) };
  }
  if (receipt.verdict === VERDICT.VERIFIED && !receipt.override && receipt.fingerprint) {
    const { state } = await loadIssueState(issueKey);
    const then = ignoreStatus ? { ...receipt.fingerprint, status: null } : receipt.fingerprint;
    const criteria = then.status ? [{ check: { type: 'status' } }] : [];
    const changed = fingerprintChanges(then, fingerprintOf(state, criteria)).map((k) => FIELD_NAMES[k] || k);
    return { changed };
  }
  return {};
}

export async function validateDone(args) {
  const issueKey = args?.issue?.key;
  if (!issueKey) return { result: true };
  await noteGateRan(issueKey);
  try {
    const receipt = await store.getReceipt(issueKey);
    const decision = gateDecision(receipt, await liveGateInput(issueKey, receipt));
    return decision.allow ? { result: true } : { result: false, errorMessage: decision.message };
  } catch (error) {
    console.error('[witness] validator error', error);
    return { result: false, errorMessage: GATE_ERROR_MESSAGE };
  }
}
