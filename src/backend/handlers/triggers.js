/**
 * Jira event handlers.
 *   assigned  -> an agent picked up a ticket: take the "before" snapshot
 *   commented -> the agent says "done": verify, and send back if needed
 *   updated   -> the ticket entered a "Verify" status (moved by anyone), the agent
 *                moved it to Done, or the agent kept working after a send-back
 */
import { jira } from '../services/jira.js';
import { store } from '../services/store.js';
import { startJob, verifyJob, sendBackToAgent, getAppAccountId } from '../services/jobs.js';
import { isCompletionClaim } from '../core/claim.js';
import { VERDICT, IDENTITY } from '../core/receipt.js';
import { docText } from '../core/adf.js';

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

export async function onAssigned(event) {
  const issueKey = event.issue?.key;
  const assigneeId = changed(event, 'assignee')?.to || event.issue?.fields?.assignee?.accountId;
  if (!issueKey || !assigneeId) return;

  const agent = await isAgentAccount(assigneeId);
  if (!agent) return;

  const existing = await store.getJob(issueKey);
  if (existing && existing.agentIds.includes(assigneeId) && existing.status !== 'verified') {
    log(`${issueKey}: already watching ${assigneeId}`);
    return;
  }
  const name = agent.displayName || event.issue?.fields?.assignee?.displayName || 'AI agent';
  await startJob(issueKey, { id: assigneeId, name, kind: 'agent' }, { identity: IDENTITY.OWN_ACCOUNT });
  log(`${issueKey}: started watching ${name}`);
}

export async function onCommented(event) {
  const issueKey = event.issue?.key;
  const authorId = event.comment?.author?.accountId || event.atlassianId;
  if (!issueKey || !authorId) return;

  const job = await store.getJob(issueKey);
  if (!job || !job.agentIds.includes(authorId)) return;

  const commentText = typeof event.comment?.body === 'string' ? event.comment.body : docText(event.comment?.body);
  if (!isCompletionClaim(commentText)) return;

  const receipt = await verifyJob(issueKey, { claimText: commentText, source: 'agent-comment' });
  log(`${issueKey}: agent claimed done, verdict ${receipt?.verdict}`);
  await maybeSendBack(issueKey, receipt, job);
}

export async function onUpdated(event) {
  const issueKey = event.issue?.key;
  const actorId = event.atlassianId;
  if (!issueKey || !actorId) return;

  const job = await store.getJob(issueKey);
  if (!job) return;

  const status = changed(event, 'status');
  const newStatus = typeof status?.toString === 'string' ? status.toString : event.issue?.fields?.status?.name;
  if (status && (await isVerifyStatus(newStatus))) {
    const receipt = await verifyJob(issueKey, { source: 'verify-status' });
    log(`${issueKey}: entered ${newStatus}, verdict ${receipt?.verdict}`);
    await maybeSendBack(issueKey, receipt, job);
    return;
  }
  if (!job.agentIds.includes(actorId)) return;

  const toDone = status && event.issue?.fields?.status?.statusCategory?.key === 'done';
  if (!toDone && job.status !== 'sent_back') return;

  const receipt = await verifyJob(issueKey, {
    claimText: toDone ? 'Moved the ticket to Done.' : undefined,
    source: toDone ? 'agent-transition' : 'agent-update',
  });
  log(`${issueKey}: re-checked after agent update, verdict ${receipt?.verdict}`);
  if (toDone) await maybeSendBack(issueKey, receipt, job);
}

/** Statuses that mean "check the work now" (settings, e.g. Verify or In Review). */
async function isVerifyStatus(name) {
  if (!name) return false;
  const { verifyStatuses = [] } = await store.getSettings();
  return verifyStatuses.some((s) => s.trim().toLowerCase() === String(name).trim().toLowerCase());
}

async function maybeSendBack(issueKey, receipt, job) {
  if (!receipt || receipt.verdict !== VERDICT.FAILED || job.agent.kind === 'test') return;
  const settings = await store.getSettings();
  if (!settings.autoCorrect || job.attempt >= settings.maxAttempts) return;
  await sendBackToAgent(issueKey).catch((e) => log(`${issueKey}: send-back skipped: ${e.message}`));
}
