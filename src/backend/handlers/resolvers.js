/**
 * Resolvers called by the frontend (issue panel and admin page).
 * Every action that changes a ticket checks the signed-in user can edit it.
 */
import Resolver from '@forge/resolver';
import { jira } from '../services/jira.js';
import { store } from '../services/store.js';
import { getReceiptWithTally, verifyJob, restoreDamage, sendBackToAgent, overrideGate, startJob, refreshBaseline, isOpen, setCriterionRule, confirmCriterion } from '../services/jobs.js';
import { runTestAgent, runTestAgentFix } from '../services/testAgent.js';
import { createDemoTickets, adminState } from '../services/setup.js';
import { gateDecision, needsConfirmation, IDENTITY } from '../core/receipt.js';
import { readContract, applyRuleEdits, criterionKey } from '../core/contract.js';
import { describeCheck, tagFor, RULE_HELP } from '../core/describe.js';
import { assessContract } from '../core/quality.js';
import { loadIssueState } from '../services/issueState.js';
import { buildReport } from '../core/report.js';
import { checkEndedSessions, readSessions } from '../services/sessions.js';
import { gateStatus } from '../services/gateWatch.js';
import { maybeSendBack } from './triggers.js';

const resolver = new Resolver();

const issueKeyOf = (req) => req.context?.extension?.issue?.key || req.payload?.issueKey;

async function requireEdit(req) {
  const key = issueKeyOf(req);
  if (!key) throw new Error('No ticket in context.');
  if (!(await jira.userCanEdit(key))) throw new Error('You need permission to edit this ticket.');
  return key;
}

async function requireAdmin() {
  if (!(await jira.userIsAdmin())) throw new Error('Only Jira admins can change Claimcheck settings.');
}

function safe(fn) {
  return async (req) => {
    try {
      return { ok: true, data: await fn(req) };
    } catch (error) {
      console.error('[witness]', error);
      return { ok: false, error: error.message || 'Something went wrong.' };
    }
  };
}

async function panelView(key, receipt, { unreadable = 0 } = {}) {
  const current = receipt || (await getReceiptWithTally(key));
  const detection = unreadable > 0
    ? `Jira's record of ${unreadable === 1 ? 'an agent session' : `${unreadable} agent sessions`} on this ticket is in a format Claimcheck can't read. Edits made in those sessions may be credited to the person who started them, so check this ticket by hand.`
    : null;
  if (current) {
    return { receipt: { ...current, criteria: (current.criteria || []).map(withReading) }, gate: gateDecision(current), confirm: needsConfirmation(current), detection, ruleHelp: RULE_HELP };
  }
  const { state } = await loadIssueState(key);
  const contract = applyRuleEdits(readContract(state.description), await store.getRules(key));
  return { receipt: null, contract: { ...contract, criteria: contract.criteria.map(withReading) }, quality: assessContract(contract), gate: gateDecision(null), detection, ruleHelp: RULE_HELP };
}

/** Adds how Claimcheck read the criterion, the rule as editable text, and its key. */
function withReading(c) {
  return { ...c, key: criterionKey(c), reading: describeCheck(c.check), tag: tagFor(c.check) };
}

resolver.define('getPanel', safe(async (req) => {
  const key = issueKeyOf(req);
  const job = await store.getJob(key);
  if (!isOpen(job) && !(await store.getBaseline(key))) await refreshBaseline(key).catch(() => {});
  // Jira sends no event when an agent session ends, so look when someone opens the ticket.
  let unreadable = 0;
  try {
    const read = await readSessions(key);
    unreadable = read.unreadable;
    await checkEndedSessions(key, { sessions: read.sessions, onFailed: maybeSendBack });
  } catch (e) {
    console.warn('[witness] session check skipped', e.message);
  }
  return panelView(key, null, { unreadable });
}));

resolver.define('setRule', safe(async (req) => {
  const key = await requireEdit(req);
  const { criterionKey: ck, tag } = req.payload || {};
  if (!ck) throw new Error('No criterion given.');
  const by = req.context?.accountId || null;
  const receipt = await setCriterionRule(key, ck, String(tag || '').slice(0, 300), by);
  return panelView(key, receipt ? await getReceiptWithTally(key) : null);
}));

resolver.define('confirmCriterion', safe(async (req) => {
  const key = await requireEdit(req);
  const { criterionKey: ck, ok, note } = req.payload || {};
  if (!ck) throw new Error('No criterion given.');
  await confirmCriterion(key, ck, ok === null ? null : Boolean(ok), req.context?.accountId || null, note);
  return panelView(key, await getReceiptWithTally(key));
}));

resolver.define('recheck', safe(async (req) => {
  const key = await requireEdit(req);
  return panelView(key, await verifyJob(key, { source: 'manual' }));
}));

resolver.define('checkNow', safe(async (req) => {
  const key = await requireEdit(req);
  await startJob(
    key,
    { id: req.context.accountId, name: 'Work on this ticket', kind: 'person-invoked' },
    { identity: IDENTITY.AS_PERSON, note: 'Checked on request. Claimcheck was not watching earlier, so changes made before now were not observed.' },
  );
  return panelView(key, await verifyJob(key, { source: 'manual' }));
}));

resolver.define('runTestAgent', safe(async (req) => {
  const key = await requireEdit(req);
  return panelView(key, await runTestAgent(key));
}));

resolver.define('restore', safe(async (req) => {
  const key = await requireEdit(req);
  return panelView(key, await restoreDamage(key, req.payload.damageId, req.context.accountId));
}));

resolver.define('sendBack', safe(async (req) => {
  const key = await requireEdit(req);
  const result = await sendBackToAgent(key, { runTestAgentFix, asPerson: true });
  return panelView(key, result?.receipt || result);
}));

resolver.define('override', safe(async (req) => {
  const key = await requireEdit(req);
  const reason = (req.payload.reason || '').trim();
  if (reason.length < 5) throw new Error('Please give a short reason for the override.');
  return panelView(key, await overrideGate(key, reason, req.context.accountId));
}));

resolver.define('getAdmin', safe(async () => adminState()));

/** Project page: the agent report and setup for the project in context. */
resolver.define('getProjectReport', safe(async (req) => {
  const projectKey = req.context?.extension?.project?.key || req.payload?.projectKey;
  if (!projectKey) throw new Error('No project in context.');
  const [receipts, settings, isAdmin, gate] = await Promise.all([
    store.listReceipts(projectKey),
    store.getSettings(),
    jira.userIsAdmin().catch(() => false),
    gateStatus(projectKey).catch(() => ({ state: 'unknown' })),
  ]);
  return { projectKey, report: buildReport(receipts), settings, isAdmin, gate };
}));

resolver.define('createDemoTicketsHere', safe(async (req) => {
  await requireAdmin();
  const projectKey = req.context?.extension?.project?.key;
  if (!projectKey) throw new Error('No project in context.');
  return createDemoTickets(projectKey);
}));

/** Re-checks every agent job in the project against the current rules. */
resolver.define('recheckProject', safe(async (req) => {
  await requireAdmin();
  const projectKey = req.context?.extension?.project?.key;
  if (!projectKey) throw new Error('No project in context.');
  const receipts = await store.listReceipts(projectKey);
  let checked = 0;
  for (const r of receipts) {
    if (await store.getJob(r.issueKey)) {
      await verifyJob(r.issueKey, { source: 'recheck', currentRules: true });
      checked += 1;
    }
  }
  return { checked };
}));

resolver.define('resetTallies', safe(async () => {
  await requireAdmin();
  return { cleared: await store.resetTallies() };
}));

resolver.define('createDemoTickets', safe(async (req) => {
  await requireAdmin();
  return createDemoTickets(req.payload.projectKey);
}));

resolver.define('saveSettings', safe(async (req) => {
  await requireAdmin();
  const { autoCorrect, maxAttempts, extraAgentIds, verifyStatuses } = req.payload;
  return store.saveSettings({
    autoCorrect: Boolean(autoCorrect),
    maxAttempts: Math.min(5, Math.max(1, Number(maxAttempts) || 3)),
    extraAgentIds: String(extraAgentIds || '').split(/[\s,]+/).filter(Boolean).slice(0, 50),
    verifyStatuses: String(verifyStatuses || '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 10),
  });
}));

export const handler = resolver.getDefinitions();
