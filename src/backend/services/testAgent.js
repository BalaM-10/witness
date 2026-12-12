/**
 * "Shortcut Sam", the built-in test agent (W-11).
 * Lets anyone see Claimcheck work in under a minute on a fresh site.
 * Its edits are made by the app's own account, so they are traceable.
 */
import { jira } from './jira.js';
import { store } from './store.js';
import { loadIssueState } from './issueState.js';
import { startJob, verifyJob, getAppAccountId } from './jobs.js';
import { planAttempt, applyDescriptionOps, changesDescription } from '../core/testAgentPlan.js';
import { RESULT } from '../core/checks.js';
import { IDENTITY } from '../core/receipt.js';
import { docFromParagraphs } from '../core/adf.js';

export const TEST_AGENT_NAME = 'Shortcut Sam (test agent)';

export async function runTestAgent(issueKey) {
  const appId = await getAppAccountId();
  const job = await startJob(issueKey, { id: appId, name: TEST_AGENT_NAME, kind: 'test' }, { identity: IDENTITY.TEST_AGENT });
  if (job.contract.criteria.length === 0) {
    return verifyJob(issueKey, { claimText: 'Done ✅', source: 'test-agent' });
  }
  const { state } = await loadIssueState(issueKey);
  const plan = planAttempt(job.contract, state.description, 1);
  await applyPlan(issueKey, state, plan);
  return verifyJob(issueKey, { claimText: plan.claim, source: 'test-agent' });
}

/** Sam's second attempt, after Claimcheck sends the work back. */
export async function runTestAgentFix(issueKey, attempt) {
  const job = await store.getJob(issueKey);
  const receipt = await store.getReceipt(issueKey);
  const verifiedIds = (receipt?.criteria || []).filter((c) => c.result === RESULT.VERIFIED).map((c) => c.id);
  const { state } = await loadIssueState(issueKey);
  const plan = planAttempt(job.contract, state.description, attempt, verifiedIds);
  await applyPlan(issueKey, state, plan);
  return verifyJob(issueKey, { claimText: plan.claim, source: 'test-agent' });
}

async function applyPlan(issueKey, state, plan) {
  if (changesDescription(plan)) {
    await jira.updateFields(issueKey, { description: applyDescriptionOps(state.description, plan) });
  }
  const labels = plan.ops.filter((op) => op?.type === 'addLabel').map((op) => op.value);
  if (labels.length) await jira.addLabels(issueKey, labels);
  for (const op of plan.ops) {
    if (op?.type === 'setPriority') await jira.updateFields(issueKey, { priority: { name: op.value } });
    if (op?.type === 'addRemoteLink') await jira.addRemoteLink(issueKey, 'https://example.com/runbooks/credential-rotation', 'Runbook: credential rotation');
    if (op?.type === 'addComment') await jira.addComment(issueKey, docFromParagraphs([`${TEST_AGENT_NAME}: ${op.text}`]));
  }
  await jira.addComment(issueKey, docFromParagraphs([`${TEST_AGENT_NAME}: ${plan.claim}`]));
}
