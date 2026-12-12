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
 * Witness reads the session markers in the ticket's change history to tell
 * the agent's edits from the person's.
 */
import { jira } from '../services/jira.js';
import { store } from '../services/store.js';
import { startJob, verifyJob, sendBackToAgent, getAppAccountId, refreshBaseline, isOpen } from '../services/jobs.js';
import { isCompletionClaim } from '../core/claim.js';
import { VERDICT, IDENTITY, markStale } from '../core/receipt.js';
import { docText, docFromBlocks, paragraph, text } from '../core/adf.js';
import { sessionsFromChangelog, sessionAt } from '../core/agentSession.js';

const log = (...args) => console.log('[witness]', ...args);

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
  const entries = await jira.getRecentChangelog(issueKey, 100).catch(() => []);
  const session = sessionAt(sessionsFromChangelog(entries), atMs, personId);
  if (!session) return null;

  const existing = await store.getJob(issueKey);
  if (existing?.agent?.sessionId === session.sessionId) return existing;
  if (isOpen(existing) && session.agentAccountId && existing.agent.id === session.agentAccountId) {
    // The same agent picked the work up again (e.g. after a send-back): same check, next attempt.
    existing.agent.sessionId = session.sessionId;
    existing.status = 'working';
    existing.history.push({ at: new Date().toISOString(), event: 'resumed', session: session.sessionId });
    await store.saveJob(existing);
    log(`${issueKey}: agent resumed in session ${session.sessionId}, attempt ${existing.attempt}`);
    return existing;
  }

  const user = session.agentAccountId ? await jira.getUser(session.agentAccountId).catch(() => null) : null;
  const name = user?.displayName || 'AI agent';
  const baseline = await store.getBaseline(issueKey);
  const job = await startJob(
    issueKey,
    { id: session.agentAccountId || personId, name, kind: 'agent', sessionId: session.sessionId, actsAs: session.personAccountId || personId },
    {
      identity: IDENTITY.AGENT_SESSION,
      startedAt: new Date(session.startedAt).toISOString(),
      baseline: baseline?.snapshot,
      note: baseline
        ? 'Jira credits this agent\'s edits to the person who started it. Witness treats changes made during the session as the agent\'s.'
        : 'Witness had no earlier picture of this ticket, so changes made before it noticed the agent were not observed.',
    },
  );
  log(`${issueKey}: agent session ${session.sessionId} by ${name} (baseline ${baseline ? 'found' : 'missing'})`);
  return job;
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

  // 1. An edit made inside a Jira agent session is the agent's work: check it.
  const inSession = await sessionJob(issueKey, actorId, await latestChangeAt(issueKey, actorId));
  if (inSession) {
    const receipt = await verifyJob(issueKey, { source: 'agent-session' });
    log(`${issueKey}: checked agent session work, verdict ${receipt?.verdict}`);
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
 * Witness asks a person (in a comment) to click Send back instead of
 * pretending the app's mention reached the agent.
 */
async function maybeSendBack(issueKey, receipt, staleJob) {
  // verifyJob has saved a newer copy of the job; work from that one.
  const job = (await store.getJob(issueKey)) || staleJob;
  if (!receipt || receipt.verdict !== VERDICT.FAILED || job.agent.kind === 'test') return;
  const settings = await store.getSettings();
  if (!settings.autoCorrect || job.attempt >= settings.maxAttempts) return;
  if (job.identity === IDENTITY.AGENT_SESSION) {
    if (job.history.some((h) => h.event === 'asked_person' && h.attempt === job.attempt)) return;
    await jira.addComment(issueKey, docFromBlocks([
      paragraph(text(`Witness: the agent's work is not verified (${receipt.counts.verified} of ${receipt.counts.total} criteria). Rovo agents only respond to people, so open the Witness panel on this ticket and click "Send back to agent".`)),
    ])).catch((e) => log(`${issueKey}: note skipped: ${e.message}`));
    job.history.push({ at: new Date().toISOString(), event: 'asked_person', attempt: job.attempt });
    await store.saveJob(job);
    log(`${issueKey}: asked a person to send the work back`);
    return;
  }
  await sendBackToAgent(issueKey).catch((e) => log(`${issueKey}: send-back skipped: ${e.message}`));
}
