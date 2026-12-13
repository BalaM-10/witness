/**
 * Rovo actions (also exposed to outside agents through the MCP server).
 *   verify-work            an agent asks "check my work" before saying done (read-only)
 *   get-receipt            read the latest saved receipt for a ticket (read-only)
 *   test-agent-submit-work the built-in test agent does its (imperfect) work
 */
import { jira } from '../services/jira.js';
import { checkWork, getReceiptWithTally, isOpen } from '../services/jobs.js';
import { store } from '../services/store.js';
import { runTestAgent } from '../services/testAgent.js';
import { receiptSummary } from '../core/summary.js';

function issueKeyFrom(payload = {}, context = {}) {
  const raw = payload.issueKey || payload.context?.jira?.issueKey || context?.jira?.issueKey;
  return raw ? String(raw).trim().toUpperCase() : null;
}

/** Only answer about tickets the caller can see. Fails closed. */
async function callerCanSee(issueKey) {
  try {
    return await jira.userCanView(issueKey);
  } catch (error) {
    console.warn(`[witness] permission check failed for ${issueKey}: ${error.message}`);
    return false;
  }
}

const NO_ACCESS = (key) => `I can't check ${key}: either it doesn't exist or you don't have permission to see it.`;

export async function verifyWork(payload, context) {
  const issueKey = issueKeyFrom(payload, context);
  if (!issueKey) return 'Tell me which ticket to check, for example "check my work on KAN-12".';
  if (!(await callerCanSee(issueKey))) return NO_ACCESS(issueKey);
  // Logged so a later "I verified it" can be matched to a check that really ran.
  try {
    await store.noteVerifyCall(issueKey, { at: new Date().toISOString(), agent: String(payload.agentName || '').slice(0, 80) || null });
  } catch (error) {
    console.warn(`[witness] could not log the Verify work call on ${issueKey}: ${error.message}`);
  }
  const receipt = await checkWork(issueKey, { claimText: payload.summary, agentName: payload.agentName });
  return receiptSummary(receipt);
}

export async function getReceipt(payload, context) {
  const issueKey = issueKeyFrom(payload, context);
  if (!issueKey) return 'Tell me which ticket, for example "show the Claimcheck receipt for KAN-12".';
  if (!(await callerCanSee(issueKey))) return NO_ACCESS(issueKey);
  return receiptSummary(await getReceiptWithTally(issueKey));
}

/** Only people who can edit the ticket may have the test agent change it. Fails closed. */
async function callerCanEdit(issueKey) {
  try {
    return await jira.userCanEdit(issueKey);
  } catch (error) {
    console.warn(`[witness] edit permission check failed for ${issueKey}: ${error.message}`);
    return false;
  }
}

export async function testAgentSubmitWork(payload, context) {
  const issueKey = issueKeyFrom(payload, context);
  if (!issueKey) return 'Tell me which ticket to work on.';
  if (!(await callerCanEdit(issueKey))) return `I can't work on ${issueKey}: you need permission to edit it.`;
  // Never replace a real agent's work that is still being checked.
  const job = await store.getJob(issueKey);
  if (isOpen(job) && job.agent?.kind !== 'test') {
    return `I won't work on ${issueKey}: ${job.agent?.name || 'another agent'}'s work on it is still being checked. Use a sample ticket instead.`;
  }
  const receipt = await runTestAgent(issueKey);
  return `I finished my work on ${issueKey}. Claimcheck says:\n${receiptSummary(receipt)}`;
}
