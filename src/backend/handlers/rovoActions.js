/**
 * Rovo actions (also exposed to outside agents through the MCP server).
 *   verify-work            an agent asks "check my work" before saying done
 *   get-receipt            read the latest receipt for a ticket
 *   test-agent-submit-work the built-in test agent does its (imperfect) work
 */
import { store } from '../services/store.js';
import { startJob, verifyJob, getReceiptWithTally } from '../services/jobs.js';
import { runTestAgent } from '../services/testAgent.js';
import { receiptSummary } from '../core/summary.js';
import { IDENTITY } from '../core/receipt.js';

function issueKeyFrom(payload = {}, context = {}) {
  const raw = payload.issueKey || payload.context?.jira?.issueKey || context?.jira?.issueKey;
  return raw ? String(raw).trim().toUpperCase() : null;
}

function accountFrom(payload = {}, context = {}) {
  return payload.context?.accountId || context?.accountId || payload.accountId || null;
}

export async function verifyWork(payload, context) {
  const issueKey = issueKeyFrom(payload, context);
  if (!issueKey) return 'Tell me which ticket to check, for example "check my work on KAN-12".';

  let job = await store.getJob(issueKey);
  if (!job || job.status === 'verified') {
    const accountId = accountFrom(payload, context);
    job = await startJob(
      issueKey,
      { id: accountId || 'rovo', name: payload.agentName || 'Rovo agent', kind: 'person-invoked' },
      {
        identity: IDENTITY.AS_PERSON,
        note: 'Witness started watching when the check was requested, so earlier changes were not observed.',
      },
    );
  }
  const receipt = await verifyJob(issueKey, { claimText: payload.summary || 'Done', source: 'rovo-check' });
  return receiptSummary(receipt);
}

export async function getReceipt(payload, context) {
  const issueKey = issueKeyFrom(payload, context);
  if (!issueKey) return 'Tell me which ticket, for example "show the Witness receipt for KAN-12".';
  return receiptSummary(await getReceiptWithTally(issueKey));
}

export async function testAgentSubmitWork(payload, context) {
  const issueKey = issueKeyFrom(payload, context);
  if (!issueKey) return 'Tell me which ticket to work on.';
  const receipt = await runTestAgent(issueKey);
  return `I finished my work on ${issueKey}. Witness says:\n${receiptSummary(receipt)}`;
}
