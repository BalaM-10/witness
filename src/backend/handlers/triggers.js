/**
 * Jira event handlers.
 *   created   -> record the ticket's "before" picture (baseline)
 *   assigned  -> an agent with its own account picked up a ticket: start watching
 *   updated   -> an edit made inside a Jira agent session: check the agent's work;
 *                a person's own edit: refresh the baseline;
 *                the ticket entered a "Verify" status, or the agent moved it to Done
 *   commented -> the agent says "done": verify, and send back if needed
 *
 * Jira agent sessions ("Start work" with a Rovo agent) edit the ticket as the
 * person who started them, and Jira sends no event for the session itself.
 * Claimcheck reads the session markers in the ticket's change history to tell
 * the agent's edits from the person's.
 */
import { jira } from '../services/jira.js';
import { store } from '../services/store.js';
import { startJob, verifyJob, sendBackToAgent, getAppAccountId, refreshBaseline, isOpen } from '../services/jobs.js';
import { isCompletionClaim } from '../core/claim.js';
import { VERDICT, IDENTITY, markStale } from '../core/receipt.js';
import { docText, docFromBlocks, paragraph, text } from '../core/adf.js';
import { sessionAt } from '../core/agentSession.js';
import { sessionsOf, jobForSession, checkEndedSessions } from '../services/sessions.js';
import { checkClosedWithoutVerification } from '../services/gateWatch.js';
import { liveGateInput } from './validator.js';

const log = (...args) => console.log('[claimcheck]', ...args);

/** True when the account is an AI agent (an app account), or listed in settings. */
async function isAgentAccount(accountId) {
  if (!accountId) return false;
  const settings = await store.getSettings();
  if ((settings.extraAgentIds || []).includes(accountId)) return true;
  if (accountId === (await getAppAccountId())) return false;
  const user = await jira.getUser(accountId).catch(() => null);
  return user?.accountType === 'app' ? user : false;
}

function changed(event, field) {
  return (event.changelog?.items || []).find((i) => i.field === field || i.fieldId === field);
}

export async function onCreated(event) {
  const issueKey = event.issue?.key;
  if (issueKey) await refreshBaseline(issueKey).catch((e) => log(`${issueKey}: baseline skipped: ${e.message}`));
}

export async function onAssigned(event) {
  const issueKey = event.issue?.key;
  const assigneeId = changed(event, 'assignee')?.to || event.issue?.fields?.assignee?.accountId;
  if (!issueKey || !assigneeId) return;

  const agent = await isAgentAccount(assigneeId);
  if (!agent) return;

  const existing = await store.getJob(issueKey);
  if (isOpen(existing) && existing.agentIds.includes(assigneeId)) {
    log(`${issueKey}: already watching ${assigneeId}`);
    return;
  }
  const name = agent.displayName || event.issue?.fields?.assignee?.displayName || 'AI agent';
  await startJob(issueKey, { id: assigneeId, name, kind: 'agent' }, { identity: IDENTITY.OWN_ACCOUNT });
  log(`${issueKey}: started watching ${name}`);
}

/**
 * If the change at `atMs` by `personId` happened inside a Jira agent session,
 * returns the job for that session, starting one from the baseline if needed.
 */
async function sessionJob(issueKey, personId, atMs) {
  const sessions = await sessionsOf(issueKey);
  const session = sessionAt(sessions, atMs, personId);
  if (!session) return null;
  return jobForSession(issueKey, session, personId);
}

/** Time of the actor's latest change in the ticket history (ignores session markers). */
async function latestChangeAt(issueKey, actorId) {
  const entries = await jira.getRecentChangelog(issueKey, 20).catch(() => []);
  const mine = entries.filter((e) => e.author?.accountId === actorId && (e.items || []).some((i) => i.field !== 'AgentSession'));
  return mine.length ? Date.parse(mine[mine.length - 1].created) : Date.now();
}

export async function onUpdated(event) {
  const issueKey = event.issue?.key;
  const actorId = event.atlassianId;
  if (!issueKey || !actorId) return;

  const fields = (event.changelog?.items || []).map((i) => i.field || i.fieldId);
  log(`${issueKey}: updated by ${actorId}, fields: ${fields.join(', ') || 'none'}`);

  // 0. A ticket reached Done although the gate would have blocked it: the gate
  //    is not on for this workflow. Say so on the ticket and the project page.
  if (changed(event, 'status') && event.issue?.fields?.status?.statusCategory?.key === 'done') {
    await checkClosedWithoutVerification(issueKey, liveGateInput)
      .catch((e) => log(`${issueKey}: closed-ticket check skipped: ${e.message}`));
  }

  // 1. An edit made inside a Jira agent session is the agent's work: check it.
  const inSession = await sessionJob(issueKey, actorId, await latestChangeAt(issueKey, actorId));
  if (inSession) {
    const receipt = await verifyJob(issueKey, { source: 'agent-session' });
    log(`${issueKey}: checked agent session work, verdict ${receipt?.verdict}`);
    // Jira often marks the session complete right after the last edit.
    await checkEndedSessions(issueKey, { onFailed: maybeSendBack }).catch((e) => log(`${issueKey}: end check skipped: ${e.message}`));
    return;
  }

  const job = await store.getJob(issueKey);

  // 2. Moving into a "Verify" status checks the work, whoever moved it.
  const status = changed(event, 'status');
  const newStatus = typeof status?.toString === 'string' ? status.toString : event.issue?.fields?.status?.name;
  if (job && status && (await isVerifyStatus(newStatus))) {
    const receipt = await verifyJob(issueKey, { source: 'verify-status' });
    log(`${issueKey}: entered ${newStatus}, verdict ${receipt?.verdict}`);
    await maybeSendBack(issueKey, receipt, job);
    return;
  }

  // 3. A person's own edit outside any agent work becomes the new baseline,
  //    and an earlier "Verified" no longer describes the ticket.
  if (!isOpen(job) || !job.agentIds.includes(actorId)) {
    if (!isOpen(job)) {
      await refreshBaseline(issueKey).catch(() => {});
      const stale = markStale(await store.getReceipt(issueKey), fields, new Date().toISOString());
      if (stale) {
        await store.saveReceipt(stale);
        log(`${issueKey}: verified receipt out of date after edit to ${stale.stale.fields.join(', ')}`);
      }
    }
    return;
  }

  // 4. The agent (own account) moved the ticket to Done, or kept working after a send-back.
  const toDone = status && event.issue?.fields?.status?.statusCategory?.key === 'done';
  if (!toDone && job.status !== 'sent_back') return;
  const receipt = await verifyJob(issueKey, {
    claimText: toDone ? 'Moved the ticket to Done.' : undefined,
    source: toDone ? 'agent-transition' : 'agent-update',
  });
  log(`${issueKey}: re-checked after agent update, verdict ${receipt?.verdict}`);
  if (toDone) await maybeSendBack(issueKey, receipt, job);
}

export async function onCommented(event) {
  const issueKey = event.issue?.key;
  const authorId = event.comment?.author?.accountId || event.atlassianId;
  if (!issueKey || !authorId) return;
  log(`${issueKey}: comment by ${authorId}`);

  const createdAt = Date.parse(event.comment?.created || '') || Date.now();
  const job = (await sessionJob(issueKey, authorId, createdAt)) || (await store.getJob(issueKey));
  if (!job || !job.agentIds.includes(authorId)) return;

  const commentText = typeof event.comment?.body === 'string' ? event.comment.body : docText(event.comment?.body);
  if (!isCompletionClaim(commentText)) return;

  const receipt = await verifyJob(issueKey, { claimText: commentText, source: 'agent-comment' });
  log(`${issueKey}: agent claimed done, verdict ${receipt?.verdict}`);
  await maybeSendBack(issueKey, receipt, job);
}

/** Statuses that mean "check the work now" (settings, e.g. Verify or In Review). */
async function isVerifyStatus(name) {
  if (!name) return false;
  const { verifyStatuses = [] } = await store.getSettings();
  return verifyStatuses.some((s) => s.trim().toLowerCase() === String(name).trim().toLowerCase());
}

/**
 * Automatic send-back. Agents with their own account are mentioned by the app.
 * Rovo agents started with "Start work" only answer people, so for them
 * Claimcheck asks a person (in a comment) to click Send back instead of
 * pretending the app's mention reached the agent.
 */
export async function maybeSendBack(issueKey, receipt, staleJob) {
  // verifyJob has saved a newer copy of the job; work from that one.
  const job = (await store.getJob(issueKey)) || staleJob;
  if (!receipt || receipt.verdict !== VERDICT.FAILED || job.agent.kind === 'test') return;
  const settings = await store.getSettings();
  if (!settings.autoCorrect || job.attempt >= settings.maxAttempts) return;
  if (job.identity === IDENTITY.AGENT_SESSION) {
    // Never ask for a send-back while the agent is still mid-session (it may be asking a question).
    const latest = (await sessionsOf(issueKey)).at(-1);
    if (latest && !latest.endedAt) return;
    if (!(await store.claimOnce(`asked:${issueKey}:${job.jobId}:${job.attempt}`))) return;
    await jira.addComment(issueKey, docFromBlocks([
      paragraph(text(`The agent's work is not verified yet (${receipt.counts.verified} of ${receipt.counts.total} criteria). Rovo agents only respond to people, so open the Claimcheck panel on this ticket and click "Send back to agent".`)),
    ])).catch((e) => log(`${issueKey}: note skipped: ${e.message}`));
    job.history.push({ at: new Date().toISOString(), event: 'asked_person', attempt: job.attempt });
    await store.saveJob(job);
    log(`${issueKey}: asked a person to send the work back`);
    return;
  }
  await sendBackToAgent(issueKey).catch((e) => log(`${issueKey}: send-back skipped: ${e.message}`));
}
