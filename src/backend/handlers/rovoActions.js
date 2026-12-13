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
import { forViewer } from '../services/provenance.js';
import { readContract, applyRuleEdits, criterionKey, tagCheck } from '../core/contract.js';
import { describeCheck, RULE_HELP } from '../core/describe.js';
import { wantsSuggestion, weakRule, isBehaviour, BEHAVIOUR_HINT } from '../core/suggest.js';
import { loadIssueState } from '../services/issueState.js';

function issueKeyFrom(payload = {}, context = {}) {
  const raw = payload.issueKey || payload.context?.jira?.issueKey || context?.jira?.issueKey;
  return raw ? String(raw).trim().toUpperCase() : null;
}

/** Only answer about tickets the caller can see. Fails closed. */
async function callerCanSee(issueKey) {
  try {
    return await jira.userCanView(issueKey);
  } catch (error) {
    console.warn(`[claimcheck] permission check failed for ${issueKey}: ${error.message}`);
    return false;
  }
}

const NO_ACCESS = (key) => `I can't check ${key}: either it doesn't exist or you don't have permission to see it.`;

export async function verifyWork(payload, context) {
  const issueKey = issueKeyFrom(payload, context);
  if (!issueKey) return 'Tell me which ticket to check, for example "check my work on KAN-12".';
  if (!(await callerCanSee(issueKey))) return NO_ACCESS(issueKey);
  const receipt = await checkWork(issueKey, { claimText: payload.summary, agentName: payload.agentName });
  // Logged after the check ran, so a later "I verified it" can be matched to a check that really happened.
  try {
    await store.noteVerifyCall(issueKey, { at: new Date().toISOString(), by: context?.accountId || null, agent: String(payload.agentName || '').slice(0, 80) || null, verdict: receipt?.verdict || null });
  } catch (error) {
    console.warn(`[claimcheck] could not log the Verify work call on ${issueKey}: ${error.message}`);
  }
  return receiptSummary(await forViewer(receipt));
}

export async function getReceipt(payload, context) {
  const issueKey = issueKeyFrom(payload, context);
  if (!issueKey) return 'Tell me which ticket, for example "show the Claimcheck receipt for KAN-12".';
  if (!(await callerCanSee(issueKey))) return NO_ACCESS(issueKey);
  return receiptSummary(await forViewer(await getReceiptWithTally(issueKey)));
}

/** Only people who can edit the ticket may have the test agent change it. Fails closed. */
async function callerCanEdit(issueKey) {
  try {
    return await jira.userCanEdit(issueKey);
  } catch (error) {
    console.warn(`[claimcheck] edit permission check failed for ${issueKey}: ${error.message}`);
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

/** Finds the criterion a suggestion is for, by its wording (exact, then contained either way). */
export function matchCriterion(criteria, text) {
  const norm = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  const want = norm(text);
  if (!want) return null;
  return criteria.find((c) => norm(c.raw || c.text) === want)
    || criteria.find((c) => norm(c.raw || c.text).includes(want) || want.includes(norm(c.raw || c.text)))
    || null;
}

/**
 * A Rovo agent suggests a rule for a criterion Claimcheck can't check.
 * Saved as a suggestion only: it shows in the Claimcheck panel, and nothing
 * changes until a person accepts it there.
 */
export async function suggestRuleAction(payload, context) {
  const issueKey = issueKeyFrom(payload, context);
  if (!issueKey) return 'Tell me which ticket, for example "suggest rules for KAN-12".';
  if (!(await callerCanEdit(issueKey))) return `I can't suggest rules on ${issueKey}: you need permission to edit it.`;
  const tag = String(payload.rule || '').replace(/^\[?check:\s*/i, '').replace(/\]$/, '').trim().slice(0, 300);
  const check = tagCheck(tag);
  if (!tag || check.type === 'unknown' || (check.type === 'all' && check.parts.some((p) => p.type === 'unknown'))) {
    return `"${tag}" is not a rule Claimcheck understands. Use one of: ${RULE_HELP}. Separate several with ";".`;
  }
  const weak = weakRule(check);
  if (weak) return `"${tag}" is too weak to suggest: ${weak}. Nothing was suggested.`;
  const job = await store.getJob(issueKey);
  if (job?.status === 'working') return `An AI agent is working on ${issueKey} right now, so rules for it can't be suggested until its work is checked. Nothing was suggested.`;
  const { state } = await loadIssueState(issueKey);
  const contract = applyRuleEdits(readContract(state.description), await store.getRules(issueKey));
  const criterion = matchCriterion(contract.criteria, payload.criterion);
  if (!criterion) return `I couldn't find that criterion on ${issueKey}. Copy its wording from the ticket's acceptance criteria.`;
  if (isBehaviour(criterion.raw || criterion.text) && !['pr_merged', 'build_passing'].includes(check.type)) return `"${criterion.text}" describes how the product behaves. ${BEHAVIOUR_HINT} Nothing was suggested.`;
  if (!wantsSuggestion(criterion, { rule: check })) return `"${criterion.text}" already has a rule, or is worded so that only a person should decide it. Nothing was suggested.`;
  const saved = await store.getSuggestions(issueKey);
  saved[criterionKey(criterion)] = { tag, reason: String(payload.reason || '').slice(0, 300) || null, by: 'rovo', at: new Date().toISOString() };
  await store.saveSuggestions(issueKey, saved);
  return `Suggested for "${criterion.text}": ${tag} (${describeCheck(check)}) A person must accept it in the Claimcheck panel before it is used.`;
}
